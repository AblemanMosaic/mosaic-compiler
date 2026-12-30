// Exercise the Core conformance boundary on a native target and WebAssembly.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {checkProfile} from "../tools/profile.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const W = createRequire(import.meta.url)(path.join(root, "wasm/sh2-wasm-f64-strict.js"));
const Plain = createRequire(import.meta.url)(path.join(root, "wasm/sh2-wasm-f64.js"));
const compiler = path.resolve(process.argv[2] || "");
if (!process.argv[2]) throw new Error("usage: node tests/resource_envelope.mjs NATIVE_COMPILER");
const locals = Array.from({length: 128}, (_, i) => `(v${i} u64)`).join(" ");
let recursive = "(call dive (add n (u64 1)))";
for (let i = 0; i < 64; i++) recursive = `(add (u64 0) ${recursive})`;
const source = `(module resource_probe (profile sh2) (entry main)
 (fuel 2000) (effects bounded_stream) (input 1) (output 1) (depth 32)
 (arena big 131070 (record (x u64)))
 (fn main (params) (locals) (returns u64)
  (block (return (call dive (u64 0)))))
 (fn dive (params (n u64)) (locals ${locals}) (returns u64)
  (block
   (if (lt n (u64 40)) (block (return ${recursive})) (block))
   (return n))))\n`;
assert.equal(checkProfile(source, "core"), null);
let deeper = "(call dive (add n (u64 1)))";
for (let i = 0; i < 112; i++) deeper = `(add (u64 0) ${deeper})`;
const extraWork = "(assign v0 (u64 0))\n   ".repeat(100);
assert.match(checkProfile(source.replace(recursive, deeper).replace("   (return n)", `   ${extraWork}(return n)`), "core").message,
  /call stack estimate/);
assert.match(checkProfile(source.replace("131070", "131071"), "core").message, /body exceeds/);
assert.match(checkProfile(source.replace("(v127 u64)", "(v127 u64) (v128 u64)"), "core").message, /128 locals/);
const compile = bytes => {
  const p = spawnSync(compiler, [], {input: Buffer.from(bytes), maxBuffer: 8 * 1024 * 1024});
  if (p.error || p.status !== 0) throw new Error(`compiler refused: ${p.error || p.status}`);
  return p.stdout;
};
const binary = compile(source);
const wasm = compile("(target wasm)\n" + source);
const expected = W.compile(source);
assert.deepEqual(wasm, Buffer.from(expected.bytes));
const wasmRun = W.instantiate(expected).run(Buffer.alloc(0));
assert.equal(wasmRun.halt, 32);
assert.equal(wasmRun.output.length, 0);
const destination = path.join(root, "build", process.platform === "win32" ?
  "resource-envelope.exe" : "resource-envelope");
fs.mkdirSync(path.dirname(destination), {recursive: true});
fs.writeFileSync(destination, binary);
if (process.platform !== "win32") fs.chmodSync(destination, 0o755);
const native = spawnSync(destination, [], {input: Buffer.alloc(0), timeout: 30000});
if (native.error) throw native.error;
assert.equal(native.status, 32);
assert.equal(native.stdout.length, 0);

// Raw sh2 has the same call-stack refusal on every compiler path.
const recurse = `(module stack_probe (profile sh2) (entry main)
 (fuel 1000) (effects bounded_stream) (input 1) (output 1)
 (fn main (params) (locals) (returns u64)
  (block (return (call dive))))
 (fn dive (params) (locals) (returns u64)
  (block (return (call dive)))))\n`;
const bounded = recurse.replace("(output 1)", "(output 1) (depth 8)");
const large = bounded.replace("(depth 8)", "(depth 500)")
  .replace("(fn dive (params) (locals)", `(fn dive (params) (locals ${locals})`);
const nearLocals = Array.from({length: 10}, (_, i) => `(v${i} u64)`).join(" ");
const near = bounded.replace("(depth 8)", "(depth 500)")
  .replace("(fn dive (params) (locals)", `(fn dive (params) (locals ${nearLocals})`);
const over = near.replace("(v9 u64)", `(v9 u64) ${Array.from({length: 10}, (_, i) => `(v${i + 10} u64)`).join(" ")}`);
const hiddenCall = `(module hidden (profile sh2) (entry main)
 (fuel 1000) (effects platform) (input 1) (output 1)
 (bind pass (class source) (params (v u64)) (returns u64))
 (define x (host pass (call dive)))
 (fn dive (params) (locals) (returns u64) (block (return x)))
 (fn main (params) (locals) (returns u64) (block (return (call dive)))))\n`;
for (const [label, text] of [["unbounded recursion", recurse], ["oversized bounded recursion", large],
  ["above stack boundary", over], ["call in a define", hiddenCall]]) {
  assert.throws(() => W.compile(text), /resource (recursion requires|call stack exceeds)/, label);
  assert.throws(() => Plain.compile(text), /resource (recursion requires|call stack exceeds)/, label);
  for (const src of [text, "(target wasm)\n" + text]) {
    const result = spawnSync(compiler, [], {input: src, maxBuffer: 8 * 1024 * 1024});
    assert.equal(result.status & 255, 18, label);
    assert.equal(result.stdout.length, 0, label);
  }
}
const boundedWasm = W.compile(bounded);
assert.deepEqual(Plain.compile(bounded).bytes, boundedWasm.bytes);
assert.deepEqual(compile("(target wasm)\n" + bounded), Buffer.from(boundedWasm.bytes));
const boundedFile = path.join(root, "build", process.platform === "win32" ? "resource-bounded.exe" : "resource-bounded");
fs.writeFileSync(boundedFile, compile(bounded));
if (process.platform !== "win32") fs.chmodSync(boundedFile, 0o755);
assert.equal(W.instantiate(boundedWasm).run(Buffer.alloc(0)).halt, 32);
assert.equal(spawnSync(boundedFile, [], {input: Buffer.alloc(0)}).status, 32);
const nearWasm = W.compile(near);
assert.deepEqual(Plain.compile(near).bytes, nearWasm.bytes);
assert.deepEqual(compile("(target wasm)\n" + near), Buffer.from(nearWasm.bytes));
const nearFile = path.join(root, "build", process.platform === "win32" ? "resource-near.exe" : "resource-near");
fs.writeFileSync(nearFile, compile(near));
if (process.platform !== "win32") fs.chmodSync(nearFile, 0o755);
assert.equal(W.instantiate(nearWasm).run(Buffer.alloc(0)).halt, 32);
assert.equal(spawnSync(nearFile, [], {input: Buffer.alloc(0)}).status, 32);
const heavy = near.replace("(fn main", "(arena big 3600000 (record (v u64)))\n (fn main");
const heavyWasm = W.compile(heavy);
assert.deepEqual(compile("(target wasm)\n" + heavy), Buffer.from(heavyWasm.bytes));
const heavyFile = path.join(root, "build", process.platform === "win32" ? "resource-heavy.exe" : "resource-heavy");
fs.writeFileSync(heavyFile, compile(heavy));
if (process.platform !== "win32") fs.chmodSync(heavyFile, 0o755);
assert.equal(W.instantiate(heavyWasm).run(Buffer.alloc(0)).halt, 32);
assert.equal(spawnSync(heavyFile, [], {input: Buffer.alloc(0)}).status, 32);
console.log(`RESULT PASS resource envelope on ${process.platform}: Core limits, raw recursion refusal, 500-call and 3.6M-cell boundary`);
