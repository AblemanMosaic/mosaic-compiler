// r009: several reads and writes regions per platform binding, and the native host path.
//
//   node tests/r009_bindings.mjs <compiler.exe> [<work folder>]
//
// (bind NAME (class C) (params ...) [(returns T)] [(reads A ...)] [(writes A ...)]): 1 to 4
// regions in each list. The host gets, after the declared parameters, an offset and a byte
// length for every reads region in the order written, then for every writes region. With
// exactly one writes region the result is the count of bytes written (above the region's size:
// halt 11); with two or more it is a plain u64 that nothing checks.
//
// What is checked:
//   1. three ways: for modules with binds of 0, 1, 2 and 4 regions each way the JS target
//      (strict and plain) and the compiler with (target wasm) give the same module bytes, the
//      compiler gives a native program, and the binding list in the module and in the native
//      program's tail says the same: version 1 with at most one region each way, version 2
//      otherwise;
//   2. pinned bytes: every unchanged source of tests/r009_bindings_pins.json compiles to
//      its historical bytes. The recursive example has a declared-depth revision in r017;
//      that row retains its prior hashes and pins the revised source and output;
//   3. JS runs: each module run with raw imports, through the generated bindings layer in
//      record mode, and replayed from the log: the same calls, output, halt and fuel; a replay
//      that diverges is stopped; tools/make_bindings.mjs refuses damaged version 2 sections;
//   4. native runs on Windows, when gcc is on the PATH: the native program run inside a C host
//      (native/mosaic-loader.c, with its byte-emitted bridge) prints the calls, halt, fuel and output
//      of the JS run, for every case of tools/native_host_cases.mjs; and run by itself it has
//      no host and exits 11. The same cases run on Linux in tools/linux-check.sh;
//      r010: the loader reads a body before it runs it. Every native program of the examples,
//      fixtures, modules, base fixtures and lib loads; the compiler's own code, from its first
//      function to its end, reads entirely as instructions of the loader's table; and the bodies
//      of tools/native_host_cases.mjs bodyMutants (foreign instructions, jumps out of the body or
//      into an instruction, calls that are not to a function, rip-relative operands, a host call
//      or r11 outside the host call sequence, a changed sequence) are refused, each at its byte
//      and with its reason, by the hosts of three cases;
//   5. refusals: each bad form is refused by the JS target (both files) and by the compiler
//      both ways with the same category.
// Prints one RESULT line; exit status 0 only when every check passes.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { hostCases, bindModule, DEEP, scriptedImports, scriptedProfile, ending, bodyMutants, refusalText, programLayout, LOAD_CHECK_C } from "../tools/native_host_cases.mjs";
import { describe, decodePayload, sectionPayload, generate, signatureOf } from "../tools/make_bindings.mjs";
import {win64Before} from "./win64_before.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require_ = createRequire(import.meta.url);
const W = require_(path.join(ROOT, "wasm", "sh2-wasm-f64-strict.js"));
const PLAIN = require_(path.join(ROOT, "wasm", "sh2-wasm-f64.js"));
const EXE = process.argv[2];
if (!EXE) { console.error("usage: node tests/r009_bindings.mjs <compiler.exe> [<work folder>]"); process.exit(2); }
const work = process.argv[3] ? path.resolve(process.argv[3]) : fs.mkdtempSync(path.join(os.tmpdir(), "r009-bindings-"));
fs.mkdirSync(work, { recursive: true });

let checks = 0;
const bad = [];
const check = (ok, what) => { checks++; if (!ok) bad.push(what); return ok; };
const sha = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const hex = bytes => Buffer.from(bytes).toString("hex");
const same = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;
const compile = (text, wasm) => {
  const done = spawnSync(EXE, [], { input: Buffer.concat([Buffer.from(wasm ? "(target wasm)\n" : "", "latin1"), Buffer.from(text, "latin1")]), maxBuffer: 1 << 28, windowsHide: true });
  if (done.status === null) throw new Error("the compiler did not run: " + (done.error ? done.error.message : done.signal));
  return { status: done.status >>> 0, category: done.status & 255, bytes: done.stdout };
};
const tally = { modules: 0, pins: 0, js_runs: 0, replays: 0, native_runs: 0, refusals: 0, loads: 0, refused_bodies: 0 };

