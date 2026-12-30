// Source maps (tools/sourcemap.mjs) against every accepted source in the repository.
//
//   node tests/sourcemap_test.mjs [compiler.exe]
//
// For each source and each target (wasm from the JavaScript target; linux and win64 from the
// compiler inside Node; win64 from compiler.exe too, when given):
//   - one entry for every function and every statement of the source, counted here by a reader
//     of its own, each pointing at the opening parenthesis of that form;
//   - nesting and order in the output as in the source; ranges inside the output;
//   - every statement's code starts with the fuel tick, every native function with its prologue;
//   - with compiler.exe: its map equals the in-Node compiler's map.
// A refused source must be refused with (target map) in front too, with the same category.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mapOf, faults, readNativeMap, MAP_LINE } from "../tools/sourcemap.mjs";
import { parse, check, toTessera } from "../calima/calima.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXE = process.argv[2] ? path.resolve(process.argv[2]) : null;
const TICK = {wasm: "2301500440", win64: "4d85f60f84", linux: "4d85f60f84"};
const PROLOGUE = "554889e5";

// An independent count: lists directly inside a (block ...) are statements, (fn ...) lists are functions.
function expected(text) {
  const found = [];
  const stack = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === ";") { while (i < text.length && text[i] !== "\n") i++; continue; }
    if (c === '"') { i++; while (text[i] !== '"') i += text[i] === "\\" ? 2 : 1; continue; }
    if (c === "(") {
      const head = /^\(\s*([^\s()";]*)/.exec(text.slice(i, i + 80))[1];
      const parent = stack.at(-1);
      if (head === "fn" && stack.length === 1) found.push(i);
      else if (parent && parent.head === "block" && parent.inFunction) found.push(i);
      stack.push({head, inFunction: head === "fn" || (parent ? parent.inFunction : false)});
    } else if (c === ")") stack.pop();
  }
  return found;
}

const sources = [];
const add = (name, text) => sources.push({name, text: text.replace(/^\s*\(target wasm\)\s*/, "")});
for (const dir of ["examples", "tests/fixtures/accept", "tests/modules", "lib"]) {
  const full = path.join(ROOT, dir);
  if (!fs.existsSync(full)) continue;
  for (const name of fs.readdirSync(full).sort()) if (name.endsWith(".hlir")) add(dir + "/" + name, fs.readFileSync(path.join(full, name), "latin1"));
}
for (const name of fs.readdirSync(path.join(ROOT, "calima/examples")).sort()) {
  if (!name.endsWith(".calima")) continue;
  const ast = parse(fs.readFileSync(path.join(ROOT, "calima/examples", name), "utf8"));
  check(ast);
  add("calima/examples/" + name, toTessera(ast));
}

let checks = 0, mapped = 0, skipped = 0;
const bad = [];
const check1 = (ok, label) => { checks++; if (!ok) bad.push(label); };
for (const {name, text} of sources) {
  const want = expected(text);
  const native = {};
  for (const target of ["wasm", "linux", "win64"]) {
    const result = await mapOf(text, target, "node", ROOT);
    if (result.refused !== undefined) { skipped++; continue; }      // e.g. a library with no entry, a wasm-only module natively
    mapped++;
    const {output, entries} = result;
    native[target] = entries;
    check1(entries.length === want.length && entries.every((e, k) => e.source === want[k]), `${name} ${target}: ${entries.length} entries, ${want.length} functions and statements in the source`);
    const wrong = faults(text, entries, output.length);
    check1(wrong.length === 0, `${name} ${target}: ${wrong[0]}`);
    const hex = (from, n) => Buffer.from(output.subarray(from, from + n)).toString("hex");
    check1(entries.every(e => e.kind === "fn" ? target === "wasm" || hex(e.from, 4) === PROLOGUE : hex(e.from, 5) === TICK[target]),
           `${name} ${target}: an entry does not start with the expected bytes`);
  }
  if (EXE && native.win64) {
    const exe = await mapOf(text, "win64", EXE, ROOT);
    check1(JSON.stringify(exe.entries) === JSON.stringify(native.win64), `${name}: the map from ${path.basename(EXE)} differs from the in-Node compiler's`);
  }
}
// Refusals keep their category under (target map).
if (EXE) {
  const dir = path.join(ROOT, "tests/fixtures/refuse");
  const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter(n => n.endsWith(".hlir")).sort() : [];
  for (const name of names) {
    const text = fs.readFileSync(path.join(dir, name), "latin1");
    if (/^\s*\(target/.test(text)) continue;
    const plain = spawnSync(EXE, [], {input: text}), map = spawnSync(EXE, [], {input: MAP_LINE + text});
    if (plain.status === 0) { check1(map.status === 0 && readNativeMap(new Uint8Array(map.stdout)).entries.length > 0, `${name}: accepted natively but no map`); continue; }
    check1((plain.status & 255) === (map.status & 255) && map.stdout.length === 0, `${name}: refused ${plain.status & 255} plain, ${map.status & 255} with (target map)`);
  }
}
for (const line of bad.slice(0, 20)) console.log("FAIL " + line);
console.log((bad.length ? `RESULT FAIL ${bad.length} of ` : "RESULT PASS ") + `${checks} checks: ${sources.length} sources, ${mapped} maps, ${skipped} source-target pairs refused`);
process.exit(bad.length ? 1 : 0);
