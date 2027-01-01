// What changes for a project when it goes from one revision of this compiler to another.
//
//   node tools/upgrade-check.mjs --old FOLDER [--new FOLDER] [--target NAME ...] [--input FILE ...] [--json] FILE|FOLDER ...
//
// FOLDER is a checkout of this repository, for example of `git worktree add --detach ../mosaic-old r041`.
// --new is the checkout of this script if it is left out. Without --target: this computer's own programs and
// wasm. A source FOLDER stands for the .hlir and .calima files under it; other languages by FILE.
// Both revisions compile each source with their hosted compiler; nothing is installed or written to them.
// --input: a program whose bytes changed is also run, in both versions, on each of these files, if it is
// a stream module and this computer can run it. Without --input no program is run.
//
// Exit status: 0 the same bytes everywhere; 3 other bytes, or another refusal of what was refused before,
// but nothing worse; 1 a source is refused now, or a program does something else; 2 wrong use.
// Code of both folders is run: use only checkouts that you trust.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createRequire} from "node:module";
import {spawnSync} from "node:child_process";
import {fileURLToPath, pathToFileURL} from "node:url";

const USAGE = "usage: node tools/upgrade-check.mjs --old FOLDER [--new FOLDER] [--target NAME ...] [--input FILE ...] [--json] FILE|FOLDER ...";
class Use extends Error {}

function options(argv) {
  const o = {old: null, new: path.dirname(path.dirname(fileURLToPath(import.meta.url))), targets: [], inputs: [], json: false, sources: []};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], value = () => { if (++i >= argv.length || argv[i].startsWith("--")) throw new Use(a + " needs a value"); return argv[i]; };
    if (a === "--old") o.old = value();
    else if (a === "--new") o.new = value();
    else if (a === "--target") o.targets.push(value());
    else if (a === "--input") o.inputs.push(value());
    else if (a === "--json") o.json = true;
    else if (a.startsWith("-")) throw new Use("unknown option " + a);
    else o.sources.push(a);
  }
  if (!o.old || !o.sources.length) throw new Use(USAGE);
  return o;
}