// The binding list in the tail of a native Windows program (the layout of mosaic.bindings).
function nativeList(exe) {
  const pe = exe.readUInt32LE(0x3c), sections = pe + 24 + exe.readUInt16LE(pe + 20) + 40;
  const text = exe.subarray(exe.readUInt32LE(sections + 20), exe.readUInt32LE(sections + 20) + exe.readUInt32LE(sections + 8));
  if (text.subarray(text.length - 8).toString("latin1") !== "MOSAICN1") return null;
  const tail = text.length - 48, at = Number(text.readBigUInt64LE(tail + 8)), size = Number(text.readBigUInt64LE(tail + 16));
  return { list: decodePayload(text.subarray(at, at + size)), hostCell: text.readBigUInt64LE(tail + 24), cells: text.readBigUInt64LE(tail + 32) };
}

// ---- 1. three ways ---------------------------------------------------------------------------
const small = (binds, body) => `(module t (profile sh2) (entry main)
 (fuel 100) (effects platform) (input 1) (output 8)
${binds}
 (data d (bytes "x"))
 (arena a 8 (bytes))
 (arena b 8 (bytes))
 (arena c 2 (record (v u64)))
 (arena e 8 (bytes))
 (fn main (params) (locals (n u64)) (returns u64)
  (block ${body})))
`;
const modules = [
  ["single: at most one region each way", bindModule("single", [0, 1]), 1],
  ["matrix: 0, 1, 2 and 4 regions each way", bindModule("matrix", [0, 1, 2, 4]), 2],
  ["wide: 0, 2 and 4", bindModule("wide", [0, 2, 4]), 2],
  ["deep: a platform module with (depth N)", DEEP, 1],
  ["examples/14_platform.hlir", fs.readFileSync(path.join(ROOT, "examples", "14_platform.hlir"), "latin1"), 1],
  ["examples/23_multi_bind.hlir", fs.readFileSync(path.join(ROOT, "examples", "23_multi_bind.hlir"), "latin1"), 2],
  ["two reads only", small(" (bind x (class sink) (params) (reads a b))", "(host x) (return (u64 0))"), 2],
  ["two writes only", small(" (bind x (class source) (params) (returns u64) (writes a b))", "(return (host x))"), 2],
  ["four and four, a region both ways", small(" (bind x (class source) (params (p f64)) (returns u64) (reads a b c d) (writes c b a e))", "(return (host x (f64 2.5)))"), 2],
  ["one read, two writes, declared but not called", small(" (bind x (class source) (params) (returns u64) (reads d) (writes a c))\n (bind y (class sink) (params))", "(host y) (return (u64 0))"), 2],
  ["a bind before the arenas it names", small(" (bind x (class sink) (params (p u64)) (reads e c a))", "(host x (u64 1)) (return (u64 0))"), 2],
  ["the same region read and written, one each: version 1", small(" (bind x (class source) (params) (returns u64) (reads a) (writes a))", "(return (host x))"), 1],
];
const compiledOf = new Map();
for (const [name, text, version] of modules) {
  tally.modules++;
  let js = null, plain = null;
  try { js = W.compile(text); plain = PLAIN.compile(text); } catch (error) { check(false, `${name}: the JS target refuses: ${error.message}`); continue; }
  compiledOf.set(name, js);
  check(same(js.bytes, plain.bytes), `${name}: the strict and the plain JS target differ`);
  const w = compile(text, true), n = compile(text, false);
  check(w.status === 0 && same(w.bytes, js.bytes), `${name}: (target wasm) exit ${w.category}, ${w.bytes.length} bytes against the JS target's ${js.bytes.length}`);
  check(n.status === 0 && n.bytes.length > 0, `${name}: native exit ${n.category}`);
  let valid = true;
  try { new WebAssembly.Module(js.bytes); } catch { valid = false; }
  check(valid, `${name}: the module does not validate`);
  // the list in the module
  const info = describe(js.bytes);
  check(info !== null && info.version === version && info.schema === "mosaic.bindings.v" + version, `${name}: section version ${info && info.version}, expected ${version}`);
  if (!info) continue;
  const listOf = x => (Array.isArray(x) ? x : x ? [x] : []);
  js.bindings.forEach((b, k) => {
    const item = info.bindings[k];
    const want = JSON.stringify([b.name, b.class, b.params, b.returns, b.readsAll, b.writesAll]);
    check(JSON.stringify([item.name, item.class, item.params, item.returns, listOf(item.reads), listOf(item.writes)]) === want, `${name}: the section's binding ${b.name} differs from compile().bindings`);
    check(JSON.stringify(b.reads) === JSON.stringify(b.readsAll[0] || null) && JSON.stringify(b.writes) === JSON.stringify(b.writesAll[0] || null), `${name}: reads and writes are not the first regions of ${b.name}`);
    check(b.readsAll.length <= 4 && b.writesAll.length <= 4, `${name}: more than 4 regions`);
  });
  // the import types: the parameters, then two i32 for every region
  const imports = WebAssembly.Module.imports(new WebAssembly.Module(js.bytes));
  check(imports.length === js.bindings.length && imports.every((x, k) => x.module === "mosaic_platform" && x.name === js.bindings[k].name), `${name}: imports`);
  // the list in the native program: the same bindings, regions and sizes (offsets count from the cells)
  if (n.status === 0) {
    const native = nativeList(n.bytes);
    check(native !== null && native.list.version === version, `${name}: native list version ${native && native.list.version}`);
    if (native) {
      const shape = list => list.bindings.map(b => [b.name, b.class, b.params, b.returns, listOf(b.reads).map(a => [a.name, a.bytes, a.stride]), listOf(b.writes).map(a => [a.name, a.bytes, a.stride])]);
      check(JSON.stringify(shape(native.list)) === JSON.stringify(shape(info)), `${name}: the native program's binding list differs from the module's`);
    }
  }
}

