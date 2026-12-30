// Host scripts compose the Native Rust profile stage with Native Calima, without Node.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {compileProfile} from "../polyglot/profiles/compile.mjs";
import {compilerEngine, nativeHostTarget} from "../tools/compiler-engine.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const P = createRequire(import.meta.url)("../polyglot/profiles/core.cjs");
const W = createRequire(import.meta.url)("../wasm/sh2-wasm-f64-strict.js");
const host = nativeHostTarget();
if (!host) throw new Error("Native Rust pipeline needs Windows or Linux");
const work = path.join(root, "build/native-rust-pipeline", process.platform);
fs.mkdirSync(work, {recursive: true});
const invoke = (source, output, mode = "native") => {
  const command = process.platform === "win32" ? "powershell.exe" : "bash";
  const args = process.platform === "win32" ?
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(root, "native/build-rust.ps1"),
      "-Source", source, "-Output", output, "-Mode", mode] :
    [path.join(root, "native/build-rust.sh"), source, output,
      ...(mode === "native" ? [] : ["--" + mode])];
  const result = spawnSync(command, args, {cwd: root, windowsHide: true, maxBuffer: 1 << 20});
  if (result.error) throw result.error;
  return result;
};
const original = P.parse(P.SAMPLES[4].src, "Calima");
const rustSource = P.project(original, "Rust");
const source = path.join(work, "scale.rs");
fs.writeFileSync(source, rustSource);
const retained = compileProfile(rustSource, "Rust");
const expected = retained.tessera;
let checks = 0;
const calimaFile = path.join(work, "scale.calima");
const calimaStage = invoke(source, calimaFile, "calima");
assert.equal(calimaStage.status, 0, calimaStage.stderr.toString());
assert.equal(fs.readFileSync(calimaFile, "utf8"), retained.calima);
checks += 2;
const lower = path.join(work, "scale.hlir");
const lowered = invoke(source, lower, "lower");
assert.equal(lowered.status, 0, lowered.stderr.toString());
assert.equal(fs.readFileSync(lower, "utf8"), expected);
checks += 2;
const checked = invoke(source, path.join(work, "check"), "check");
assert.equal(checked.status, 0, checked.stderr.toString());
checks++;
const product = path.join(work, "scale" + (process.platform === "win32" ? ".exe" : ""));
const built = invoke(source, product);
assert.equal(built.status, 0, built.stderr.toString());
const engine = compilerEngine(root, host, "hosted");
try { assert.deepEqual(fs.readFileSync(product), Buffer.from(engine.run(Buffer.from(expected)).output)); }
finally { engine.dispose(); }
const input = Buffer.alloc(8);
input.writeBigInt64LE(21n);
const ran = spawnSync(product, [], {input});
assert.equal(ran.status, 0);
assert.equal(ran.stdout.readBigInt64LE(0), 42n);
checks += 4;
const web = path.join(work, "scale.wasm");
const wasmBuilt = invoke(source, web, "wasm");
assert.equal(wasmBuilt.status, 0, wasmBuilt.stderr.toString());
assert.deepEqual(fs.readFileSync(web), Buffer.from(W.compile(expected).bytes));
checks += 2;
const cross = process.platform === "win32" ? "linux" : "win64";
const crossFile = path.join(work, "scale." + cross);
const crossBuilt = invoke(source, crossFile, cross);
assert.equal(crossBuilt.status, 0, crossBuilt.stderr.toString());
const crossEngine = compilerEngine(root, cross, "hosted");
try { assert.deepEqual(fs.readFileSync(crossFile), Buffer.from(crossEngine.run(Buffer.from(expected)).output)); }
finally { crossEngine.dispose(); }
checks += 2;
const deepSource = rustSource.replace("mosaic_mul(x, 2)",
  "mosaic_neg(".repeat(48) + "x" + ")".repeat(48));
