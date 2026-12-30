// Host scripts compose the Native Haskell profile stage with Native Calima, without Node.
import {expandedHaskell, unknownHaskell} from "./fixtures/haskell-branches.mjs";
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
if (!host) throw new Error("Native Haskell pipeline needs Windows or Linux");
const work = path.join(root, "build/native-haskell-pipeline", process.platform);
fs.mkdirSync(work, {recursive: true});
const invoke = (source, output, mode = "native") => {
  const command = process.platform === "win32" ? "powershell.exe" : "bash";
  const args = process.platform === "win32" ?
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(root, "native/build-haskell.ps1"),
      "-Source", source, "-Output", output, "-Mode", mode] :
    [path.join(root, "native/build-haskell.sh"), source, output,
      ...(mode === "native" ? [] : ["--" + mode])];
  const result = spawnSync(command, args, {cwd: root, windowsHide: true, maxBuffer: 1 << 20});
  if (result.error) throw result.error;
  return result;
};
const original = P.parse(P.SAMPLES[4].src, "Calima");
const haskellSource = P.project(original, "Haskell");
const source = path.join(work, "scale.hs");
fs.writeFileSync(source, haskellSource);
const retained = compileProfile(haskellSource, "Haskell");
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
const deepProfile = P.parse(P.SAMPLES[4].src, "Calima");
let deepExpression = {k: "var", n: "x"};
for (let depth = 0; depth < 48; depth++)
  deepExpression = {k: "neg", args: [deepExpression]};
deepProfile.body = [{k: "return", e: deepExpression}];
const deepSource = P.project(deepProfile, "Haskell");
const deepFile = path.join(work, "deep.hs");
fs.writeFileSync(deepFile, deepSource);
const deepExpected = compileProfile(deepSource, "Haskell").tessera;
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
const wrong = path.join(work, "invalid-import.hs");
fs.writeFileSync(wrong, "import os\n" + haskellSource);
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
const lowerBool = path.join(work, "lowercase.hs");
fs.writeFileSync(lowerBool, haskellSource.replace("-- @mosaic effects none",
  "-- @mosaic require (not false)\n-- @mosaic effects none"));
const lowerExplain = invokeCli("explain", [], lowerBool);
assert.equal(lowerExplain.status, 1);
assert.deepEqual(JSON.parse(lowerExplain.stderr), {schema: "mosaic.profile-native-diagnostic.v1",
  language: "Haskell", stage: "Haskell", code: 13, line: 4, column: 25});
checks += 2;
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
for (const target of [host, cross, "wasm"]) {
  const extra = process.platform === "win32" ? ["-Target", target] : ["--target", target];
  const result = invokeCli("inspect", extra);
  assert.equal(result.status, 0, result.stderr.toString());
  const lines = result.stdout.toString().trimEnd().split(/\r?\n/);
  assert.equal(lines.shift(), "kind\tgeneratedLine\tsourceLine\tsourceColumn\tfrom\tto");
  const entries = lines.map(line => {
    const [kind, generatedLine, sourceLine, sourceColumn, from, to] = line.split("\t");
    return {kind, generatedLine: +generatedLine, sourceLine: +sourceLine,
      sourceColumn: +sourceColumn, from: +from, to: +to};
  });
  assert.ok(entries.length > 0);
  for (const anchor of retained.lineMap) {
    assert.ok(entries.some(row => row.generatedLine === anchor.generatedLine &&
      row.sourceLine === anchor.sourceLine && row.sourceColumn === anchor.sourceColumn),
    `missing ${target} Haskell source anchor ${JSON.stringify(anchor)}`);
    checks++;
  }
  assert.ok(entries.some(row => row.sourceLine === 0 && row.sourceColumn === 0));
  assert.ok(entries.every(row => Number.isInteger(row.from) && Number.isInteger(row.to) && row.from < row.to));
  checks += 4;
}
const branchSource = P.project(P.parse(P.SAMPLES[8].src, "Calima"), "Haskell");
const branchFile = path.join(work, "safe-ratio.hs");
fs.writeFileSync(branchFile, branchSource);
const branchMap = compileProfile(branchSource, "Haskell").lineMap;
const branchInspect = invokeCli("inspect", [], branchFile);
assert.equal(branchInspect.status, 0, branchInspect.stderr.toString());
const branchRows = branchInspect.stdout.toString().trimEnd().split(/\r?\n/).slice(1)
  .map(line => line.split("\t").map((field, index) => index > 0 && index < 4 ? +field : field));
