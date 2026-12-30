// sourcemap: which bytes of a compiled program come from which function and statement.
//
//   node tools/sourcemap.mjs [--target wasm|win64|linux] [--engine hosted|native|compare]
//     [--compiler PATH|node] [--fine] [--json] FILE.hlir
//
// One entry for every function and every statement of the module: where its form is in the
// source, and the range of output bytes that is its code. A statement's range holds the ranges
// of the statements inside it; a function's range holds its statements'.
//
// --fine (r009) adds one entry for every expression the program evaluates, a name or a literal
// too, inside its statement's range: the range of an expression holds the ranges of its
// operands, in the order they are evaluated, and what is left of it is the expression's own
// code (none for a cast that changes no bits: then the range is the operand's). A name of a
// define is one entry; nothing inside the define's form is one.
//
//   wasm   the map comes from the JavaScript target (wasm/sh2-wasm-f64-strict.js), whose bytes
//          the compiler's (target wasm) output equals. Offsets are into the .wasm module.
//   win64  the map comes from the compiler: a source whose first line is (target map) gives the
//          map of the native program instead of the program ((target map2) with --fine).
//          Offsets are into the .exe file.
//          Compiler: --compiler PATH, else build/mosaic-compiler.exe, else the compiler inside
//          Node (as tools/bootstrap.mjs builds it); --compiler node asks for that one.
//   linux  the same from the Linux compiler, always inside Node. Offsets are into the ELF file.
//
// Without --json a listing is printed: each entry with its line, its byte range and the first
// bytes of its code. With --json one object: {schema, target, output_bytes, output_sha256,
// entries: [{kind, line, column, source, source_end, head, from, to}]}; kind is fn or statement.
// With --fine the schema is mosaic.sourcemap.v2 and kind may be expression too.
// Exit code: 0, 1 the source is refused (run tools/explain.mjs to see why), 2 usage.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { compilerEngine } from "./compiler-engine.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(HERE);

// ---- pure part: no files, no processes (the playground uses these as they are) ---------------
export const MAP_LINE = "(target map)\n";
export const MAP_MAGIC = "MOSMAP01";
export const MAP2_LINE = "(target map2)\n";
export const MAP2_MAGIC = "MOSMAP02";
export const MAP2_KINDS = ["fn", "statement", "expression"];

// The compiler's map bytes: MOSMAP01, the end of the code (8 bytes, low byte first), then for
// each entry three 8-byte numbers: source offset, first byte of its code, one past its last.
// shift is taken from every source offset (the length of the line put before the source).
export function readNativeMap(bytes, shift = 0) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 16 || (bytes.length - 16) % 24 !== 0) throw new Error("not a map: " + bytes.length + " bytes");
  for (let k = 0; k < 8; k++) if (bytes[k] !== MAP_MAGIC.charCodeAt(k)) throw new Error("not a map: no " + MAP_MAGIC);
  const number = at => Number(view.getBigUint64(at, true));
  const entries = [];
  for (let at = 16; at < bytes.length; at += 24) entries.push({source: number(at) - shift, from: number(at + 8), to: number(at + 16)});
  return {codeEnd: number(8), entries};
}

// r009: the finer map, (target map2): MOSMAP02, the end of the code, then for each entry four
// 8-byte numbers: its kind (0 a function, 1 a statement, 2 an expression), then the three of
// MOSMAP01. Entries are in source order. Returns {codeEnd, entries: [{kind, source, from, to}]}.
export function readNativeMap2(bytes, shift = 0) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 16 || (bytes.length - 16) % 32 !== 0) throw new Error("not a map: " + bytes.length + " bytes");
  for (let k = 0; k < 8; k++) if (bytes[k] !== MAP2_MAGIC.charCodeAt(k)) throw new Error("not a map: no " + MAP2_MAGIC);
  const number = at => Number(view.getBigUint64(at, true));
  const entries = [];
  for (let at = 16; at < bytes.length; at += 32) {
    const kind = MAP2_KINDS[number(at)];
    if (kind === undefined) throw new Error("not a map: kind " + number(at));
    entries.push({kind, source: number(at + 8) - shift, from: number(at + 16), to: number(at + 24)});
  }
  return {codeEnd: number(8), entries};
}

