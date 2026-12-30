// Defined-input R025-style Forth cases: Python reference, native and WebAssembly.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {compileForth, Refusal} from "../polyglot/forth/compile.mjs";
import {compileWith, wasmCompiler, SOURCE} from "../tools/bootstrap.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const W = createRequire(import.meta.url)(path.join(root, "wasm/sh2-wasm-f64-strict.js"));
const compiler = wasmCompiler(root, process.platform === "linux" ? "source/growable-compiler-v1.hlir" : SOURCE);
const reference = path.join(root, "polyglot/forth/reference.py");
const python = process.platform === "win32" ? "python" : "python3";
const cases = [
  "5 DUP * 17 +", "0", "18446744073709551615 1 +", "0 1 -",
  "2 3 SWAP -", "7 9 * 5 +", "2 3 4 + *", "99 DUP SWAP -",
  "18446744073709551616", "1 2 SWAP 3 * +",
  "2 3 OVER * +", "4 5 6 ROT - +", "18446744073709551615 2 3 ROT OVER + * +",
];
const executable = path.join(root, "build", process.platform === "win32" ? "forth-profile.exe" : "forth-profile");
fs.mkdirSync(path.dirname(executable), {recursive: true});
let checks = 0;
for (const source of cases) {
  const expected = spawnSync(python, [reference], {input: source, encoding: "utf8"});
  assert.equal(expected.status, 0, expected.stderr);
  const {tessera} = compileForth(source);
  const wasm = W.compile(tessera);
  const wasmBuild = compileWith(compiler, Buffer.from("(target wasm)\n" + tessera));
  assert.equal(wasmBuild.halt, 0);
  assert.deepEqual(Buffer.from(wasmBuild.output), Buffer.from(wasm.bytes));
  const nativeBuild = compileWith(compiler, Buffer.from(tessera));
  assert.equal(nativeBuild.halt, 0);
  fs.writeFileSync(executable, nativeBuild.output);
  if (process.platform !== "win32") fs.chmodSync(executable, 0o755);
  const native = spawnSync(executable, [], {input: Buffer.alloc(0)});
  if (native.error) throw native.error;
  const ran = W.instantiate(wasm).run(new Uint8Array(0));
  const word = BigInt(expected.stdout.trim());
  assert.equal(native.status, 0);
  assert.equal(ran.halt, 0);
  assert.equal(native.stdout.readBigUInt64LE(0), word);
  assert.equal(Buffer.from(ran.output).readBigUInt64LE(0), word);
  checks += 6;
}
for (const source of ["", "1 2", "DUP", "1 +", "1 2 ROT", "1 OVER", "1 2 3 ROT",
  "1 2 + +", "1 2 3 SWAP"])
  { assert.throws(() => compileForth(source), Refusal); checks++; }
console.log(`RESULT PASS ${checks} Forth checks on ${process.platform}: Python reference, native and WebAssembly`);
