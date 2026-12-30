// R025-style Scheme subset through Tessera, native and WebAssembly.
//   node tests/scheme_profile.mjs NATIVE_COMPILER
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {compileScheme, runScheme, Refusal} from "../polyglot/scheme/compile.mjs";

const require = createRequire(import.meta.url);
const W = require("../wasm/sh2-wasm-f64-strict.js");
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const compiler = process.argv[2];
if (!compiler) throw new Error("usage: node tests/scheme_profile.mjs NATIVE_COMPILER");
const fixture = fs.readFileSync(path.join(root, "polyglot/scheme/examples/r025.scm"));
assert.equal(crypto.createHash("sha256").update(fixture).digest("hex"),
  "578081dcf33086faa7201f8c4038a7eeef767a0966275908d46538f6abc70fe5");
const cases = [
  ["R025 exact source", fixture.toString("utf8"), "44"],
  ["wrap addition", "(define (mosaic-main) (let ((x 18446744073709551615)) (+ x 1)))", "0"],
  ["wrap subtraction", "(define (mosaic-main) (let ((x 0)) (- x 1)))", "18446744073709551615"],
  ["wrap multiplication", "(define (mosaic-main) (let ((x 18446744073709551615)) (* x 2)))", "18446744073709551614"],
  ["sequential let", "(define (mosaic-main) (let ((x 7) (y (+ x 2))) (* y 5)))", "45"],
  ["true branch", "(define (mosaic-main) (let ((x 6)) (if (> x 4) (+ x 3) (- x 2))))", "9"],
  ["false branch", "(define (mosaic-main) (let ((x 6)) (if (< x 4) (+ x 3) (- x 2))))", "4"],
  ["equality", "(define (mosaic-main) (let ((x 6)) (if (= x 6) 1 2)))", "1"],
  ["literal modularity", "(define (mosaic-main) (let () 18446744073709551616))", "0"],
];
const rejected = [
  "(define (mosaic-main) (let () 1)) (define (other) 2)",
  "(define (mosaic-main) (let ((x 1) (x 2)) x))",
  "(define (mosaic-main) (let ((x y) (y 1)) x))",
  "(define (mosaic-main) (let () (/ 4 2)))",
  "(define (mosaic-main) (let () (if 1 2 3)))",
  "(define (mosaic-main) (let () (+ 1)))",
  "(define (mosaic-main) (let () 1)) ; ignored source",
  "(define (mosaic-main) 1)",
  "(define (mosaic-main) (let () café))",
  "(".repeat(8193),
];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mosaic-scheme-"));
let checks = 1;
const same = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks++; };
const run = (exe, input) => {
  const done = spawnSync(exe, [], {input, maxBuffer: 1 << 20});
  if (done.error) throw done.error;
  return done;
};

try {
  for (const [index, [name, source, expected]] of cases.entries()) {
    const compiled = compileScheme(source);
    same(runScheme(source).value, expected, `${name} hosted result`);
    const wasm = W.compile(compiled.tessera);
    const wasmResult = W.instantiate(wasm).run(new Uint8Array(0));
    same(wasmResult.halt, 0, `${name} WebAssembly halt`);
    same(Buffer.from(wasmResult.output).readBigUInt64LE(0).toString(), expected, `${name} WebAssembly value`);
    const wasmBuild = run(compiler, Buffer.from("(target wasm)\n" + compiled.tessera));
    same(wasmBuild.status, 0, `${name} compiler WebAssembly status`);
    same(wasmBuild.stdout, Buffer.from(wasm.bytes), `${name} compiler WebAssembly bytes`);
    const nativeBuild = run(compiler, Buffer.from(compiled.tessera));
    same(nativeBuild.status, 0, `${name} native compilation`);
    const exe = path.join(tmp, `scheme_${index}${process.platform === "win32" ? ".exe" : ""}`);
    fs.writeFileSync(exe, nativeBuild.stdout);
    fs.chmodSync(exe, 0o755);
    const nativeResult = run(exe, Buffer.alloc(0));
    same(nativeResult.status, 0, `${name} native status`);
    same(nativeResult.stdout.length, 8, `${name} native output width`);
    same(nativeResult.stdout.readBigUInt64LE(0).toString(), expected, `${name} native value`);
  }
  for (const source of rejected) {
    assert.throws(() => compileScheme(source), Refusal);
    checks++;
  }
  console.log(`RESULT PASS ${checks} checks; R025 fixture and Scheme subset on native and WebAssembly`);
} finally {
  fs.rmSync(tmp, {recursive: true, force: true});
}