const deepFile = path.join(work, "deep.rs");
fs.writeFileSync(deepFile, deepSource);
const deepExpected = compileProfile(deepSource, "Rust").tessera;
for (const target of [cross, "wasm"]) {
  const output = path.join(work, "deep." + target);
  const result = invoke(deepFile, output, target);
  assert.equal(result.status, 0, result.stderr.toString());
  const engine = compilerEngine(root, target, "hosted");
  try { assert.deepEqual(fs.readFileSync(output),
    Buffer.from(engine.run(Buffer.from(target === "wasm" ?
      "(target wasm)\n" + deepExpected : deepExpected)).output)); }
  finally { engine.dispose(); }
  checks += 2;
}
const wrong = path.join(work, "invalid-import.rs");
fs.writeFileSync(wrong, "import os\n" + rustSource);
const refusal = invoke(wrong, path.join(work, "refused"));
assert.notEqual(refusal.status, 0);
assert.equal(fs.existsSync(path.join(work, "refused")), false);
checks += 2;
const invokeCli = (mode, extra = [], sourceFile = source) => {
  const command = process.platform === "win32" ? "powershell.exe" : "bash";
  const args = process.platform === "win32" ?
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(root, "native/mosaic.ps1"),
      mode, sourceFile, ...extra] :
    [path.join(root, "native/mosaic.sh"), mode, sourceFile, ...extra];
  return spawnSync(command, args, {cwd: root, windowsHide: true, maxBuffer: 1 << 20});
};
const cliCheck = invokeCli("check");
assert.equal(cliCheck.status, 0, cliCheck.stderr.toString());
const deepCheck = invokeCli("check", [], deepFile);
assert.equal(deepCheck.status, 0, deepCheck.stderr.toString());
checks++;
const cliOutput = path.join(work, "scale-cli" + (process.platform === "win32" ? ".exe" : ""));
const cliBuild = invokeCli("build", process.platform === "win32" ? ["-Output", cliOutput] : ["-o", cliOutput]);
assert.equal(cliBuild.status, 0, cliBuild.stderr.toString());
assert.deepEqual(fs.readFileSync(cliOutput), fs.readFileSync(product));
const inputFile = path.join(work, "input.bin");
fs.writeFileSync(inputFile, input);
const cliRun = invokeCli("run", process.platform === "win32" ? ["-InputFile", inputFile] : ["--input", inputFile]);
assert.equal(cliRun.status, 0, cliRun.stderr.toString());
assert.equal(cliRun.stdout.readBigInt64LE(0), 42n);
const inspectRows = (file, target) => {
  const extra = process.platform === "win32" ? ["-Target", target] : ["--target", target];
  const result = invokeCli("inspect", extra, file);
  assert.equal(result.status, 0, result.stderr.toString());
  const lines = result.stdout.toString().trimEnd().split(/\r?\n/);
  assert.equal(lines.shift(), "kind\tgeneratedLine\tsourceLine\tsourceColumn\tfrom\tto");
  checks += 2;
  return lines.map(line => {
    const [kind, generatedLine, sourceLine, sourceColumn, from, to] = line.split("\t");
    return {kind, generatedLine: +generatedLine, sourceLine: +sourceLine,
      sourceColumn: +sourceColumn, from: +from, to: +to};
  });
};
for (const target of [host, cross, "wasm"]) {
  const entries = inspectRows(source, target);
  for (const anchor of retained.lineMap) {
    assert.ok(entries.some(row => row.generatedLine === anchor.generatedLine &&
      row.sourceLine === anchor.sourceLine && row.sourceColumn === anchor.sourceColumn));
    checks++;
  }
  assert.ok(entries.some(row => row.sourceLine === 0 && row.sourceColumn === 0));
  checks++;
}
for (const index of [2, 7]) {
  const text = P.project(P.parse(P.SAMPLES[index].src, "Calima"), "Rust");
  const file = path.join(work, `sample-${index}.rs`);
  fs.writeFileSync(file, text);
  const entries = inspectRows(file, host);
  for (const anchor of compileProfile(text, "Rust").lineMap) {
    assert.ok(entries.some(row => row.generatedLine === anchor.generatedLine &&
      row.sourceLine === anchor.sourceLine && row.sourceColumn === anchor.sourceColumn));
    checks++;
  }
}
const explain = invokeCli("explain");
assert.equal(explain.status, 0, explain.stderr.toString());
assert.match(explain.stdout.toString(), /Native Rust accepted/);
const unknown = path.join(work, "invalid-unknown.rs");
fs.writeFileSync(unknown, rustSource.replace("mosaic_mul(x, 2)", "missing"));
const unknownExplain = invokeCli("explain", [], unknown);
assert.equal(unknownExplain.status, 1);
assert.deepEqual(JSON.parse(unknownExplain.stderr.toString()), {
  schema: "mosaic.profile-native-diagnostic.v1", language: "Rust", code: 6,
  line: 4, column: 12, stage: "Calima"
});
const wrongRequirement = path.join(work, "invalid-requirement.rs");
fs.writeFileSync(wrongRequirement,
  P.project(P.parse(P.SAMPLES[0].src, "Calima"), "Rust")
    .replace("(n >= 0)", "(missing >= 0)"));
const requirementExplain = invokeCli("explain", [], wrongRequirement);
assert.equal(requirementExplain.status, 1);
assert.deepEqual(JSON.parse(requirementExplain.stderr.toString()), {
  schema: "mosaic.profile-native-diagnostic.v1", language: "Rust", code: 6,
  line: 3, column: 21, stage: "Calima"
});
const stageRefusal = invokeCli("explain", [], wrong);
assert.equal(stageRefusal.status, 1);
assert.deepEqual(JSON.parse(stageRefusal.stderr.toString()), {
  schema: "mosaic.profile-native-diagnostic.v1", language: "Rust", code: 13,
  line: 1, column: 1, stage: "Rust"
});
checks += 13;
console.log(`RESULT PASS ${checks} Node-free Rust pipeline checks on ${process.platform}`);
