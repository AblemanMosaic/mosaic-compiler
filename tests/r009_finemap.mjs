// r009: the finer source map, with an entry for every expression.
//
//   node tests/r009_finemap.mjs [compiler.exe]
//
// A first line (target map2) makes the compiler write MOSMAP02 (tools/sourcemap.mjs reads it);
// the JavaScript target returns the same for the WebAssembly module as compile(text).sourceMapFine.
// For every accepted source of the repository (examples, fixtures, modules, lib, the Tessera of
// the Calima examples, and the compiler's own two sources) and each target (wasm from the
// JavaScript target; linux and win64 from the compiler inside Node):
//   - the functions and statements of the finer map are the entries of the map without
//     expressions ((target map), compile(text).sourceMap), one for one;
//   - tools/sourcemap.mjs faultsFine: the entries are one tree by their places in the source, and
//     in the output every child lies inside its parent and the children of one parent follow one
//     another without overlap, in source order (so operands are in evaluation order);
//   - an expression's offset is at the opening parenthesis of a form or at a name;
//   - every statement but a host statement without arguments holds at least one expression, and
//     every expression but a cast has code of its own, outside its operands' ranges;
//   - wasm: every range starts and ends where an instruction starts or ends (the function bodies
//     are decoded here);
//   - the three targets give the same entries (kind and source offset) for the same source;
//   - with compiler.exe: its (target map) and (target map2) bytes equal the in-Node compiler's.
// Two written cases mark every expression they expect with @ (a define's name, a name that is
// also a region's or a field's, the parts of for, copy, geta, puta, region arguments, host): the
// marks are the map's expressions on every target. With (depth N) only the entries of the calls
// grow. A refused source is refused the same way with (target map2), its offset 14 further, and
// tools/explain.mjs explains it as it does the plain source.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { mapOf, describe, faultsFine, readNativeMap, readNativeMap2, MAP_LINE, MAP2_LINE } from "../tools/sourcemap.mjs";
import { wasmCompiler, compileWith, SOURCE } from "../tools/bootstrap.mjs";
import { explain } from "../tools/explain.mjs";
import { parse, check, toTessera } from "../calima/calima.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXE = process.argv[2] ? path.resolve(process.argv[2]) : null;
const W = createRequire(import.meta.url)(path.join(ROOT, "wasm", "sh2-wasm-f64-strict.js"));
const LINUX_SOURCE = "source/growable-compiler-v1.hlir";
const hosted = {win64: wasmCompiler(ROOT, SOURCE), linux: wasmCompiler(ROOT, LINUX_SOURCE)};
const latin = text => new Uint8Array(Buffer.from(text, "latin1"));
const runExe = text => {
  const done = spawnSync(EXE, [], {input: Buffer.from(text, "latin1"), maxBuffer: 1 << 30, windowsHide: true});
  if (done.status === null) throw new Error("compiler did not run");
  return {halt: done.status & 255, offset: done.status >>> 8, output: new Uint8Array(done.stdout)};
};

let checks = 0;
const bad = [];
const check1 = (ok, label) => { checks++; if (!ok) bad.push(label); return ok; };
const same = (a, b) => a.length === b.length && Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;

