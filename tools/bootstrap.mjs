// Rebuild the compiler from its source with Node alone: no seed binary is run.
//
//   node bootstrap.mjs <repo root> <out.exe>
//
// 1. wasm/sh2-wasm-f64-strict.js (the JS implementation of the language) compiles
//    source/win64-growable-compiler-v1.hlir to a WebAssembly module: the compiler as a wasm program.
// 2. That module is run with the same source text as its input. Its output is the Windows compiler.
// The sha256 of the result is printed. qualify.py then checks that the result, run natively,
// compiles the same source to the same bytes (the fixed point). With a third argument, an
// existing compiler binary, the result is also compared with that file.
//
// One thing differs from the native build. The source's header declares small tables
// ((input 65536), (output 262144), (arena tr 24000 ...)): natively a module named native_compiler
// gets a runtime whose arenas grow on demand, so those numbers are only starting sizes. A wasm
// module has fixed memory, so the header of the text GIVEN TO THE JS TARGET is rewritten with
// larger tables (see raisedHeader). Only capacities change; no function is touched, and the text
// given to the wasm compiler as INPUT is the file's bytes, unchanged. The raised tables stay inside
// the strict JS target's limits (4,000,000 cells, fuel 150,000,000).
// r010: this command builds its wasm compiler with bootstrapHeader, which sizes the tables that do
// not grow with the source for the one source it compiles, so the cells it leaves free are room for
// the compiler's source to grow. wasmCompiler, for any other use, keeps raisedHeader.
//
// Node 22. No dependencies. Exit status: 0 built (and equal to the given binary, if one was given),
// 1 built but different from it, 2 not built.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";

export const SOURCE = "source/win64-growable-compiler-v1.hlir";
export const JS_TARGET = "wasm/sh2-wasm-f64-strict.js";

// Capacities of the wasm-hosted compiler. The current source is about 491,000 bytes
// and its (target map2) output is about 1,176,000 bytes. Leave growth room in all
// three node tables, input and output while staying under 4,000,000 cells.
export const INPUT_BYTES = 655360;
export const OUTPUT_BYTES = 1507328;
export const ARENA_FACTOR = 3;        // every table of more than one record: 3 times its size ...
export const ARENA_FLOOR = 2048;      // ... and at least this many records,
export const ARENA_SIZES = {tr: 118784, anno: 118784, src: 118784, rl: 8192, wmk: 2048, wmo: 16384,
  ps: 4096, xt: 4096, bt: 4096, wx: 4096, wb: 4096}; // deep parser and code-generation stacks

export const sha256 = bytes => crypto.createHash("sha256").update(bytes).digest("hex");

