// Host scripts compose the Native Go expression stage with Native Calima, without Node.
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
if (!host) throw new Error("Native Go pipeline needs Windows or Linux");
const work = path.join(root, "build/native-go-pipeline", process.platform);
fs.mkdirSync(work, {recursive: true});
const invoke = (source, output, mode = "native") => {
  const command = process.platform === "win32" ? "powershell.exe" : "bash";
  const args = process.platform === "win32" ?
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(root, "native/build-go.ps1"),
      "-Source", source, "-Output", output, "-Mode", mode] :
    [path.join(root, "native/build-go.sh"), source, output,
      ...(mode === "native" ? [] : ["--" + mode])];
  const result = spawnSync(command, args, {cwd: root, windowsHide: true, maxBuffer: 1 << 20});
  if (result.error) throw result.error;
  return result;
};
const original = P.parse(P.SAMPLES[4].src, "Calima");
const go = P.project(original, "Go");
const source = path.join(work, "scale.go");
fs.writeFileSync(source, go);
const retained = compileProfile(go, "Go");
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
const wrong = path.join(work, "missing-marker.go");
fs.writeFileSync(wrong, go.replace("// @mosaic checked-integer.v0.1\n", ""));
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
const cliOutput = path.join(work, "scale-cli" + (process.platform === "win32" ? ".exe" : ""));
const cliBuild = invokeCli("build", process.platform === "win32" ? ["-Output", cliOutput] : ["-o", cliOutput]);
assert.equal(cliBuild.status, 0, cliBuild.stderr.toString());
assert.deepEqual(fs.readFileSync(cliOutput), fs.readFileSync(product));
const inputFile = path.join(work, "input.bin");
fs.writeFileSync(inputFile, input);
const cliRun = invokeCli("run", process.platform === "win32" ? ["-InputFile", inputFile] : ["--input", inputFile]);
assert.equal(cliRun.status, 0, cliRun.stderr.toString());
assert.equal(cliRun.stdout.readBigInt64LE(0), 42n);
let combinedCalima = "function combined(x: i32) -> i32:\n    effects none\n";
for (let depth = 0; depth < 15; depth++)
  combinedCalima += " ".repeat(4 + 4 * depth) + "if x >= 0:\n";
combinedCalima += " ".repeat(64) + "return " +
  "-(".repeat(48) + "x" + ")".repeat(48) + "\n";
for (let depth = 14; depth >= 0; depth--)
  combinedCalima += " ".repeat(4 + 4 * depth) + "else:\n" +
    " ".repeat(8 + 4 * depth) + "return 0\n";
const combinedGo = P.project(P.parse(combinedCalima, "Calima"), "Go");
const combinedRetained = compileProfile(combinedGo, "Go");
const combinedSource = path.join(work, "combined.go");
fs.writeFileSync(combinedSource, combinedGo);
const combinedLower = path.join(work, "combined.hlir");
const combinedLowered = invoke(combinedSource, combinedLower, "lower");
assert.equal(combinedLowered.status, 0, combinedLowered.stderr.toString());
assert.equal(fs.readFileSync(combinedLower, "utf8"), combinedRetained.tessera);
const combinedProduct = path.join(work, "combined" +
  (process.platform === "win32" ? ".exe" : ""));
const combinedBuilt = invoke(combinedSource, combinedProduct);
assert.equal(combinedBuilt.status, 0, combinedBuilt.stderr.toString());
const combinedInput = Buffer.alloc(8);
combinedInput.writeBigInt64LE(42n);
const combinedRan = spawnSync(combinedProduct, [], {input: combinedInput});
assert.equal(combinedRan.status, 0);
assert.equal(combinedRan.stdout.readBigInt64LE(0), 42n);
const combinedWeb = path.join(work, "combined.wasm");
const combinedWebBuilt = invoke(combinedSource, combinedWeb, "wasm");
assert.equal(combinedWebBuilt.status, 0, combinedWebBuilt.stderr.toString());
assert.deepEqual(fs.readFileSync(combinedWeb), Buffer.from(W.compile(combinedRetained.tessera).bytes));
const combinedCross = path.join(work, "combined." + cross);
const combinedCrossBuilt = invoke(combinedSource, combinedCross, cross);
assert.equal(combinedCrossBuilt.status, 0, combinedCrossBuilt.stderr.toString());
const combinedCrossEngine = compilerEngine(root, cross, "hosted");
try { assert.deepEqual(fs.readFileSync(combinedCross),
  Buffer.from(combinedCrossEngine.run(Buffer.from(combinedRetained.tessera)).output)); }