async function checkout(folder) {
  const root = path.resolve(folder), load = name => import(pathToFileURL(path.join(root, "tools", name)).href);
  for (const name of ["tools/compiler-engine.mjs", "tools/frontend.mjs", "tools/profile.mjs", "wasm/sh2-wasm-f64-strict.js"])
    if (!fs.existsSync(path.join(root, name))) throw new Use(`${folder} is not a checkout this tool can use: ${name} is missing`);
  const log = path.join(root, "CHANGELOG.md");
  return {root, engine: await load("compiler-engine.mjs"), frontend: await load("frontend.mjs"), profile: await load("profile.mjs"),
    revision: (fs.existsSync(log) && /^## (r\d+)/m.exec(fs.readFileSync(log, "utf8"))?.[1]) || "?"};
}

function sourceFiles(names) {
  const found = [];
  const walk = folder => {
    for (const e of fs.readdirSync(folder, {withFileTypes: true}).sort((a, b) => a.name < b.name ? -1 : 1)) {
      if (e.isDirectory()) { if (e.name !== "node_modules" && e.name !== ".git") walk(path.join(folder, e.name)); }
      else if (/\.(hlir|calima)$/.test(e.name)) found.push(path.join(folder, e.name));
    }
  };
  for (const name of names) {
    if (!fs.existsSync(name)) throw new Use("cannot find " + name);
    if (fs.statSync(name).isDirectory()) walk(name); else found.push(name);
  }
  if (!found.length) throw new Use("no .hlir or .calima file there");
  return [...new Set(found)];
}

// {tessera} or {refused}: the source as this revision's front end gives it
function lowered(side, file) {
  const bytes = fs.readFileSync(file);
  let tessera = bytes;
  try {
    const language = side.frontend.languageFor(file);
    if (language !== "Tessera")
      tessera = Buffer.from(side.frontend.compileFrontend(bytes.toString(language === "C" ? "latin1" : "utf8"), language).tessera, "ascii");
  } catch (error) { return {refused: "front end: " + error.message}; }
  return side.profile.hasSh2Profile(tessera) ? {tessera} : {refused: "no (profile sh2)"};
}

function compiled(engine, source, target) {
  if (source.refused) return source;
  const r = engine.run(target === "wasm" ? Buffer.concat([Buffer.from("(target wasm)\n"), source.tessera]) : source.tessera);
  return r.halt < 0 ? {refused: "too large for the hosted compiler"} : r.halt ? {refused: "category " + r.halt} : {program: Buffer.from(r.output)};
}

const isStream = text => /\(\s*effects\s+bounded_stream\s*\)/.test(text.toString("ascii").replace(/;[^\n]*/g, ""));

function result(side, source, program, target, input, file) {
  if (target === "wasm") {
    const W = createRequire(import.meta.url)(path.join(side.root, "wasm/sh2-wasm-f64-strict.js"));
    const r = W.instantiate(W.compile(source.tessera.toString("ascii"))).run(input);
    return {exit: r.halt, output: Buffer.from(r.output)};
  }
  fs.writeFileSync(file, program, {mode: 0o755});
  const r = spawnSync(file, [], {input, windowsHide: true, timeout: 60000, maxBuffer: 1 << 28});
  if (r.error || r.status === null) return {exit: r.error?.code || r.signal, output: Buffer.alloc(0)};
  return {exit: r.status >>> 0, output: r.stdout};
}

function difference(a, b) {
  if (a.length !== b.length) return `${a.length} -> ${b.length} bytes`;
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++;
  return `${n} of ${a.length} bytes`;
}

async function main() {
  const o = options(process.argv.slice(2)), before = await checkout(o.old), after = await checkout(o.new);
  const host = after.engine.nativeHostTarget?.() ?? null, targets = o.targets.length ? [...new Set(o.targets)] : [...(host ? [host] : []), "wasm"];
  for (const t of targets) for (const side of [before, after])
    if (!side.engine.TARGETS.includes(t)) throw new Use(`${side.revision} in ${side.root} has no target ${t}`);
  const files = sourceFiles(o.sources), inputs = o.inputs.map(f => ({name: f, bytes: fs.readFileSync(f)}));
  const sources = files.map(f => [lowered(before, f), lowered(after, f)]);
  const rows = [], scratch = fs.mkdtempSync(path.join(os.tmpdir(), "mosaic-upgrade-"));
  try {
    for (const target of targets) {
      const engines = [before.engine.compilerEngine(before.root, target), after.engine.compilerEngine(after.root, target)];
      files.forEach((file, k) => {
        const [a, b] = engines.map((e, i) => compiled(e, sources[k][i], target)), row = {file: file.replaceAll("\\", "/"), target, outcome: "same", detail: ""};
        if (a.refused && b.refused) { if (a.refused !== b.refused) { row.outcome = "other refusal"; row.detail = `${a.refused} -> ${b.refused}`; } else row.detail = "refused by both"; }
        else if (b.refused) { row.outcome = "refused now"; row.detail = b.refused; }
        else if (a.refused) { row.outcome = "accepted now"; row.detail = "was " + a.refused; }
        else if (!a.program.equals(b.program)) {
          row.outcome = "changed"; row.detail = difference(a.program, b.program);
          if (inputs.length && (target === "wasm" || target === host) && sources[k].every(s => isStream(s.tessera))) {
            for (const input of inputs) {
              const [x, y] = [[before, a, 0], [after, b, 1]].map(([side, c, i]) =>
                result(side, sources[k][i], c.program, target, input.bytes, path.join(scratch, `p${i}${process.platform === "win32" ? ".exe" : ""}`)));
              if (x.exit !== y.exit || !x.output.equals(y.output)) {
                row.outcome = "behaves differently"; row.detail += `; on ${input.name}: exit ${x.exit} -> ${y.exit}` + (x.output.equals(y.output) ? "" : ", other output"); break;
              }
            }
            if (row.outcome === "changed") row.detail += `; same result on ${inputs.length} input${inputs.length > 1 ? "s" : ""}`;
          }
        }
        rows.push(row);
      });
      for (const e of engines) e.dispose();
    }
  } finally { fs.rmSync(scratch, {recursive: true, force: true}); }
  const count = {};
  for (const r of rows) count[r.outcome] = (count[r.outcome] || 0) + 1;
  const status = count["refused now"] || count["behaves differently"] ? 1 : rows.some(r => r.outcome !== "same") ? 3 : 0;
  if (o.json) console.log(JSON.stringify({schema: "mosaic.compiler.upgrade-check.v1", old: before.revision, new: after.revision, targets, count, status, rows}, null, 1));
  else {
    for (const r of rows) if (r.outcome !== "same") console.log(`${r.outcome.padEnd(19)} ${r.target.padEnd(13)} ${r.file}  (${r.detail})`);
    console.log(`${before.revision} -> ${after.revision}: ${files.length} sources, ${targets.join(", ")}: ` + Object.entries(count).map(([k, n]) => `${n} ${k}`).join(", "));
  }
  return status;
}

try { process.exitCode = await main(); }
catch (error) { console.error("upgrade-check: " + (error instanceof Use ? error.message : error.stack)); process.exitCode = 2; }
