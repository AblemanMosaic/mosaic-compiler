// R025-style BASIC subset through Tessera, native and WebAssembly.
//   node tests/basic_profile.mjs NATIVE_COMPILER
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {compileBasic, runBasic, Refusal} from "../polyglot/basic/compile.mjs";

const require = createRequire(import.meta.url);
const W = require("../wasm/sh2-wasm-f64-strict.js");
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const compiler = process.argv[2];
if (!compiler) throw new Error("usage: node tests/basic_profile.mjs NATIVE_COMPILER");
const reference = path.join(root, "polyglot/basic/reference.py");
const python = process.platform === "win32" ? "python" : "python3";
const fixture = fs.readFileSync(path.join(root, "polyglot/basic/examples/r025.bas"));
assert.equal(crypto.createHash("sha256").update(fixture).digest("hex"),
  "8c76f97373bfb37ff1040be2d939c2876add552e648fc3a41129f69009a5f712");
const cases = [
  ["R025 exact source", fixture.toString("utf8"), "42"],
  ["precedence", "10 RESULT 2 + 3 * 4\n", "14"],
  ["parentheses", "10 RESULT (2 + 3) * 4\n", "20"],
  ["case and comments", "10 rem ignored\n20 let X = 6\n30 ReSuLt x * 7\n", "42"],
  ["sequential let", "10 LET A = 7\n20 LET B = A + 2\n30 RESULT B * 5\n", "45"],
  ["wrap addition", "10 LET X = 18446744073709551615\n20 RESULT X + 1\n", "0"],
  ["wrap subtraction", "10 RESULT 0 - 1\n", "18446744073709551615"],
  ["wrap multiplication", "10 RESULT 18446744073709551615 * 2\n", "18446744073709551614"],
  ["literal modularity", "10 RESULT 18446744073709551616\n", "0"],
];
const rejected = [
  "RESULT 1\n", "10 RESULT 1\n20 RESULT 2\n", "20 RESULT 1\n10 REM old\n",
  "10 LET X = 1\n20 LET x = 2\n30 RESULT X\n", "10 RESULT Y\n",
  "10 LET X = Y\n20 LET Y = 1\n30 RESULT X\n", "10 RESULT 6 / 2\n",
  "10 RESULT 1 REM ignored\n", "10 RESULT -1\n", "10 RESULT café\n",
  "10 REM only comment\n", "10 RESULT 1\n" + " ".repeat(1 << 20),
];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mosaic-basic-"));
let checks = 1;
const same = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks++; };
const run = (exe, input) => {
  const done = spawnSync(exe, [], {input, maxBuffer: 1 << 20});
  if (done.error) throw done.error;
  return done;
};

try {
  for (const [index, [name, source, expected]] of cases.entries()) {
    const independent = spawnSync(python, [reference], {input: source, encoding: "utf8"});
    same(independent.status, 0, `${name} Python reference status`);
    same(independent.stdout.trim(), expected, `${name} Python reference value`);
    const compiled = compileBasic(source);
    same(runBasic(source).value, expected, `${name} hosted result`);
    const wasm = W.compile(compiled.tessera);
    const wasmResult = W.instantiate(wasm).run(new Uint8Array(0));
    same(wasmResult.halt, 0, `${name} WebAssembly halt`);
    same(Buffer.from(wasmResult.output).readBigUInt64LE(0).toString(), expected, `${name} WebAssembly value`);
    const wasmBuild = run(compiler, Buffer.from("(target wasm)\n" + compiled.tessera));
    same(wasmBuild.status, 0, `${name} compiler WebAssembly status`);
    same(wasmBuild.stdout, Buffer.from(wasm.bytes), `${name} compiler WebAssembly bytes`);
    const nativeBuild = run(compiler, Buffer.from(compiled.tessera));
    same(nativeBuild.status, 0, `${name} native compilation`);
    const exe = path.join(tmp, `basic_${index}${process.platform === "win32" ? ".exe" : ""}`);
    fs.writeFileSync(exe, nativeBuild.stdout);
    fs.chmodSync(exe, 0o755);
    const nativeResult = run(exe, Buffer.alloc(0));
    same(nativeResult.status, 0, `${name} native status`);
    same(nativeResult.stdout.length, 8, `${name} native output width`);
    same(nativeResult.stdout.readBigUInt64LE(0).toString(), expected, `${name} native value`);
  }
  for (const source of rejected) {
    assert.throws(() => compileBasic(source), Refusal);
    checks++;
  }
  console.log(`RESULT PASS ${checks} checks; R025 BASIC fixture and subset on native and WebAssembly`);
} finally {
  fs.rmSync(tmp, {recursive: true, force: true});
}
