// Fixed stack-budget probes. No random inputs or generated machine-code mutations.
// Usage: node tests/stack_budget.mjs NATIVE_COMPILER
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
import {checkProfile} from "../tools/profile.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const compiler = process.argv[2] && path.resolve(process.argv[2]);
if (!compiler || !fs.existsSync(compiler) || !["win32", "linux"].includes(process.platform))
  throw new Error("usage: node tests/stack_budget.mjs NATIVE_COMPILER (Windows or Linux)");
const work = path.join(root, "build", "stack-budget");
fs.mkdirSync(work, {recursive: true});
const W = createRequire(import.meta.url)(path.join(root, "wasm/sh2-wasm-f64-strict.js"));
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const nativeBudget = 2 * 1024 * 1024;
const locals = Array.from({length: 128}, (_, i) => `(v${i} u64)`).join(" ");
let deep = "(call dive (add n (u64 1)))";
for (let i = 0; i < 64; i++) deep = `(add (u64 0) ${deep})`;
const core = `(module core_stack_budget (profile sh2) (entry main)
 (fuel 2000) (effects bounded_stream) (input 1) (output 1) (depth 32)
 (arena big 131070 (record (x u64)))
 (fn main (params) (locals) (returns u64) (block (return (call dive (u64 0)))))
 (fn dive (params (n u64)) (locals ${locals}) (returns u64)
  (block
   (if (lt n (u64 40)) (block (return ${deep})) (block))
   (return n))))\n`;
const work92 = "(assign v0 (u64 0))\n   ".repeat(92);
const coreNear = core.replace("(fuel 2000)", "(fuel 10000)")
  .replace("   (if (lt n", `   ${work92}(if (lt n`);
const nearLocals = Array.from({length: 10}, (_, i) => `(v${i} u64)`).join(" ");
const raw = `(module raw_stack_budget (profile sh2) (entry main)
 (fuel 2000) (effects bounded_stream) (input 1) (output 1) (depth 500)
 (arena big 3600000 (record (x u64)))
 (fn main (params) (locals) (returns u64) (block (return (call dive (u64 0)))))
 (fn dive (params (n u64)) (locals ${nearLocals}) (returns u64)
  (block (return (call dive (add n (u64 1)))))))\n`;
assert.equal(checkProfile(core, "core"), null);
assert.equal(checkProfile(coreNear, "core"), null);
assert.match(checkProfile(coreNear.replace(work92, work92 + "(assign v0 (u64 0))\n   "), "core").message,
  /call stack estimate/);
const compile = bytes => {
  const result = spawnSync(compiler, [], {input: bytes, maxBuffer: 32 * 1024 * 1024, timeout: 30000});
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `compiler refused ${result.status}`);
  return result.stdout;
};
const wasmChild = `const fs=require('fs'); const W=require(process.argv[1]);
 const source=fs.readFileSync(process.argv[2],'ascii');
 const result=W.instantiate(W.compile(source)).run(Buffer.alloc(0));
 process.stdout.write(JSON.stringify({halt:result.halt,output:Buffer.from(result.output).toString('hex')}));`;
const results = [];
for (const [name, source] of [["core", core], ["core_near", coreNear], ["raw", raw]]) {
  const text = Buffer.from(source, "ascii");
  const file = path.join(work, name + ".hlir");
  fs.writeFileSync(file, text);
  const web = W.compile(source);
  assert.deepEqual(compile(Buffer.concat([Buffer.from("(target wasm)\n"), text])),
    Buffer.from(web.bytes), `${name}: wasm bytes`);
  const nativeBytes = compile(text);
  const executable = path.join(work, name + (process.platform === "win32" ? ".exe" : ".elf"));
  let originalReserve = null;
  if (process.platform === "win32") {
    const pe = nativeBytes.readUInt32LE(0x3c), optional = pe + 24;
    assert.equal(nativeBytes.toString("ascii", pe, pe + 4), "PE\0\0");
    assert.equal(nativeBytes.readUInt16LE(optional), 0x20b);
    originalReserve = Number(nativeBytes.readBigUInt64LE(optional + 72));
    assert.ok(originalReserve >= nativeBudget);
    nativeBytes.writeBigUInt64LE(BigInt(nativeBudget), optional + 72);
  }
  fs.writeFileSync(executable, nativeBytes);
  if (process.platform === "linux") fs.chmodSync(executable, 0o755);
  const native = process.platform === "win32" ?
    spawnSync(executable, [], {input: Buffer.alloc(0), timeout: 10000}) :
    spawnSync("bash", ["-c", 'ulimit -s 2048; exec "$1"', "stack-budget", executable],
      {input: Buffer.alloc(0), timeout: 10000});
  if (native.error) throw native.error;
  assert.equal(native.status, 32, `${name}: native stack budget or halt`);
  assert.equal(native.stdout.length, 0);
  const child = spawnSync(process.execPath, ["--stack-size=1024", "-e", wasmChild,
    path.join(root, "wasm/sh2-wasm-f64-strict.js"), file],
  {encoding: "utf8", timeout: 10000, maxBuffer: 1024 * 1024});
  if (child.error) throw child.error;
  assert.equal(child.status, 0, `${name}: WebAssembly child: ${child.stderr}`);
  assert.deepEqual(JSON.parse(child.stdout), {halt: 32, output: ""});
  results.push({name, source_bytes: text.length, source_sha256: hash(text),
    native_stack_budget_bytes: nativeBudget, original_pe_reserve_bytes: originalReserve,
    v8_stack_flag_kib: 1024, halt: 32});
}
console.log(JSON.stringify({schema: "mosaic.stack-budget.v1", platform: process.platform,
  node: process.version, results, status: "PASS"}));
