// Larger Calima byte-processing program against an independent Base64 reference.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import * as Calima from "../calima/calima.mjs";
import {compilerEngine, nativeHostTarget} from "../tools/compiler-engine.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const source = fs.readFileSync(path.join(root, "calima/examples/base64_bytes.calima"), "ascii");
const tessera = Calima.toTessera(Calima.parse(source));
const W = createRequire(import.meta.url)("../wasm/sh2-wasm-f64-strict.js");
const reference = W.compile(tessera);
const host = nativeHostTarget();
if (!host) throw new Error("Base64 qualification requires Windows or Linux");
const native = compilerEngine(root, host, "compare");
let binary;
try { binary = native.run(Buffer.from(tessera)); }
finally { native.dispose(); }
assert.equal(binary.halt, 0);
const web = compilerEngine(root, "wasm", "compare");
try {
  const built = web.run(Buffer.from("(target wasm)\n" + tessera));
  assert.equal(built.halt, 0);
  assert.deepEqual(Buffer.from(built.output), Buffer.from(reference.bytes));
} finally { web.dispose(); }
const executable = path.join(root, "build", process.platform === "win32" ? "calima-base64.exe" : "calima-base64");
fs.writeFileSync(executable, binary.output);
if (process.platform === "linux") fs.chmodSync(executable, 0o700);
const inputs = [Buffer.alloc(0), Buffer.from([0]), Buffer.from([255]),
  Buffer.from("M"), Buffer.from("Ma"), Buffer.from("Man"), Buffer.from("Hello, Mosaic!"),
  ...[3, 4, 255, 256, 1023, 1024].map(n => Buffer.from(Array.from({length: n}, (_, i) => (37 * i + 11) & 255)))];
let checks = 3;
for (const input of inputs) {
  const want = Buffer.from(input.toString("base64"), "ascii");
  const ran = spawnSync(executable, [], {input, timeout: 30000});
  assert.equal(ran.status, 0, `native length ${input.length}: ${ran.stderr}`);
  assert.deepEqual(ran.stdout, want);
  const wasm = W.instantiate(reference).run(input);
  assert.equal(wasm.halt, 0);
  assert.deepEqual(Buffer.from(wasm.output), want);
  checks += 4;
}
const over = Buffer.alloc(1025, 1);
const nativeOver = spawnSync(executable, [], {input: over});
assert.equal(nativeOver.status, 2);
assert.equal(nativeOver.stdout.length, 0);
assert.equal(W.instantiate(reference).run(over).halt, 2);
checks += 3;
console.log(`RESULT PASS ${checks} Calima Base64 checks on ${process.platform}: native, WebAssembly, independent reference`);