// ---- 2. unchanged bytes ----------------------------------------------------------------------
{
  const pins = JSON.parse(fs.readFileSync(path.join(ROOT, "tests", "r009_bindings_pins.json"), "utf8")).pins;
  check(JSON.stringify(Object.keys(pins).filter(name => pins[name].revision)) === JSON.stringify(["examples/08_functions.hlir"]),
    "pin revisions must identify only the r017 recursive example");
  const generated = { "generated: single": bindModule("single", [0, 1]), "generated: deep": DEEP };
  for (const [name, pin] of Object.entries(pins)) {
    tally.pins++;
    const bytes = name in generated ? Buffer.from(generated[name], "latin1") : fs.readFileSync(path.join(ROOT, name));
    if (!check(sha(bytes) === pin.source_sha256, `pin ${name}: the source is not the one pinned`)) continue;
    for (const [way, wasm] of [["wasm", true], ["native", false]]) {
      const done = compile(bytes.toString("latin1"), wasm);
      const got = done.status === 0 ? sha(win64Before(Buffer.from(done.bytes))) : "exit " + done.category;
      check(got === pin[way], `pin ${name}: ${way} gives ${got}, pinned ${pin[way]}`);
    }
  }
}

// ---- 3. JS runs: raw imports, the layer in record mode, replay ----------------------------------
const INPUTS = ["", "00", "05", "10", "11", "ff"];
async function layerOf(name, js) {
  const file = path.join(work, name + ".bindings.mjs");
  fs.writeFileSync(file, generate(js.bytes, name).layer);
  return import(pathToFileURL(file).href + "?" + sha(js.bytes));
}
const runner = (exports, js, input) => {          // one run of an instantiated module, as W.instantiate(...).run
  const memory = new Uint8Array(exports.memory.buffer);
  memory.set(input, 0);
  exports.inputLength.value = BigInt(input.length);
  exports.fuel.value = js.fuel;
  exports.halt.value = 0;
  let halt = 0, output = new Uint8Array(0);
  try {
    const n = Number(BigInt.asUintN(64, exports.run()));
    if (n > js.outputCap) halt = 11;
    else output = new Uint8Array(exports.memory.buffer).slice(js.outputBase, js.outputBase + n);
  } catch (error) {
    if (!exports.halt.value) throw error;
    halt = exports.halt.value;
  }
  return { halt, output, used: js.fuel - exports.fuel.value, memory: sha(new Uint8Array(exports.memory.buffer)) };
};
for (const name of ["single", "matrix", "wide"]) {
  const js = compiledOf.get([...compiledOf.keys()].find(k => k.startsWith(name + ":")));
  if (!js) continue;
  const L = await layerOf(name, js);
  const info = describe(js.bytes);
  check(L.BINDINGS.sha256 === info.sha256 && L.LAYER === "mosaic.bindings.layer.r002", `${name}: the generated layer`);
  for (const b of info.bindings) {
    const n = x => (Array.isArray(x) ? x.length : x ? 1 : 0);
    const part = (word, k) => (k === 0 ? "" : k === 1 ? " " + word : " " + word + " " + k);
    check(signatureOf(b) === `${b.class}(${b.params.join(",")})${b.returns ? " -> " + b.returns : ""}${part("reads", n(b.reads))}${part("writes", n(b.writes))}`, `${name}: signature of ${b.name}: ${signatureOf(b)}`);
  }
  let logs = [];
  for (const input of INPUTS) {
    tally.js_runs++;
    const bytes = Buffer.from(input, "hex");
    // raw imports
    const raw = scriptedImports(js), instance = W.instantiate(js, raw.imports);
    raw.attach(instance);
    const run = instance.run(bytes);
    const text = raw.lines.map(l => l + "\n").join("") + ending(run);
    check(!raw.lines.some(l => l.startsWith("BAD")), `${name} ${input}: an import was called with bounds that are not the binding list's`);
    // the layer, recording
    const scripted = scriptedProfile(js);
    const platform = L.instantiate(js.bytes, scripted.profile, { mode: "record", reads: "view" });
    const recorded = runner(platform.exports, js, bytes);
    const layerText = scripted.lines.map(l => l + "\n").join("") + ending(recorded);
    check(layerText === text, `${name} ${input}: through the layer the run differs from the run with raw imports`);
    const log = platform.takeLog();
    check(log.entries.length === scripted.lines.length, `${name} ${input}: ${log.entries.length} log entries for ${scripted.lines.length} calls`);
    // the layer with copies of the reads regions: the same run
    const copies = scriptedProfile(js);
    const copied = runner(L.instantiate(js.bytes, copies.profile, { mode: "record" }).exports, js, bytes);
    check(copies.lines.join("\n") === scripted.lines.join("\n") && copied.memory === recorded.memory, `${name} ${input}: reads as copies differ from reads as views`);
    // replay: no profile, the same output, halt, fuel and memory
    tally.replays++;
    const replay = L.instantiate(js.bytes, null, { mode: "replay", log: JSON.parse(JSON.stringify(log)) });
    const replayed = runner(replay.exports, js, bytes);
    let finished = true;
    try { replay.finish(); } catch { finished = false; }
    // (after a count above the region, halt 11, the log does not hold what the host wrote: memory is compared for the other runs)
    check(finished && replayed.halt === recorded.halt && hex(replayed.output) === hex(recorded.output) && replayed.used === recorded.used &&
          (recorded.halt === 11 || replayed.memory === recorded.memory),
      `${name} ${input}: the replay differs (halt ${replayed.halt}, output ${hex(replayed.output)})`);
    check(JSON.stringify(replay.takeLog().entries) === JSON.stringify(log.entries), `${name} ${input}: the replayed log differs`);
    logs.push({ input, log, halt: recorded.halt });
    // what the rule says about the count
    const halted11 = run.halt === 11, want = input ? parseInt(input, 16) : 3;
    if (name === "wide") check(!halted11 && run.halt === 0, `${name} ${input}: halt ${run.halt}; with two or more writes regions no count is checked`);
    else check(halted11 === (want > 16), `${name} ${input}: halt ${run.halt}; a count above the 16 bytes of the one writes region halts 11, and no other`);
  }
  // a replay of another input's log is stopped at the first call that differs
  const a = logs.find(l => l.input === "05"), b = logs.find(l => l.input === "10");
  let stopped = null;
  try { runner(L.instantiate(js.bytes, null, { mode: "replay", log: a.log }).exports, js, Buffer.from(b.input, "hex")); } catch (error) { stopped = error; }
  check(stopped instanceof L.ReplayError && stopped.index === 1, `${name}: a diverging replay was not stopped at call 1, the first with an argument (${stopped && stopped.message})`);
  // a log whose written bytes were changed is refused by its seal
  const damaged = JSON.parse(JSON.stringify(a.log));
  const entry = damaged.entries.find(e => e[0] === "source" && typeof e[5] === "string" && e[5].length);
  entry[5] = (entry[5][0] === "0" ? "1" : "0") + entry[5].slice(1);
  let refused = null;
  try { L.instantiate(js.bytes, null, { mode: "replay", log: damaged }); } catch (error) { refused = error; }
  check(refused instanceof L.PlatformError && /seal/.test(refused.message), `${name}: a damaged log was not refused`);
}
{ // record mode: one writes region is held to its count; two or more are not, and are logged whole
  const text = small(" (bind one (class source) (params) (returns u64) (writes a))\n (bind two (class source) (params) (returns u64) (writes a b))",
                     "(assign n (host two)) (assign n (add n (host one))) (return (u64 0))");
  const js = W.compile(text), L = await layerOf("count", js);
  const profile = sloppy => ({ two: (a, b) => { a.fill(7); b.fill(8); return 1; }, one: a => { a[0] = 1; if (sloppy) a[5] = 9; return 1; } });
  const good = L.instantiate(js.bytes, profile(false), { mode: "record" });
  const run = runner(good.exports, js, new Uint8Array(0));
  const log = good.takeLog();
  check(run.halt === 0 && log.entries[0][5] === "07".repeat(8) + "08".repeat(8) && log.entries[1][5] === "01", `record: the written bytes logged are ${JSON.stringify(log.entries.map(e => e[5]))}`);
  const sloppy = runner(L.instantiate(js.bytes, profile(true), { mode: "record" }).exports, js, new Uint8Array(0));
  check(sloppy.halt === 11, `record: a source with one writes region that changed a byte past its count: halt ${sloppy.halt}`);
  const info = describe(js.bytes);
  check(info.bindings[0].signature === "source() -> u64 writes" && info.bindings[1].signature === "source() -> u64 writes 2", "signatures of one and two writes regions");
}
{ // make_bindings: both versions are read back exactly; version 2 sections the compiler does not write are refused
  const uleb = n => { const out = []; do { let b = n & 127; n >>>= 7; if (n) b |= 128; out.push(b); } while (n); return out; };
  const str = text => [...uleb(text.length), ...Buffer.from(text, "latin1")];
  const vec = items => [...uleb(items.length), ...items.flat()];
  const TYPE = { u64: 0x7e, f64: 0x7c };
  const arena = a => [...str(a.name), ...uleb(a.offset), ...uleb(a.bytes), ...uleb(a.stride)];
  const listOf = x => (Array.isArray(x) ? x : x ? [x] : []);
  const encode = (version, list) => Buffer.from([version, list.effects === "platform" ? 1 : 0,
    ...vec(list.bindings.map(b => [...str(b.name), b.class === "source" ? 1 : 0, ...vec(b.params.map(t => [TYPE[t]])), b.returns ? TYPE[b.returns] : 0x40,
      ...(version === 1 ? [listOf(b.reads).length | (listOf(b.writes).length << 1), ...listOf(b.reads).flatMap(arena), ...listOf(b.writes).flatMap(arena)]
                        : [...vec(listOf(b.reads).map(arena)), ...vec(listOf(b.writes).map(arena))])])),
    ...vec(list.data.map(d => [...str(d.name), ...uleb(d.offset), ...uleb(d.length)]))]);
  const refuses = (bytes, what) => { let ok = false; try { decodePayload(bytes); } catch { ok = true; } check(ok, `make_bindings accepts ${what}`); };
  for (const [name, js] of compiledOf) {
    const payload = Buffer.from(sectionPayload(js.bytes)), list = decodePayload(payload);
    check(same(encode(list.version, list), payload), `${name}: the section read by make_bindings and written again differs`);
  }
  const two = W.compile(small(" (bind x (class source) (params) (returns u64) (reads a b) (writes c e))", "(return (host x))"));
  const list2 = decodePayload(sectionPayload(two.bytes));
  check(list2.version === 2, "the section of a two-region bind is version 2");
  const one = decodePayload(sectionPayload(W.compile(small(" (bind x (class source) (params) (returns u64) (reads a) (writes c))", "(return (host x))")).bytes));
  check(one.version === 1, "the section of a one-region bind is version 1");
  const edit = change => { const copy = JSON.parse(JSON.stringify(list2)); change(copy.bindings[0], copy); return copy; };
  check(decodePayload(encode(2, list2)).bindings[0].writes[1].name === "e", "the encoder of this test");
  const v3 = encode(2, list2); v3[0] = 3; refuses(v3, "a version 3 section");
  const v1 = encode(2, list2); v1[0] = 1; refuses(v1, "a version 2 payload marked version 1");
  refuses(encode(2, one), "a version 2 section in which no bind has two regions in a list");
  refuses(encode(2, edit(b => { b.reads[1] = b.reads[0]; })), "a region twice in one list");
  refuses(encode(2, edit(b => { b.reads = [0, 1, 2, 3, 4].map(k => ({ ...b.reads[0], name: "r" + k })); })), "five regions in a list");
  refuses(encode(2, edit(b => { b.writes[1].name = "d"; })), "a data form in writes");
  refuses(encode(2, edit(b => { b.class = "sink"; b.returns = null; })), "a sink with writes");
  refuses(encode(2, edit(b => { b.returns = "f64"; })), "writes with an f64 result");
  const file = path.join(work, "two.wasm");
  fs.writeFileSync(file, two.bytes);
  const cli = spawnSync(process.execPath, [path.join(ROOT, "tools", "make_bindings.mjs"), file], { encoding: "utf8" });
  const written = cli.status === 0 ? JSON.parse(fs.readFileSync(path.join(work, "two.bindings.json"), "utf8")) : null;
  check(written !== null && written.schema === "mosaic.bindings.v2" && written.bindings[0].reads.length === 2 && written.bindings[0].writes[1].name === "e", `make_bindings on a version 2 module: exit ${cli.status}`);
}