for (const anchor of branchMap) {
  assert.ok(branchRows.some(row => row[1] === anchor.generatedLine &&
    row[2] === anchor.sourceLine && row[3] === anchor.sourceColumn),
  `missing Haskell branch source anchor ${JSON.stringify(anchor)}`);
  checks++;
}
const expandedFile = path.join(work, "expanded.hs");
fs.writeFileSync(expandedFile, expandedHaskell);
const expandedInspect = invokeCli("inspect", [], expandedFile);
assert.equal(expandedInspect.status, 0, expandedInspect.stderr.toString());
const last = compileProfile(expandedHaskell, "Haskell").lineMap.at(-1);
assert.ok(expandedInspect.stdout.toString().split(/\r?\n/).some(row =>
  row.split("\t").slice(1, 4).join(" ") === [last.generatedLine, last.sourceLine, last.sourceColumn].join(" ")));
fs.writeFileSync(expandedFile, unknownHaskell);
const expandedExplain = invokeCli("explain", [], expandedFile);
assert.equal(expandedExplain.status, 1);
assert.deepEqual(JSON.parse(expandedExplain.stderr.toString()), {
  schema: "mosaic.profile-native-diagnostic.v1", language: "Haskell", code: 6,
  line: 6, column: unknownHaskell.split("\n")[5].indexOf("missing") + 1, stage: "Calima"
});
checks += 4;
const branchUnknown = path.join(work, "invalid-branch-unknown.hs");
const branchUnknownSource = branchSource.replace("(mosaic_div (10) y)", "missing");
assert.notEqual(branchUnknownSource, branchSource);
fs.writeFileSync(branchUnknown, branchUnknownSource);
const branchUnknownExplain = invokeCli("explain", [], branchUnknown);
assert.equal(branchUnknownExplain.status, 1);
assert.deepEqual(JSON.parse(branchUnknownExplain.stderr.toString()), {
  schema: "mosaic.profile-native-diagnostic.v1", language: "Haskell", code: 6,
  line: 7, column: branchUnknownSource.split("\n")[6].indexOf("missing") + 1,
  stage: "Calima"
});
checks += 3;
const branchAmbiguous = path.join(work, "invalid-branch-ambiguous.hs");
const branchAmbiguousSource = branchSource.replace("(mosaic_div (10) y)",
  "(mosaic_add missing missing)");
assert.notEqual(branchAmbiguousSource, branchSource);
fs.writeFileSync(branchAmbiguous, branchAmbiguousSource);
const branchAmbiguousExplain = invokeCli("explain", [], branchAmbiguous);
assert.equal(branchAmbiguousExplain.status, 1);
assert.deepEqual(JSON.parse(branchAmbiguousExplain.stderr.toString()), {
  schema: "mosaic.profile-native-diagnostic.v1", language: "Haskell", code: 6,
  line: 7, column: branchAmbiguousSource.split("\n")[6].indexOf("missing") + 1,
  stage: "Calima"
});
checks += 3;
const branchTwoNames = path.join(work, "invalid-branch-two-names.hs");
const branchTwoNamesSource = branchSource.replace("then (0) else (mosaic_div (10) y)",
  "then missing else missing");
assert.notEqual(branchTwoNamesSource, branchSource);
fs.writeFileSync(branchTwoNames, branchTwoNamesSource);
const branchTwoNamesExplain = invokeCli("explain", [], branchTwoNames);
assert.equal(branchTwoNamesExplain.status, 1);
assert.deepEqual(JSON.parse(branchTwoNamesExplain.stderr.toString()), {
  schema: "mosaic.profile-native-diagnostic.v1", language: "Haskell", code: 6,
  line: 7, column: branchTwoNamesSource.split("\n")[6].indexOf("missing") + 1,
  stage: "Calima"
});
const branchTwoNamesCalima = path.join(work, "invalid-branch-two-names.calima");
const branchTwoNamesBuild = invoke(branchTwoNames, branchTwoNamesCalima, "calima");
assert.equal(branchTwoNamesBuild.status, 0, branchTwoNamesBuild.stderr.toString());
const occurrences = [];
fs.readFileSync(branchTwoNamesCalima, "utf8").trimEnd().split(/\r?\n/)
  .forEach((row, index) => {
    let at = -1;
    while ((at = row.indexOf("missing", at + 1)) >= 0)
      occurrences.push({line: index + 1, column: at + 1});
  });
assert.equal(occurrences.length, 2);
assert.notEqual(occurrences[0].line, occurrences[1].line);
const secondDiagnostic = path.join(work, "second-branch-name.json");
fs.writeFileSync(secondDiagnostic, JSON.stringify({
  schema: "mosaic.calima-native-diagnostic.v1", code: 6,
  ...occurrences[1]
}) + "\n");
const mapper = process.platform === "win32" ? "powershell.exe" : "bash";
const mapperArgs = process.platform === "win32" ?
  ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
    path.join(root, "native/haskell-diagnostic.ps1"), "-Source", branchTwoNames,
    "-Calima", branchTwoNamesCalima, "-Diagnostic", secondDiagnostic] :
  [path.join(root, "native/haskell-diagnostic.sh"), branchTwoNames,
    branchTwoNamesCalima, secondDiagnostic];