finally { combinedCrossEngine.dispose(); }
checks += 9;
const combinedExcess = path.join(work, "combined-excess.go");
fs.writeFileSync(combinedExcess, combinedGo.replace("return mosaic_neg(",
  "return mosaic_neg(mosaic_neg(").replace(/(\n *return mosaic_neg\([^\n]+)(\n)/,
  "$1)$2"));
const combinedExplain = invokeCli("explain", [], combinedExcess);
assert.equal(combinedExplain.status, 1);
const combinedFault = JSON.parse(combinedExplain.stderr.toString());
assert.equal(combinedFault.code, 13);
assert.equal(combinedFault.line, 19);
assert.equal(combinedFault.column, 611);
checks += 4;
const compoundCalima = P.SAMPLES[0].src.replace("require n >= 0",
  "require n + 1 >= 1 and n * 2 <= 20");
const compoundSource = path.join(work, "compound-condition.go");
fs.writeFileSync(compoundSource, P.project(P.parse(compoundCalima, "Calima"), "Go"));
const compoundChecked = invokeCli("check", [], compoundSource);
assert.equal(compoundChecked.status, 0, compoundChecked.stderr.toString());
const compoundOutput = path.join(work, "compound-condition" +
  (process.platform === "win32" ? ".exe" : ""));
const compoundBuilt = invokeCli("build", process.platform === "win32" ?
  ["-Output", compoundOutput] : ["-o", compoundOutput], compoundSource);
assert.equal(compoundBuilt.status, 0, compoundBuilt.stderr.toString());
const compoundInput = Buffer.alloc(8);
compoundInput.writeBigInt64LE(5n);
const compoundRan = spawnSync(compoundOutput, [], {input: compoundInput});
assert.equal(compoundRan.status, 0);
assert.equal(compoundRan.stdout.readBigInt64LE(0), 15n);
checks += 4;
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
for (const index of [0, 2]) {
  const text = P.project(P.parse(P.SAMPLES[index].src, "Calima"), "Go");
  const file = path.join(work, `sample-${index}.go`);
  fs.writeFileSync(file, text);
  const entries = inspectRows(file, host);
  for (const anchor of compileProfile(text, "Go").lineMap) {
    assert.ok(entries.some(row => row.generatedLine === anchor.generatedLine &&
      row.sourceLine === anchor.sourceLine && row.sourceColumn === anchor.sourceColumn));
    checks++;
  }
}
const nestedGo = P.project(P.parse(P.SAMPLES[7].src, "Calima"), "Go");
const nestedSource = path.join(work, "nested.go");
fs.writeFileSync(nestedSource, nestedGo);
const nestedChecked = invokeCli("check", [], nestedSource);
assert.equal(nestedChecked.status, 0, nestedChecked.stderr.toString());
const nestedOutput = path.join(work, "nested" +
  (process.platform === "win32" ? ".exe" : ""));
const nestedBuilt = invokeCli("build", process.platform === "win32" ?
  ["-Output", nestedOutput] : ["-o", nestedOutput], nestedSource);
assert.equal(nestedBuilt.status, 0, nestedBuilt.stderr.toString());
const nestedInput = Buffer.alloc(8);
nestedInput.writeBigInt64LE(3n);
const nestedRun = spawnSync(nestedOutput, [], {input: nestedInput});
assert.equal(nestedRun.status, 0);
assert.equal(nestedRun.stdout.readBigInt64LE(0), 9n);
checks += 4;
const nestedEntries = inspectRows(nestedSource, host);
for (const anchor of compileProfile(nestedGo, "Go").lineMap) {
  assert.ok(nestedEntries.some(row => row.generatedLine === anchor.generatedLine &&
    row.sourceLine === anchor.sourceLine && row.sourceColumn === anchor.sourceColumn));
  checks++;
}
const explain = invokeCli("explain");
assert.equal(explain.status, 0, explain.stderr.toString());
assert.match(explain.stdout.toString(), /Native Go accepted/);
const unknown = path.join(work, "invalid-unknown.go");
fs.writeFileSync(unknown, go.replace("mosaic_mul(x, 2)", "missing"));
const unknownExplain = invokeCli("explain", [], unknown);
assert.equal(unknownExplain.status, 1);
assert.deepEqual(JSON.parse(unknownExplain.stderr.toString()), {
  schema: "mosaic.profile-native-diagnostic.v1", language: "Go", code: 6,
  line: 4, column: 12, stage: "Calima"
});
const wrongRequirement = path.join(work, "invalid-requirement.go");
fs.writeFileSync(wrongRequirement,
  P.project(P.parse(P.SAMPLES[0].src, "Calima"), "Go")
    .replace("(n >= 0)", "(missing >= 0)"));
const requirementExplain = invokeCli("explain", [], wrongRequirement);
assert.equal(requirementExplain.status, 1);
assert.deepEqual(JSON.parse(requirementExplain.stderr.toString()), {
  schema: "mosaic.profile-native-diagnostic.v1", language: "Go", code: 6,
  line: 3, column: 21, stage: "Calima"
});
const stageRefusal = invokeCli("explain", [], wrong);
assert.equal(stageRefusal.status, 1);
assert.deepEqual(JSON.parse(stageRefusal.stderr.toString()), {
  schema: "mosaic.profile-native-diagnostic.v1", language: "Go", code: 13,
  line: 1, column: 1, stage: "Go"
});
checks += 13;
const capacityCases = [
  ["parameters", `function sum_many(${Array.from({length: 12},
    (_, i) => `p${i}: i32`).join(", ")}) -> i32:\n    effects none\n` +
    "    return p0 + p11", [21n, ...Array(10).fill(0n), 21n], 42n],
  ["locals", "function local_chain(x: i32) -> i32:\n    effects none\n" +
    Array.from({length: 32}, (_, i) =>
      `    var v${i}: i32 = ${i ? `v${i - 1}` : "x"} + 1\n`).join("") +
    "    return v31", [10n], 42n],
  ["assignments", "function many_sets(x: i32) -> i32:\n    effects none\n" +
    "    var y: i32 = x\n" + "    y = y\n".repeat(300) + "    return y", [1n], 1n],
  ["loops", "function forty_runs(x: i32) -> i32:\n    effects none\n" +
    "    var y: i32 = x\n" +
    "    y = -1\n    while y < 0 limit 1:\n        y = 0\n".repeat(40) +
    "    return y", [1n], 0n],
];
for (const [name, calima, args, expected] of capacityCases) {
  const text = P.project(P.parse(calima, "Calima"), "Go");
  const retainedCapacity = compileProfile(text, "Go");
  const file = path.join(work, `capacity-${name}.go`);
  fs.writeFileSync(file, text);
  const calimaFile = path.join(work, `capacity-${name}.calima`);
  const loweredCapacity = invoke(file, calimaFile, "calima");
  assert.equal(loweredCapacity.status, 0, loweredCapacity.stderr.toString());
  assert.equal(fs.readFileSync(calimaFile, "utf8"), retainedCapacity.calima);
  const output = path.join(work, `capacity-${name}` +
    (process.platform === "win32" ? ".exe" : ""));
  const builtCapacity = invokeCli("build", process.platform === "win32" ?
    ["-Output", output] : ["-o", output], file);
  assert.equal(builtCapacity.status, 0, builtCapacity.stderr.toString());
  const words = Buffer.alloc(args.length * 8);
  args.forEach((value, i) => words.writeBigInt64LE(value, i * 8));
  const executed = spawnSync(output, [], {input: words});
  assert.equal(executed.status, 0);
  assert.equal(executed.stdout.readBigInt64LE(0), expected);
  checks += 5;
  const entries = inspectRows(file, host);
  for (const anchor of retainedCapacity.lineMap) {
    assert.ok(entries.some(row => row.generatedLine === anchor.generatedLine &&
      row.sourceLine === anchor.sourceLine && row.sourceColumn === anchor.sourceColumn));
    checks++;
  }
}
console.log(`RESULT PASS ${checks} Node-free Go pipeline checks on ${process.platform}`);