// ---- 4. native runs on Windows -----------------------------------------------------------------
let nativeNote = process.env.MOSAIC_NO_GCC === "1" ? "not run (GCC-free qualification)" : "not run (not Windows)";
if (process.platform === "win32" && process.env.MOSAIC_NO_GCC !== "1") {
  const gcc = spawnSync("gcc", ["--version"], { encoding: "utf8" });
  if (gcc.status !== 0) nativeNote = "not run (no gcc on the PATH)";
  else {
    nativeNote = "run";
    const native = path.join(ROOT, "native");
    for (const c of await hostCases(ROOT)) {
      const program = path.join(work, c.id + ".exe"), host = path.join(work, c.id + "-host.exe"), source = path.join(work, c.id + ".c");
      const done = compile(c.source, false);
      if (!check(done.status === 0, `${c.id}: native exit ${done.category}`)) continue;
      fs.writeFileSync(program, done.bytes);
      fs.writeFileSync(source, c.c);
      const alone = spawnSync(program, [], { input: Buffer.alloc(0), timeout: 60000, windowsHide: true });
      check(alone.status === 11 && alone.stdout.length === 0, `${c.id}: run by itself the program exits ${alone.status}, expected 11`);
      const built = spawnSync("gcc", ["-O2", "-Wall", "-Wextra", "-Werror", "-std=c11", "-static-libgcc", "-I" + native, source,
        path.join(native, "mosaic-loader.c"), "-o", host], { encoding: "utf8", windowsHide: true });
      if (!check(built.status === 0, `${c.id}: gcc did not build the host: ${(built.stderr || "").slice(0, 300)}`)) continue;
      c.inputs.forEach((input, k) => {
        tally.native_runs++;
        const run = spawnSync(host, [program, c.message, ...(input ? [input] : [])], { encoding: "latin1", timeout: 60000, windowsHide: true });
        const got = (run.stdout || "").replace(/\r\n/g, "\n");
        check(run.status === 0 && got === c.expected[k], `${c.id} input "${input}": the native host run differs from the JS run (exit ${run.status}): ${got.split("\n").slice(-4).join(" | ")}`);
      });
      // r010: changed bodies are refused before anything runs
      if (["scripted-single", "scripted-deep", "example-14_platform"].includes(c.id)) {
        fs.mkdirSync(path.join(work, "refuse"), { recursive: true });
        for (const m of bodyMutants(done.bytes)) {
          tally.refused_bodies++;
          const file = path.join(work, "refuse", c.id + "." + m.id + ".exe");
          fs.writeFileSync(file, m.bytes);
          const run = spawnSync(host, [file, c.message], { encoding: "latin1", timeout: 60000, windowsHide: true });
          const said = (run.stderr || "").replace(/\r\n/g, "\n");
          check(run.status === 2 && said === refusalText(m) && !run.stdout, `${c.id} ${m.id}: the changed body was not refused as expected (exit ${run.status}): ${said.trim()} | expected ${refusalText(m).trim()}`);
        }
      }
    }
    // r010: every native program of the repository's sources loads (nothing is run)
    const tool = path.join(work, "load-check.exe"), toolSource = path.join(work, "load-check.c");
    fs.writeFileSync(toolSource, LOAD_CHECK_C);
    const builtTool = spawnSync("gcc", ["-O2", "-Wall", "-Wextra", "-Werror", "-std=c11", "-static-libgcc", "-I" + native, toolSource,
      path.join(native, "mosaic-loader.c"), "-o", tool], { encoding: "utf8", windowsHide: true });
    if (check(builtTool.status === 0, `load-check: gcc did not build it: ${(builtTool.stderr || "").slice(0, 300)}`)) {
      const programs = [];
      fs.mkdirSync(path.join(work, "load"), { recursive: true });
      for (const dir of ["examples", "tests/fixtures/accept", "tests/modules", "tests/base-fixtures", "lib"]) {
        if (!fs.existsSync(path.join(ROOT, dir))) continue;
        for (const name of fs.readdirSync(path.join(ROOT, dir)).filter(n => n.endsWith(".hlir")).sort()) {
          const source = fs.readFileSync(path.join(ROOT, dir, name), "latin1");
          if (/\(effects system\)/.test(source)) continue; // standalone OS runtime, not a host-loaded body
          const done = compile(source, false);
          if (done.status !== 0) continue;
          const file = path.join(work, "load", dir.replace(/\//g, "_") + "_" + name.replace(/\.hlir$/, ".exe"));
          fs.writeFileSync(file, done.bytes);
          programs.push(file);
        }
      }
      const loaded = spawnSync(tool, programs, { encoding: "latin1", timeout: 120000, windowsHide: true });
      const lines = (loaded.stdout || "").replace(/\r\n/g, "\n").trim().split("\n");
      tally.loads = lines.filter(l => l.startsWith("loaded ")).length;
      check(loaded.status === 0 && tally.loads === programs.length && programs.length >= 40, `load-check: ${tally.loads} of ${programs.length} programs load: ${lines.filter(l => !l.startsWith("loaded ")).slice(0, 3).join(" | ")}`);
      // the table holds every instruction of the compiler's own code, from its first function on
      const exe = fs.readFileSync(EXE), layout = programLayout(exe);
      const firstFunction = layout.t.indexOf(Buffer.from("554889e5", "hex"));
      const extent = spawnSync(tool, ["--extent", EXE, layout.text.offset.toString(16), firstFunction.toString(16), layout.end.toString(16)], { encoding: "latin1", windowsHide: true });
      check(extent.status === 0 && (extent.stdout || "").trim() === layout.end.toString(16) && layout.end - firstFunction > 100000,
        `load-check: the compiler's own code reads as the table's instructions from 0x${firstFunction.toString(16)} to 0x${(extent.stdout || "").trim()}, not to its end 0x${layout.end.toString(16)}`);
    }
  }
}

// ---- 5. refusals -------------------------------------------------------------------------------
const refusal = (binds, body = "(return (u64 0))", fn = "") => `(module t (profile sh2) (entry main)
 (fuel 100) (effects platform) (input 1) (output 8)
${binds}
 (bind keep (class sink) (params))
 (data d (bytes "x"))
 (arena a 8 (bytes))
 (arena b 8 (bytes))
 (arena c 2 (record (v u64)))
 (arena e 8 (bytes))
 (arena f 8 (bytes))
${fn} (fn main (params) (locals (n u64)) (returns u64)
  (block ${body})))
`;
const refused = [
  ["five regions in reads", 18, refusal(" (bind x (class sink) (params) (reads a b c e f))")],
  ["five regions in writes", 18, refusal(" (bind x (class source) (params) (returns u64) (writes a b c e f))")],
  ["a region twice in reads", 19, refusal(" (bind x (class sink) (params) (reads a b a))")],
  ["a region twice in writes", 19, refusal(" (bind x (class source) (params) (returns u64) (writes a a))")],
  ["a data form in writes, second", 15, refusal(" (bind x (class source) (params) (returns u64) (writes a d))")],
  ["a data form in writes, alone", 15, refusal(" (bind x (class source) (params) (returns u64) (writes d))")],
  ["input in reads", 15, refusal(" (bind x (class sink) (params) (reads a input))")],
  ["output in writes", 15, refusal(" (bind x (class source) (params) (returns u64) (writes a output))")],
  ["an unknown region in reads", 14, refusal(" (bind x (class sink) (params) (reads a zz))")],
  ["an unknown region in writes", 14, refusal(" (bind x (class source) (params) (returns u64) (writes zz a))")],
  ["(reads) with no region", 16, refusal(" (bind x (class sink) (params) (reads))")],
  ["(writes) with no region", 16, refusal(" (bind x (class source) (params) (returns u64) (writes))")],
  ["a sink with two writes regions", 15, refusal(" (bind x (class sink) (params) (writes a b))")],
  ["two writes regions, returns f64", 15, refusal(" (bind x (class source) (params) (returns f64) (writes a b))")],
  ["two writes regions, no returns", 15, refusal(" (bind x (class source) (params) (writes a b))")],
  ["a form in reads", 16, refusal(" (bind x (class sink) (params) (reads a (b)))")],
  ["writes before reads", 16, refusal(" (bind x (class source) (params) (returns u64) (writes a b) (reads c e))")],
  ["two reads parts", 16, refusal(" (bind x (class sink) (params) (reads a) (reads b))")],
  ["a shape as a bind parameter", 15, refusal(" (bind x (class sink) (params (r (bytes))) (reads a b))")],
  ["a region as a host argument", 14, refusal(" (bind x (class sink) (params (p u64)) (reads a b))", "(host x a) (return (u64 0))")],
  ["a region parameter as a host argument", 15, refusal(" (bind x (class sink) (params (p u64)) (reads a b))", "(return (call g a))", " (fn g (params (r (bytes))) (locals) (returns u64) (block (host x r) (return (u64 0))))\n")],
  ["a region parameter named in reads", 14, refusal(" (bind x (class sink) (params) (reads a r))", "(return (call g a))", " (fn g (params (r (bytes))) (locals) (returns u64) (block (host x) (return (u64 0))))\n")],
];
for (const [name, category, text] of refused) {
  tally.refusals++;
  let strict = "accepted", plain = "accepted";
  try { W.compile(text); } catch { strict = "refused"; }
  try { PLAIN.compile(text); } catch { plain = "refused"; }
  const w = compile(text, true), n = compile(text, false);
  check(strict === "refused" && plain === "refused" && w.category === category && n.category === category && w.bytes.length === 0 && n.bytes.length === 0,
    `refusal ${name}: JS strict ${strict}, plain ${plain}, (target wasm) exit ${w.category}, native exit ${n.category}; expected ${category}`);
}
// the forms next to the refused ones are accepted
for (const [name, text] of [["four regions each way", refusal(" (bind x (class source) (params) (returns u64) (reads a b c d) (writes a b c e))")],
                            ["a region in reads and in writes", refusal(" (bind x (class source) (params) (returns u64) (reads a b) (writes b a))")]]) {
  let js = null;
  try { js = W.compile(text); } catch { /* refused */ }
  const w = compile(text, true), n = compile(text, false);
  check(js !== null && w.status === 0 && n.status === 0 && same(w.bytes, js.bytes), `${name}: not accepted three ways`);
}

for (const b of bad) console.log("FAIL " + b);
console.log((bad.length ? `RESULT FAIL ${bad.length} of ` : "RESULT PASS ") + `${checks} checks: ${tally.modules} modules three ways, ${tally.pins - 1} unchanged pins and 1 revised example, ` +
  `${tally.js_runs} JS runs each with raw imports, recorded and ${tally.replays} replayed, native host runs on Windows: ${nativeNote}${nativeNote === "run" ? " (" + tally.native_runs + "; " + tally.loads + " programs loaded, " + tally.refused_bodies + " changed bodies refused)" : ""}, ${tally.refusals} refusals`);
process.exit(bad.length ? 1 : 0);