const secondMapped = spawnSync(mapper, mapperArgs, {cwd: root, windowsHide: true, maxBuffer: 1 << 20});
assert.equal(secondMapped.status, 1);
assert.deepEqual(JSON.parse(secondMapped.stderr.toString()), {
  schema: "mosaic.profile-native-diagnostic.v1", language: "Haskell", code: 6,
  line: 7, column: branchTwoNamesSource.split("\n")[6].lastIndexOf("missing") + 1,
  stage: "Calima"
});
checks += 9;
for (const [label, literal, typeName] of [
  ["positive", "2147483648", "Int32"],
  ["negative", "-2147483649", "Int32"],
  ["word64", "18446744073709551616", "Word64"]
]) {
  const base = typeName === "Word64" ? haskellSource.replaceAll("Int32", "Word64") : haskellSource;
  const valueSource = base.replace("(mosaic_mul x (2))",
    `(mosaic_mul x (${literal}))`);
  assert.notEqual(valueSource, base);
  const valueFile = path.join(work, `invalid-${label}-integer.hs`);
  fs.writeFileSync(valueFile, valueSource);
  const valueExplain = invokeCli("explain", [], valueFile);
  assert.equal(valueExplain.status, 1);
  assert.deepEqual(JSON.parse(valueExplain.stderr.toString()), {
    schema: "mosaic.profile-native-diagnostic.v1", language: "Haskell", code: 5,
    line: 6, column: valueSource.split("\n")[5].indexOf(literal) + 1,
    stage: "Calima"
  });
  checks += 3;
}
const explain = invokeCli("explain");
assert.equal(explain.status, 0, explain.stderr.toString());
assert.match(explain.stdout.toString(), /Native Haskell accepted/);
const unknown = path.join(work, "invalid-unknown.hs");
fs.writeFileSync(unknown,
  haskellSource.replace("(mosaic_mul x (2))", "missing"));
const unknownExplain = invokeCli("explain", [], unknown);
assert.equal(unknownExplain.status, 1);
assert.deepEqual(JSON.parse(unknownExplain.stderr.toString()), {
  schema: "mosaic.profile-native-diagnostic.v1", language: "Haskell", code: 6,
  line: 6, column: 5, stage: "Calima"
});
const ambiguousName = path.join(work, "invalid-ambiguous-name.hs");
const ambiguousSource = haskellSource.replace("(mosaic_mul x (2))",
  "(mosaic_add missing missing)");
fs.writeFileSync(ambiguousName, ambiguousSource);
const ambiguousExplain = invokeCli("explain", [], ambiguousName);
assert.equal(ambiguousExplain.status, 1);
assert.deepEqual(JSON.parse(ambiguousExplain.stderr.toString()), {
  schema: "mosaic.profile-native-diagnostic.v1", language: "Haskell", code: 6,
  line: 6, column: ambiguousSource.split("\n")[5].indexOf("missing") + 1,
  stage: "Calima"
});
const wrongRequirement = path.join(work, "invalid-requirement.hs");
fs.writeFileSync(wrongRequirement,
  P.project(P.parse(P.SAMPLES[1].src, "Calima"), "Haskell")
    .replace("(n <", "(missing <"));
const requirementExplain = invokeCli("explain", [], wrongRequirement);
assert.equal(requirementExplain.status, 1);
assert.deepEqual(JSON.parse(requirementExplain.stderr.toString()), {
  schema: "mosaic.profile-native-diagnostic.v1", language: "Haskell", code: 6,
  line: 4, column: 21, stage: "Calima"
});
const stageRefusal = invokeCli("explain", [], wrong);
assert.equal(stageRefusal.status, 1);
assert.deepEqual(JSON.parse(stageRefusal.stderr.toString()), {
  schema: "mosaic.profile-native-diagnostic.v1", language: "Haskell", code: 13,
  line: 1, column: 1, stage: "Haskell"
});
for (const [name, changed, line, column] of [
  ["marker", haskellSource.replace("-- @mosaic checked-integer.v0.1\n", ""), 1, 1],
  ["type", haskellSource.replace("Int32", "Int16"), 3, 10]
]) {
  const file = path.join(work, `invalid-${name}.hs`);
  fs.writeFileSync(file, changed);
  const refusal = invokeCli("explain", [], file);
  assert.equal(refusal.status, 1);
  assert.deepEqual(JSON.parse(refusal.stderr.toString()), {
    schema: "mosaic.profile-native-diagnostic.v1", language: "Haskell",
    code: 13, line, column, stage: "Haskell"
  });
}
checks += 21;
console.log(`RESULT PASS ${checks} Node-free Haskell pipeline checks on ${process.platform}`);
