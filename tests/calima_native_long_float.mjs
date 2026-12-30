// Long f64 spellings in the published Calima grammar, through both Native stages.
// Usage: node tests/calima_native_long_float.mjs [COMPILER_BINARY]
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import * as Calima from "../calima/calima.mjs";
import {compilerEngine, defaultNativeCompiler, nativeHostTarget} from "../tools/compiler-engine.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const host = nativeHostTarget();
if (!host) throw new Error("Native Calima long-float test needs Windows or Linux");
const compiler = process.argv[2] ? path.resolve(process.argv[2]) : defaultNativeCompiler(root);
const W = createRequire(import.meta.url)("../wasm/sh2-wasm-f64-strict.js");
const source = fs.readFileSync(path.join(root, "native/calima_pilot.hlir"));
const stageEngine = compilerEngine(root, host, "compare", compiler);
let stage;
try {
  const built = stageEngine.run(source);
  assert.equal(built.halt, 0);
  stage = built.output;
} finally { stageEngine.dispose(); }
const work = path.join(root, "build", "calima-long-float", process.platform);
fs.mkdirSync(work, {recursive: true});
const stageExe = path.join(work, "frontend" + (process.platform === "win32" ? ".exe" : ""));
fs.writeFileSync(stageExe, stage);
if (process.platform !== "win32") fs.chmodSync(stageExe, 0o700);
const stageWeb = W.instantiate(W.compile(source.toString("ascii")));
const cases = [
  ["zero-exponent", "0e" + "0".repeat(100), 0n],
  ["negative-zero", "-0.0e" + "0".repeat(100), 1n << 63n],
  ["leading-exponent-zeros", "1e" + "0".repeat(100) + "1", 0x4024000000000000n],
  ["compensated-fraction", "0." + "0".repeat(1200) + "1e1200", 0x3fb999999999999an],
  ["source-cap", "0e" + "0".repeat(60000), 0n],
];
let checks = 2;
for (const [name, literal, bits] of cases) {
  const input = `function ${name.replaceAll("-", "_")}() -> f64:\n` +
    `    effects none\n    return ${literal}\n`;
  assert.ok(Buffer.byteLength(input) <= 65536);
  const expected = Calima.toTessera(Calima.parse(input));
  const nativeStage = spawnSync(stageExe, [], {input, maxBuffer: 2 << 20});
  assert.equal(nativeStage.status, 0, nativeStage.stderr.toString());
  assert.equal(nativeStage.stdout.toString(), expected);
  const webStage = stageWeb.run(Buffer.from(input));
  assert.equal(webStage.halt, 0);
  assert.equal(Buffer.from(webStage.output).toString(), expected);
  checks += 5;
  let hostProduct;
  for (const target of ["win64", "linux", "wasm"]) {
    const engine = compilerEngine(root, target, "compare", compiler);
    let product;
    try {
      const text = (target === "wasm" ? "(target wasm)\n" : "") + expected;
      const built = engine.run(Buffer.from(text));
      assert.equal(built.halt, 0);
      product = built.output;
    } finally { engine.dispose(); }
    checks++;
    if (target === host) {
      hostProduct = product;
      const exe = path.join(work, name + (process.platform === "win32" ? ".exe" : ""));
      fs.writeFileSync(exe, product);
      if (process.platform !== "win32") fs.chmodSync(exe, 0o700);
      const ran = spawnSync(exe, [], {maxBuffer: 1024});
      assert.equal(ran.status, 0, ran.stderr.toString());
      assert.equal(ran.stdout.readBigUInt64LE(0), bits);
      checks += 2;
    }
  }
  if (name === "source-cap") {
    const inputFile = path.join(work, "source-cap.calima");
    const outputFile = path.join(work, "source-cap-cli" +
      (process.platform === "win32" ? ".exe" : ""));
    fs.writeFileSync(inputFile, input);
    const command = process.platform === "win32" ? "powershell.exe" : "bash";
    const args = process.platform === "win32" ?
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
        path.join(root, "native/build-calima.ps1"), "-Source", inputFile, "-Output", outputFile] :
      [path.join(root, "native/build-calima.sh"), inputFile, outputFile];
    const built = spawnSync(command, args, {cwd: root, windowsHide: true, maxBuffer: 2 << 20});
    assert.equal(built.status, 0, built.stderr.toString());
    assert.deepEqual(fs.readFileSync(outputFile), hostProduct);
    checks += 2;
  }
}
console.log(`RESULT PASS ${checks} Native Calima long-float checks on ${process.platform}`);
