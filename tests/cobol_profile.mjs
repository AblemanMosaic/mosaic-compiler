// Defined COMP20C COBOL cases: Python reference, native and WebAssembly.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {compileCobol, Refusal} from "../polyglot/cobol/compile.mjs";
import {compileWith, wasmCompiler, SOURCE} from "../tools/bootstrap.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const W = createRequire(import.meta.url)(path.join(root, "wasm/sh2-wasm-f64-strict.js"));
const compiler = wasmCompiler(root, process.platform === "linux" ? "source/growable-compiler-v1.hlir" : SOURCE);
const reference = path.join(root, "polyglot/cobol/reference.py");
const python = process.platform === "win32" ? "python" : "python3";
const fixture = fs.readFileSync(path.join(root, "polyglot/cobol/examples/r025.cob"), "utf8");
const variant = (x, y, commands = "ADD Y TO X.", display = "X") =>
  fixture.replace("VALUE 40.", `VALUE ${x}.`).replace("VALUE 6.", `VALUE ${y}.`)
    .replace("ADD Y TO X.", commands).replace("DISPLAY X.", `DISPLAY ${display}.`);
const cases = [fixture, variant(0, 0), variant(9, 7), variant(18446744073709551615n, 1),
  variant(5, 13, "ADD X TO Y.", "Y"), variant(3, 4, "ADD Y TO X.\nADD X TO Y.", "Y"),
  variant(11, 2, "ADD X TO X."), variant(1, 99, "ADD Y TO X.\nADD Y TO X."),
  variant(8, 6, "ADD X TO Y.\nADD Y TO X."), variant(2, 3, "ADD X TO Y.\nADD X TO Y.\nADD Y TO X.")];
const executable = path.join(root, "build", process.platform === "win32" ? "cobol-profile.exe" : "cobol-profile");
fs.mkdirSync(path.dirname(executable), {recursive: true});
let checks = 0;
for (const source of cases) {
  const expected = spawnSync(python, [reference], {input: source, encoding: "utf8"});
  assert.equal(expected.status, 0, expected.stderr);
  const {tessera} = compileCobol(source);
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
for (const source of ["", fixture.replace("STOP RUN.", ""), fixture.replace("ADD Y TO X.", "SUBTRACT Y FROM X."),
  fixture.replace("ADD Y TO X.", "ADD Z TO X."), fixture.replace("01 Y", "01 X"),
  fixture.replace("9(4)", "9(0)"), fixture + "DISPLAY X.\n"]) {
  assert.throws(() => compileCobol(source), Refusal);
  checks++;
}
console.log(`RESULT PASS ${checks} COBOL checks on ${process.platform}: Python reference, native and WebAssembly`);