// ---- a reader of WebAssembly function bodies: the offsets where an instruction starts or ends ----
function instructionEdges(bytes) {
  let at = 8;
  const edges = new Set();
  const uleb = () => { let v = 0, shift = 0, b; do { b = bytes[at++]; v += (b & 127) * 2 ** shift; shift += 7; } while (b & 128); return v; };
  while (at < bytes.length) {
    const id = bytes[at++], size = uleb(), end = at + size;
    if (id !== 10) { at = end; continue; }
    const count = uleb();
    for (let k = 0; k < count; k++) {
      edges.add(at);                                             // a function's entry starts at its size
      const bodySize = uleb(), bodyEnd = at + bodySize;
      for (let groups = uleb(); groups > 0; groups--) { uleb(); at++; }
      while (at < bodyEnd) {
        edges.add(at);
        const op = bytes[at++];
        if (op === 0x02 || op === 0x03 || op === 0x04) at++;                       // block type: one byte here
        else if (op === 0x0c || op === 0x0d || op === 0x10 || (op >= 0x20 && op <= 0x24) || op === 0x41 || op === 0x42) uleb();
        else if (op >= 0x28 && op <= 0x3e) { uleb(); uleb(); }
        else if (op === 0x3f || op === 0x40) at++;
        else if (op === 0x43) at += 4;
        else if (op === 0x44) at += 8;
        else if (op === 0xfc) { const sub = uleb(); if (sub === 10) at += 2; else if (sub === 11) at += 1; else if (sub > 7) throw new Error("wasm reader: 0xfc " + sub); }
        else if (!(op === 0x00 || op === 0x01 || op === 0x05 || op === 0x0b || op === 0x0f || op === 0x1a || op === 0x1b || (op >= 0x45 && op <= 0xc4)))
          throw new Error("wasm reader: opcode 0x" + op.toString(16) + " at " + (at - 1));
      }
      if (at !== bodyEnd) throw new Error("wasm reader: a body ends inside an instruction");
      edges.add(at);
    }
    at = end;
  }
  return edges;
}

// ---- the maps of one source on every target that accepts it ----
// {wasm, linux, win64: {output, entries, coarse}} (entries as describe returns them)
function mapsOf(text) {
  const maps = {};
  let compiled = null;
  try { compiled = W.compile(text); } catch { /* refused for wasm */ }
  if (compiled) maps.wasm = {output: compiled.bytes, entries: describe(text, compiled.sourceMapFine), coarse: describe(text, compiled.sourceMap)};
  for (const target of ["linux", "win64"]) {
    const program = compileWith(hosted[target], latin(text));
    if (program.halt !== 0) continue;
    const map = compileWith(hosted[target], latin(MAP_LINE + text)), map2 = compileWith(hosted[target], latin(MAP2_LINE + text));
    if (map.halt !== 0 || map2.halt !== 0) { maps[target] = {failed: `halt ${map.halt} with (target map), ${map2.halt} with (target map2)`}; continue; }
    const fine = readNativeMap2(map2.output, MAP2_LINE.length), plain = readNativeMap(map.output, MAP_LINE.length);
    maps[target] = {output: program.output, entries: describe(text, fine.entries), coarse: describe(text, plain.entries),
                    codeEnds: [plain.codeEnd, fine.codeEnd], mapBytes: map.output, map2Bytes: map2.output};
  }
  return maps;
}
const key = entries => entries.map(e => e.kind[0] + e.source).join(" ");
const EXPRESSION_START = /^(\((add|sub|mul|udiv|urem|sdiv|srem|band|bor|bxor|bnot|shl|lshr|ashr|eq|lt|not|and|or|andthen|orelse|cast|get|geta|getword|get32|len|cap|call|host|u8|u32|u64|i32|i64|f64|f64bits|cadd|csub|cmul|fdiv|fsqrt|ffloor|fceil|ftrunc|fround|fabs|fnegate|itof|utof|ftoi|fsin|fcos|ffma)[\s)]|[a-z][a-z0-9_]*[\s)])/;

const ownSizes = entries => {
  // code of each expression that is not its operands': its range less the ranges of the entries directly inside it
  const out = [], open = [];
  for (const e of entries) {
    while (open.length && e.source >= open.at(-1).e.source_end) open.pop();
    const item = {e, own: e.to - e.from};
    if (open.length) open.at(-1).own -= e.to - e.from;
    open.push(item);
    if (e.kind === "expression") out.push(item);
  }
  return out;
};