// The form that opens at text[at]: its end (one past the closing parenthesis) and its first word.
// r009: a word at text[at] (an expression that is a name) is its own form and first word.
export function formAt(text, at) {
  if (text[at] !== "(") {
    const word = /^[^\s()";]+/.exec(text.slice(at, at + 80));
    if (!word || at >= text.length) throw new Error("no form at offset " + at);
    return {end: at + word[0].length, head: word[0]};
  }
  let depth = 0, i = at;
  while (i < text.length) {
    const c = text[i];
    if (c === ";") { while (i < text.length && text[i] !== "\n") i++; continue; }
    if (c === '"') { i++; while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1; i++; continue; }
    if (c === "(") depth++;
    if (c === ")" && --depth === 0) { i++; break; }
    i++;
  }
  const head = /^\(\s*([^\s()";]*)/.exec(text.slice(at, at + 80));
  return {end: i, head: head ? head[1] : ""};
}

// Entries {source, from, to} made whole: kind, line, column, end of the form, its first word.
export function describe(text, entries) {
  const lineStarts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === "\n") lineStarts.push(i + 1);
  return entries.map(entry => {
    const {end, head} = formAt(text, entry.source);
    let lo = 0, hi = lineStarts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (lineStarts[mid] <= entry.source) lo = mid; else hi = mid - 1; }
    return {kind: entry.kind === "expression" ? "expression" : head === "fn" ? "fn" : "statement", line: lo + 1, column: entry.source - lineStarts[lo] + 1,
            source: entry.source, source_end: end, head, from: entry.from, to: entry.to};
  }).sort((a, b) => a.source - b.source);
}

// Checks any map must pass against its source and output. Returns a list of faults (empty: sound).
export function faults(text, entries, outputLength) {
  const out = [];
  entries.forEach((e, k) => {
    if (!(e.from < e.to && e.to <= outputLength)) out.push(`entry ${k} (line ${e.line}): range ${e.from}..${e.to} of ${outputLength}`);
    for (let j = k + 1; j < entries.length; j++) {
      const f = entries[j];
      if (f.source >= e.source_end) break;                      // sorted: the rest lie after e
      if (!(e.from <= f.from && f.to <= e.to)) out.push(`line ${f.line} is inside line ${e.line} in the source but not in the output`);
    }
    const next = entries.slice(k + 1).find(f => f.source >= e.source_end);
    if (next && next.from < e.to && !(e.kind === "fn")) out.push(`line ${next.line} follows line ${e.line} in the source but its code starts before that one's ends`);
  });
  return out;
}

// r009: the checks of a finer map (entries as describe returns them, kinds fn, statement and
// expression). The entries make one tree by their places in the source; in the output a child
// lies inside its parent, the children of one parent follow one another in source order without
// overlap, an expression's parent is a statement or an expression, a statement's is a statement
// or a function, and no two entries share a source offset. Returns a list of faults.
export function faultsFine(text, entries, outputLength) {
  const out = [], open = [];
  const say = (e, what) => out.push(`line ${e.line} column ${e.column} (${e.head}): ${what}`);
  let before = -1;
  for (const e of entries) {
    if (e.source <= before) say(e, "not after the entry before it in the source");
    before = e.source;
    if (!(e.from < e.to && e.to <= outputLength)) say(e, `range ${e.from}..${e.to} of ${outputLength}`);
    while (open.length && e.source >= open.at(-1).entry.source_end) open.pop();
    const parent = open.at(-1);
    if (parent) {
      const p = parent.entry;
      if (e.source_end > p.source_end) say(e, "crosses the end of line " + p.line);
      if (!(p.from <= e.from && e.to <= p.to)) say(e, `its code ${e.from}..${e.to} is not inside ${p.from}..${p.to} of line ${p.line} column ${p.column}`);
      if (parent.last && e.from < parent.last.to) say(e, "its code starts before the end of the part before it, line " + parent.last.line + " column " + parent.last.column);
      if (e.kind === "fn" || (e.kind === "statement" && p.kind === "expression")) say(e, "a " + e.kind + " inside a " + p.kind);
      parent.last = e;
    } else if (e.kind !== "fn") say(e, "outside every function");
    open.push({entry: e, last: null});
  }
  return out;
}
// ---- end of the pure part ---------------------------------------------------------------------

const hex = bytes => Buffer.from(bytes).toString("hex");
const sha256 = bytes => crypto.createHash("sha256").update(bytes).digest("hex");

function runNative(compiler, sourceBytes) {
  const done = spawnSync(compiler, [], {input: sourceBytes, maxBuffer: 1 << 30, windowsHide: true});
  if (done.status === null) throw new Error("compiler did not run: " + (done.error ? done.error.message : done.signal));
  return {halt: done.status & 255, output: new Uint8Array(done.stdout)};
}

// {output, entries} for a source text, or {refused: category}. fine: with the expressions.
export async function mapOf(text, target = "wasm", compiler = null, root = ROOT, fine = false, runner = null) {
  if (target === "wasm") {
    const native = runner ? runner(Buffer.from("(target wasm)\n" + text, "latin1")) : null;
    if (native?.halt) return {refused: native.halt};
    const W = createRequire(import.meta.url)(path.join(root, "wasm", "sh2-wasm-f64-strict.js"));
    let compiled;
    try { compiled = W.compile(text); }
    catch (error) {
      if (runner) throw new Error("native compiler accepted a WebAssembly source the map provider refused: " + error.message);
      return {refused: String(error.message)};
    }
    if (native) {
      if (!Buffer.from(native.output).equals(Buffer.from(compiled.bytes)))
        throw new Error("compiler output differs from the JavaScript WebAssembly source map");
    }
    return {output: compiled.bytes, entries: describe(text, fine ? compiled.sourceMapFine : compiled.sourceMap)};
  }
  let run = runner;
  const built = path.join(root, "build", "mosaic-compiler.exe");
  if (!run && target === "win64" && compiler !== "node" && (compiler || fs.existsSync(built))) {
    run = bytes => runNative(compiler || built, bytes);
  } else if (!run) {
    const boot = await import("./bootstrap.mjs");
    const hosted = boot.wasmCompiler(root, target === "linux" ? "source/growable-compiler-v1.hlir" : boot.SOURCE);
    run = bytes => boot.compileWith(hosted, new Uint8Array(bytes));
  }
  const program = run(Buffer.from(text, "latin1"));
  if (program.halt !== 0) return {refused: program.halt};
  const line = fine ? MAP2_LINE : MAP_LINE;
  const map = run(Buffer.from(line + text, "latin1"));
  if (map.halt !== 0) throw new Error("the program compiles but its map does not: halt " + map.halt);
  return {output: program.output, entries: describe(text, (fine ? readNativeMap2 : readNativeMap)(map.output, line.length).entries)};
}

async function main(argv) {
  let target = "wasm", compiler = null, engineMode = null, json = false, file = null, fine = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--target") target = argv[++i];
    else if (argv[i] === "--compiler") compiler = argv[++i];
    else if (argv[i] === "--engine") engineMode = argv[++i];
    else if (argv[i] === "--json") json = true;
    else if (argv[i] === "--fine") fine = true;
    else if (file === null && !argv[i].startsWith("--")) file = argv[i];
    else file = undefined;
  }
  if (!file || !["wasm", "win64", "linux"].includes(target)) {
    console.error("usage: node tools/sourcemap.mjs [--target wasm|win64|linux] [--engine hosted|native|compare] [--compiler PATH|node] [--fine] [--json] FILE.hlir");
    return 2;
  }
  const text = fs.readFileSync(file, "latin1");
  if (/^\s*\(\s*target\s/.test(text)) { console.error("sourcemap: give the source without its (target ...) line; use --target"); return 2; }
  const engine = engineMode ? compilerEngine(ROOT, target, engineMode, compiler) : null;
  let result;
  try { result = await mapOf(text, target, compiler, ROOT, fine, engine?.run); }
  finally { engine?.dispose(); }
  if (result.refused !== undefined) { console.error(`sourcemap: the source is refused (${result.refused}); run node tools/explain.mjs ${file}`); return 1; }
  const {output, entries} = result;
  if (json) {
    console.log(JSON.stringify({schema: fine ? "mosaic.sourcemap.v2" : "mosaic.sourcemap.v1", target, output_bytes: output.length, output_sha256: sha256(output), entries}));
    return 0;
  }
  console.log(`${file}: ${target}, ${output.length} output bytes, ${entries.filter(e => e.kind === "fn").length} functions, ${entries.filter(e => e.kind === "statement").length} statements${fine ? `, ${entries.filter(e => e.kind === "expression").length} expressions` : ""}`);
  // how many entries hold each one in the source (entries are in source order)
  const depths = new Map(), open = [];
  for (const e of entries) {
    while (open.length && e.source >= open.at(-1)) open.pop();
    depths.set(e, open.length);
    open.push(e.source_end);
  }
  const depthOf = e => depths.get(e);
  for (const e of entries) {
    const first = text.slice(e.source, e.source_end).split("\n")[0];
    console.log(`${String(e.line).padStart(5)}  ${String(e.from).padStart(7)}..${String(e.to).padEnd(7)} ${String(e.to - e.from).padStart(6)}  ${hex(output.subarray(e.from, Math.min(e.to, e.from + 8))).padEnd(16)}  ${"  ".repeat(depthOf(e))}${first.length > 60 ? first.slice(0, 57) + "..." : first}`);
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