// The source text with the capacities in its header raised. The header is everything before the
// first function; each replacement must match exactly once, or the source is not the one expected.
export function raisedHeader(text) {
  const firstFunction = text.indexOf("\n (fn ");
  if (firstFunction < 0) throw new Error("no function in the source");
  let head = text.slice(0, firstFunction);
  const once = (pattern, replacement) => {
    if (head.split(pattern).length !== 2) throw new Error("expected exactly one " + pattern + " in the header");
    head = head.replace(pattern, replacement);
  };
  once("(input 65536)", "(input " + INPUT_BYTES + ")");
  once("(output 262144)", "(output " + OUTPUT_BYTES + ")");
  let arenas = 0, sized = 0;
  head = head.replace(/\(arena ([a-z][a-z0-9_]*) ([0-9]+) \(record /g, (form, name, extent) => {
    arenas += 1;
    const n = Number(extent);
    sized += Object.hasOwn(ARENA_SIZES, name) ? 1 : 0;
    return "(arena " + name + " " + (Object.hasOwn(ARENA_SIZES, name) ? ARENA_SIZES[name] : n === 1 ? 1 : Math.max(n * ARENA_FACTOR, ARENA_FLOOR)) + " (record ";
  });
  if (arenas !== head.split("(arena ").length - 1) throw new Error("an arena form of the header was not understood");
  if (sized !== Object.keys(ARENA_SIZES).length) throw new Error("a table named in ARENA_SIZES is not in the header");
  return head + text.slice(firstFunction);
}

// Step 1: the compiler as a wasm program. Returns {target, compiled, instance}.
export function wasmCompiler(root, source = SOURCE, header = raisedHeader) {
  const target = createRequire(import.meta.url)(path.resolve(root, JS_TARGET));
  const text = fs.readFileSync(path.resolve(root, source), "latin1");
  const compiled = target.compile(header(text));
  return {target, compiled, instance: target.instantiate(compiled)};
}

// r010: the header for the bootstrap alone (main below), which compiles one source: the compiler's.
// raisedHeader gives every table of more than one record at least ARENA_FLOOR records, as the
// hosted compiler may be given any program (the playground, explain.mjs and the tests use it so).
// Compiling the compiler's own source uses far less of the tables that do not grow with the length
// of a source (r010, measured: records in use of ps 50, rg 32, fd 132, vr 30, xt 20, bt 17); here each of those has BOOT_FACTOR times the records its header
// declares (the native compiler's starting sizes), and the functions BOOT_SIZES.funs. The input,
// the output, the tree tables and the call fix-ups are those of raisedHeader. The compiler this
// builds compiles the same bytes; only its tables, and so the wasm module, differ.
export const BOOT_FACTOR = 4;
export const BOOT_SIZES = {funs: 1024};   // 218 functions in r010's source; 97 declared
export function bootstrapHeader(text) {
  const raised = raisedHeader(text), cut = raised.indexOf("\n (fn ");
  const arena = /\(arena ([a-z][a-z0-9_]*) ([0-9]+) \(record /g;
  const declared = new Map([...text.slice(0, text.indexOf("\n (fn ")).matchAll(arena)].map(m => [m[1], Number(m[2])]));
  for (const name of Object.keys(BOOT_SIZES)) if (!declared.has(name)) throw new Error("a table named in BOOT_SIZES is not in the header");
  const head = raised.slice(0, cut).replace(arena, (form, name) => {
    const n = declared.get(name);
    if (Object.hasOwn(ARENA_SIZES, name) || n === 1) return form;
    return "(arena " + name + " " + (Object.hasOwn(BOOT_SIZES, name) ? BOOT_SIZES[name] : n * BOOT_FACTOR) + " (record ";
  });
  return head + raised.slice(cut);
}

// Step 2 (and any other compilation): run the wasm compiler on a source's bytes.
// Returns {halt, output, used, offset}. halt 0: output is the compiled program. Otherwise halt is
// the refusal category (the native compiler's exit status & 255) and offset is the byte offset
// the native compiler puts in exit status >> 8 (it is the diag field of the compiler's first
// arena, st, which the native start-up code reads when a require fails).
// A wasm instance keeps its memory from run to run, so each call takes a fresh instance.
export function compileWith(compiler, sourceBytes) {
  const instance = compiler.target.instantiate(compiler.compiled);
  if (sourceBytes.length > compiler.compiled.inputCap) return {halt: -1, output: new Uint8Array(0), used: 0n, offset: 0};
  const result = instance.run(sourceBytes);
  const st = new DataView(instance.exports.memory.buffer, compiler.compiled.arenaBase);
  return {...result, offset: result.halt ? Number(st.getBigUint64(ST_DIAG * 8, true)) : 0};
}
const ST_DIAG = 17;                   // (arena st 1 (record (pos u64) ... (diag u64) ...)): field 17

function main(argv) {
  if (argv.length !== 2 && argv.length !== 3) {
    console.error("usage: node bootstrap.mjs <repo root> <out.exe> [compiler binary to compare with]");
    return 2;
  }
  const [root, out, other] = argv;
  let t = performance.now();
  const compiler = wasmCompiler(root, SOURCE, bootstrapHeader);
  console.log("1. " + JS_TARGET + " compiled " + SOURCE + ": wasm module of " + compiler.compiled.bytes.length +
              " bytes, sha256 " + sha256(compiler.compiled.bytes) + " (" + Math.round(performance.now() - t) + " ms)");
  t = performance.now();
  const result = compileWith(compiler, new Uint8Array(fs.readFileSync(path.resolve(root, SOURCE))));
  if (result.halt !== 0 || result.output.length === 0) {
    console.error("2. the wasm compiler stopped: halt " + result.halt + ", offset " + result.offset);
    return 2;
  }
  fs.mkdirSync(path.dirname(path.resolve(out)), {recursive: true});
  fs.writeFileSync(out, result.output);
  const built = sha256(result.output);
  console.log("2. the wasm compiler compiled " + SOURCE + ": " + result.output.length + " bytes, fuel used " +
              result.used + " (" + Math.round(performance.now() - t) + " ms)");
  console.log("sha256 " + built + "  " + out);
  if (other === undefined) return 0;
  const want = sha256(fs.readFileSync(other));
  console.log(built === want ? "EQUAL to " + other : "DIFFERENT from " + other + " (sha256 " + want + ")");
  return built === want ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