function checkSource(name, text, withExe) {
  const maps = mapsOf(text);
  const targets = Object.keys(maps);
  for (const target of targets) {
    const m = maps[target], label = `${name} ${target}: `;
    if (!check1(!m.failed, label + m.failed)) { delete maps[target]; continue; }
    const coarse = m.entries.filter(e => e.kind !== "expression");
    check1(JSON.stringify(coarse) === JSON.stringify(m.coarse), label + "its functions and statements are not the entries of the map without expressions");
    if (m.codeEnds) check1(m.codeEnds[0] === m.codeEnds[1], label + "another end of the code");
    const wrong = faultsFine(text, m.entries, m.output.length);
    check1(wrong.length === 0, label + wrong[0]);
    const expressions = m.entries.filter(e => e.kind === "expression");
    const off = expressions.find(e => !EXPRESSION_START.test(text.slice(e.source, e.source + 12) + " ") || !/[\s(]/.test(text[e.source - 1]));
    check1(!off, label + `no expression starts at offset ${off && off.source} (line ${off && off.line})`);
    // every statement but (host NAME) holds an expression
    const bare = m.entries.find((e, j) => e.kind === "statement" && !(m.entries[j + 1] && m.entries[j + 1].source < e.source_end && m.entries.slice(j + 1).some(f => f.source < e.source_end && f.kind === "expression"))
                                          && !(e.head === "host" && /^\(\s*host\s+[a-z0-9_]+\s*\)$/.test(text.slice(e.source, e.source_end))));
    check1(!bare, label + `the statement at line ${bare && bare.line} holds no expression`);
    const idle = ownSizes(m.entries).find(x => x.own < 0 || (x.own === 0 && x.e.head !== "cast"));
    check1(!idle, label + `the expression at line ${idle && idle.e.line} column ${idle && idle.e.column} has no code of its own`);
    if (target === "wasm") {
      const edges = instructionEdges(m.output);
      const cut = m.entries.find(e => !edges.has(e.from) || !edges.has(e.to));
      check1(!cut, label + `the range of line ${cut && cut.line} column ${cut && cut.column} cuts an instruction`);
    }
  }
  const live = Object.keys(maps);
  for (const target of live.slice(1)) check1(key(maps[target].entries) === key(maps[live[0]].entries), `${name}: ${target} and ${live[0]} map other expressions`);
  if (withExe && EXE && maps.win64) {
    const map = runExe(MAP_LINE + text), map2 = runExe(MAP2_LINE + text);
    check1(map.halt === 0 && same(map.output, maps.win64.mapBytes), `${name}: (target map) from ${path.basename(EXE)} differs from the in-Node compiler's`);
    check1(map2.halt === 0 && same(map2.output, maps.win64.map2Bytes), `${name}: (target map2) from ${path.basename(EXE)} differs from the in-Node compiler's`);
  }
  return maps;
}

// ---- 1. every accepted source of the repository ----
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
for (const name of [LINUX_SOURCE, SOURCE]) add(name, fs.readFileSync(path.join(ROOT, name), "latin1"));
let mapped = 0, expressions = 0, skipped = 0;
for (const {name, text} of sources) {
  const maps = checkSource(name, text, true);
  const got = Object.keys(maps).length;
  mapped += got;
  skipped += 3 - got;
  for (const m of Object.values(maps)) expressions += m.entries.filter(e => e.kind === "expression").length;
}
for (const name of [LINUX_SOURCE, SOURCE]) check1(sources.some(s => s.name === name) && Object.keys(mapsOf(fs.readFileSync(path.join(ROOT, name), "latin1"))).length === 3, name + ": not mapped on three targets");

// ---- 2. written cases: @ marks every expression ----
const marked = text => {
  const at = [];
  let plain = "";
  for (const c of text) if (c === "@") at.push(plain.length); else plain += c;
  return {text: plain, at};
};
const FEATURES = `(module fine (profile sh2) (entry main)
 (fuel 100000) (effects bounded_stream) (input 64) (output 64) (depth 8)
 (define kk (u64 3))
 (define bad (u64 12))
 (arena cells 8 (record (v u64) (w u8 4)))
 (arena spare 8 (record (v u64) (w u8 4)))
 (arena buf 16 (bytes))
 (fn pick (params (r (record (v u64) (w u8 4))) (b (bytes)) (v u64)) (locals (w u8)) (returns u64)
  (block
   (assign w @(geta r w @v @(u64 1)))
   (puta r w @v @(u64 2) @(bnot @w))
   (put b byte @v @(cast u8 @(get r v @v)))
   (return @(add @(cap b) @(getword b byte @(u64 0))))))
 (fn twice (params (b (bytes)) (v u64)) (locals) (returns u64)
  (block
   (return @(call pick cells b @(call pick spare b @v)))))
 (fn main (params) (locals (v u64) (buf u64) (cells u64) (j i32) (f f64) (t bool) (y u64)) (returns u64)
  (block
   (assign y @y)
   (assign v @(add @(u64 1) @kk))
   (put cells v @v @v)
   (assign cells @(get cells v @cells))
   (for 8 j @j @(i32 5) (block
    (assign y @(add @y @(u64 1)))))
   (for 8 y @(u64 0) @y (block))
   (assign buf @(call pick cells buf @buf))
   (assign buf @(call twice buf @(call twice buf @buf)))
   (copy buf @buf buf @buf @buf)
   (copy spare @(u64 1) cells @v)
   (assign t @(andthen @(lt @v @(len input)) @(orelse @t @true)))
   (assign f @(ffma @(f64 1.5) @f @(utof @v)))
   (while 4 @(lt @y @(u64 2)) (block
    (assign y @(add @y @(u64 1)))))
   (require @(not @(eq @v @(u64 99))) bad)
   (putword output byte @(u64 0) @v)
   (put32 output byte @(u64 8) @(cast u32 @(get32 output byte @(u64 0))))
   (if @false (block (return @(cast u64 @kk))) (block))
   (return @(u64 16)))))
`;
const HOSTS = `(module hosts (profile sh2) (entry main)
 (fuel 1000) (effects platform) (input 1) (output 8)
 (bind ticks (class source) (params) (returns u64))
 (bind mix (class source) (params (a u64) (b u64)) (returns u64))
 (bind show (class sink) (params (n u64)))
 (bind done (class sink) (params))
 (fn main (params) (locals (n u64) (mix u64)) (returns u64)
  (block
   (assign n @(host mix @n @(host ticks)))
   (assign mix @(host mix @mix @mix))
   (host show @(add @n @(u64 1)))
   (host done)
   (return @n))))
`;
for (const [name, source] of [["written: features", FEATURES], ["written: host", HOSTS]]) {
  const {text, at} = marked(source);
  const maps = checkSource(name, text, true);
  check1(Object.keys(maps).length === 3, `${name}: mapped on ${Object.keys(maps).join(", ") || "no target"}, not on three`);
  for (const [target, m] of Object.entries(maps)) {
    const got = m.entries.filter(e => e.kind === "expression").map(e => e.source);
    check1(got.join(" ") === at.join(" "), `${name} ${target}: expressions at ${got.filter(s => !at.includes(s)).join(",") || "-"} not marked, marks ${at.filter(s => !got.includes(s)).join(",") || "-"} not mapped`);
  }
  if (name !== "written: features") continue;
  // (depth N): the check and the count belong to the call's entry; no other expression changes
  const without = text.replace(" (depth 8)", "");
  const plainMaps = checkSource(name + " without (depth N)", without, false);
  for (const [target, m] of Object.entries(maps)) {
    const a = ownSizes(m.entries), b = plainMaps[target] ? ownSizes(plainMaps[target].entries) : [];
    const calls = a.filter(x => x.e.head === "call");
    check1(a.length === b.length && calls.length === 5 && a.every((x, k) => x.e.head === b[k].e.head && (x.e.head === "call" ? x.own > b[k].own : x.own === b[k].own)),
           `${name} ${target}: with (depth N) the own code of the ${calls.length} calls must grow and of nothing else`);
  }
}

// ---- 3. tools/sourcemap.mjs: mapOf with the expressions, and the listing ----
{
  const text = fs.readFileSync(path.join(ROOT, "examples/06_loops.hlir"), "latin1");
  const maps = mapsOf(text);
  for (const target of ["wasm", "linux", "win64"]) {
    const fine = await mapOf(text, target, "node", ROOT, true), plain = await mapOf(text, target, "node", ROOT);
    check1(JSON.stringify(fine.entries) === JSON.stringify(maps[target].entries) && same(fine.output, maps[target].output), `mapOf ${target}: the finer map is not the one read here`);
    check1(JSON.stringify(plain.entries) === JSON.stringify(maps[target].coarse), `mapOf ${target}: the map without expressions changed`);
  }
  const tool = (...args) => spawnSync(process.execPath, [path.join(ROOT, "tools/sourcemap.mjs"), ...args, path.join(ROOT, "examples/06_loops.hlir")], {encoding: "latin1"});
  const listing = tool("--fine"), short = tool(), json = tool("--fine", "--json");
  const rows = text => text.trim().split("\n").slice(1);
  check1(listing.status === 0 && short.status === 0 && rows(listing.stdout).length === maps.wasm.entries.length && rows(short.stdout).length === maps.wasm.coarse.length
         && rows(short.stdout).every(row => rows(listing.stdout).includes(row)) && / expressions$/.test(listing.stdout.split("\n")[0]) && !/expressions/.test(short.stdout.split("\n")[0]),
         "sourcemap.mjs --fine: the listing");
  let parsed = null;
  try { parsed = JSON.parse(json.stdout); } catch { /* reported below */ }
  check1(parsed && parsed.schema === "mosaic.sourcemap.v2" && JSON.stringify(parsed.entries) === JSON.stringify(maps.wasm.entries), "sourcemap.mjs --fine --json");
}

// ---- 4. refusals keep their category, and the line is counted: 14 bytes ----
check1(MAP2_LINE.length === 14 && MAP_LINE.length === 13, "the request lines are 13 and 14 bytes");
let refusals = 0;
{
  const dir = path.join(ROOT, "tests/fixtures/refuse");
  const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter(n => n.endsWith(".hlir")).sort() : [];
  for (const name of names) {
    const text = fs.readFileSync(path.join(dir, name), "latin1");
    if (/^\s*\(target/.test(text)) continue;
    for (const [who, run] of [["in Node", t => compileWith(hosted.win64, latin(t))], ...(EXE ? [[path.basename(EXE), runExe]] : [])]) {
      const plain = run(text), map2 = run(MAP2_LINE + text);
      if (plain.halt === 0) { check1(map2.halt === 0 && readNativeMap2(map2.output).entries.length > 0, `${name} ${who}: accepted natively but no map`); continue; }
      refusals++;
      check1(plain.halt === map2.halt && map2.output.length === 0 && (plain.offset === 0 ? map2.offset === 0 || map2.offset === 14 : map2.offset === plain.offset + 14),
             `${name} ${who}: refused ${plain.halt} at ${plain.offset} plain, ${map2.halt} at ${map2.offset} with (target map2)`);
    }
  }
  // tools/explain.mjs reads the line as part of the file: the same form, one line further down
  {
    const text = fs.readFileSync(path.join(ROOT, "examples/broken/b1_reserved_name.hlir"), "latin1");
    const told = t => { const done = compileWith(hosted.win64, latin(t)); return explain(Buffer.from(t, "latin1"), done.halt + 256 * done.offset); };
    const plain = told(text), map2 = told(MAP2_LINE + text);
    check1(plain.kind === "refusal" && map2.kind === "refusal" && map2.category === plain.category && map2.offset === plain.offset + 14
           && map2.line === plain.line + 1 && map2.column === plain.column && JSON.stringify(map2.hints) === JSON.stringify(plain.hints),
           "explain.mjs: a refusal under (target map2) is not explained as the plain one, 14 bytes and one line on");
  }
  // a third word, or map3, is not a request line: the module is then not the first form
  for (const line of ["(target map2 x)\n", "(target map3)\n"]) {
    const done = compileWith(hosted.win64, latin(line + fs.readFileSync(path.join(ROOT, "examples/01_smallest.hlir"), "latin1")));
    check1(done.halt !== 0, JSON.stringify(line) + " is accepted");
  }
}

for (const line of bad.slice(0, 20)) console.log("FAIL " + line);
console.log((bad.length ? `RESULT FAIL ${bad.length} of ` : "RESULT PASS ") + `${checks} checks: ${sources.length} sources and 3 written cases, ${mapped} maps of the sources with ${expressions} expressions, ${skipped} source-target pairs refused, ${refusals} refusals`);
process.exit(bad.length ? 1 : 0);
