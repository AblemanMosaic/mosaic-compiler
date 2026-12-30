// Host scripts compose the Native Python profile stage with Native Calima, without Node.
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
if (!host) throw new Error("Native Python pipeline needs Windows or Linux");
const work = path.join(root, "build/native-python-pipeline", process.platform);
fs.mkdirSync(work, {recursive: true});
const invoke = (source, output, mode = "native") => {
  const command = process.platform === "win32" ? "powershell.exe" : "bash";
  const args = process.platform === "win32" ?
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(root, "native/build-python.ps1"),
      "-Source", source, "-Output", output, "-Mode", mode] :
    [path.join(root, "native/build-python.sh"), source, output,
      ...(mode === "native" ? [] : ["--" + mode])];
  const result = spawnSync(command, args, {cwd: root, windowsHide: true, maxBuffer: 1 << 20});
  if (result.error) throw result.error;
  return result;
};
const original = P.parse(P.SAMPLES[4].src, "Calima");
const pythonSource = P.project(original, "Python");
const source = path.join(work, "scale.py");
fs.writeFileSync(source, pythonSource);
const retained = compileProfile(pythonSource, "Python");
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
const wrong = path.join(work, "invalid-import.py");
fs.writeFileSync(wrong, "import os\n" + pythonSource);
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
for (const index of [2, 8]) {
  const text = P.project(P.parse(P.SAMPLES[index].src, "Calima"), "Python");
  const file = path.join(work, `sample-${index}.py`);
  fs.writeFileSync(file, text);
  const entries = inspectRows(file, host);
  for (const anchor of compileProfile(text, "Python").lineMap) {
    assert.ok(entries.some(row => row.generatedLine === anchor.generatedLine &&
      row.sourceLine === anchor.sourceLine && row.sourceColumn === anchor.sourceColumn));
    checks++;
  }
}
const longCalima = [
  "function many_branches(n: i32) -> i32:",
  ...Array(16).fill("    require n >= -1000"),
  "    effects none",
  ...Array.from({length: 32}, (_, i) => `    var v${i}: i32 = n`),
  ...Array(62).fill("    v0 = n"),
  ...Array.from({length: 10}, () => ["    if n < 0:", "        return 0"]).flat(),
  "    return v0",
].join("\n");
const longPython = P.project(P.parse(longCalima, "Calima"), "Python");
const longSource = path.join(work, "long.py");
fs.writeFileSync(longSource, longPython);
assert.ok(longPython.split("\n").length > 128);
checks++;
const longEntries = inspectRows(longSource, host);
for (const anchor of compileProfile(longPython, "Python").lineMap) {
  assert.ok(longEntries.some(row => row.generatedLine === anchor.generatedLine &&
    row.sourceLine === anchor.sourceLine && row.sourceColumn === anchor.sourceColumn));
  checks++;
}
const booleanCalima = [
  "function boolean_flow(n: i32) -> i32:",
  "    require true and not false",
  "    effects none",
  "    var value: i32 = n",
  "    while false limit 1:",
  "        value = 0",
  "    if true and n >= 0:",
  "        return value",
  "    else:",
  "        return 0",
].join("\n");
const booleanPython = P.project(P.parse(booleanCalima, "Calima"), "Python");
const booleanSource = path.join(work, "boolean.py");
fs.writeFileSync(booleanSource, booleanPython);
const booleanCheck = invokeCli("check", [], booleanSource);
assert.equal(booleanCheck.status, 0, booleanCheck.stderr.toString());
checks++;
const booleanEntries = inspectRows(booleanSource, host);
for (const anchor of compileProfile(booleanPython, "Python").lineMap) {
  assert.ok(booleanEntries.some(row => row.generatedLine === anchor.generatedLine &&
    row.sourceLine === anchor.sourceLine && row.sourceColumn === anchor.sourceColumn));
  checks++;
}
const explain = invokeCli("explain");
assert.equal(explain.status, 0, explain.stderr.toString());
assert.match(explain.stdout.toString(), /Native Python accepted/);
const invalidExplain = invokeCli("explain", [], wrong);
assert.equal(invalidExplain.status, 1);
assert.deepEqual(JSON.parse(invalidExplain.stderr.toString()), {
  schema: "mosaic.profile-native-diagnostic.v1", language: "Python", code: 13,
  line: 1, column: 1, stage: "Python"
});
const malformedHeader = path.join(work, "invalid-header-space.py");
fs.writeFileSync(malformedHeader, pythonSource.replace(") ->", ")->"));
const headerExplain = invokeCli("explain", [], malformedHeader);
assert.equal(headerExplain.status, 1);
assert.deepEqual(JSON.parse(headerExplain.stderr.toString()), {
  schema: "mosaic.profile-native-diagnostic.v1", language: "Python", code: 13,
  line: 1, column: 17, stage: "Python"
});
const foreignType = path.join(work, "foreign-type.py");
fs.writeFileSync(foreignType, pythonSource.replace("x: I32)", "x: I32, y:f64)"));
const typeExplain = invokeCli("explain", [], foreignType);
assert.equal(typeExplain.status, 1);
assert.deepEqual(JSON.parse(typeExplain.stderr), {
  schema: "mosaic.profile-native-diagnostic.v1", language: "Python", code: 13,
  line: 1, column: 20, stage: "Python"
});
assert.notEqual(invokeCli("check", [], foreignType).status, 0);
checks += 3;
const later = path.join(work, "invalid-line.py");
fs.writeFileSync(later, pythonSource.replace("    return", "    import os\n    return"));
const laterExplain = invokeCli("explain", [], later);
assert.equal(laterExplain.status, 1);
assert.deepEqual(JSON.parse(laterExplain.stderr.toString()), {
  schema: "mosaic.profile-native-diagnostic.v1", language: "Python", code: 13,
  line: 3, column: 5, stage: "Python"
});
const downstream = path.join(work, "invalid-downstream.py");
fs.writeFileSync(downstream, pythonSource.replace("return (x * 2)", "return missing"));
const downstreamExplain = invokeCli("explain", [], downstream);
assert.equal(downstreamExplain.status, 1);
assert.deepEqual(JSON.parse(downstreamExplain.stderr.toString()), {
  schema: "mosaic.profile-native-diagnostic.v1", language: "Python", code: 6,
  line: 3, column: 12, stage: "Calima"
});
const loopPython = P.project(P.parse(P.SAMPLES[0].src, "Calima"), "Python");
assert.ok(loopPython.includes("# @mosaic limit 1000"));
const transformedUnknown = path.join(work, "invalid-transformed-while.py");
fs.writeFileSync(transformedUnknown, loopPython.replace("while (i < n):",
  "while (missing < n):"));
const transformedUnknownExplain = invokeCli("explain", [], transformedUnknown);
assert.equal(transformedUnknownExplain.status, 1);
assert.deepEqual(JSON.parse(transformedUnknownExplain.stderr.toString()), {
  schema: "mosaic.profile-native-diagnostic.v1", language: "Python", code: 6,
  line: 7, column: 12, stage: "Calima"
});
for (const limit of ["0", "10001"]) {
  const invalidLimit = path.join(work, `invalid-limit-${limit}.py`);
  fs.writeFileSync(invalidLimit, loopPython.replace("# @mosaic limit 1000",
    `# @mosaic limit ${limit}`));
  const limitExplain = invokeCli("explain", [], invalidLimit);
  assert.equal(limitExplain.status, 1);
  assert.deepEqual(JSON.parse(limitExplain.stderr.toString()), {
    schema: "mosaic.profile-native-diagnostic.v1", language: "Python", code: 7,
    line: 7, column: 36, stage: "Calima"
  });
}
const badDigits = path.join(work, "invalid-limit-digits.py");
fs.writeFileSync(badDigits, loopPython.replace("# @mosaic limit 1000", "# @mosaic limit 12x"));
const digitExplain = invokeCli("explain", [], badDigits);
assert.equal(digitExplain.status, 1);
assert.deepEqual(JSON.parse(digitExplain.stderr), {
  schema: "mosaic.profile-native-diagnostic.v1", language: "Python", code: 13,
  line: 7, column: 38, stage: "Python"
});
checks += 2;
const mismatched = path.join(work, "invalid-widths.py");
fs.writeFileSync(mismatched, pythonSource.replace("-> I32:", "-> U64:"));
const mismatchedExplain = invokeCli("explain", [], mismatched);
assert.equal(mismatchedExplain.status, 1);
assert.deepEqual(JSON.parse(mismatchedExplain.stderr.toString()), {
  schema: "mosaic.profile-native-diagnostic.v1", language: "Python", code: 5,
  line: 1, column: 11, stage: "Calima"
});
const secondWidth = path.join(work, "invalid-second-width.py");
fs.writeFileSync(secondWidth, pythonSource.replace("x: I32)", "x: I32, y: U64)"));
const secondWidthExplain = invokeCli("explain", [], secondWidth);
assert.equal(secondWidthExplain.status, 1);
assert.deepEqual(JSON.parse(secondWidthExplain.stderr.toString()), {
  schema: "mosaic.profile-native-diagnostic.v1", language: "Python", code: 5,
  line: 1, column: 19, stage: "Calima"
});
const localWidth = path.join(work, "invalid-local-width.py");
fs.writeFileSync(localWidth, pythonSource.replace("    return",
  "    value: U64 = 1\n    return"));
const localWidthExplain = invokeCli("explain", [], localWidth);
assert.equal(localWidthExplain.status, 1);
assert.deepEqual(JSON.parse(localWidthExplain.stderr.toString()), {
  schema: "mosaic.profile-native-diagnostic.v1", language: "Python", code: 5,
  line: 3, column: 5, stage: "Calima"
});
const rewrittenPrefix = path.join(work, "invalid-rewritten-prefix.py");
fs.writeFileSync(rewrittenPrefix, pythonSource.replace("(x * 2)", "(True + missing)"));
const rewrittenPrefixExplain = invokeCli("explain", [], rewrittenPrefix);
assert.equal(rewrittenPrefixExplain.status, 1);
assert.deepEqual(JSON.parse(rewrittenPrefixExplain.stderr.toString()), {
  schema: "mosaic.profile-native-diagnostic.v1", language: "Python", code: 6,
  line: 3, column: "    return (True + missing)".indexOf("missing") + 1, stage: "Calima"
});
const ungrouped = path.join(work, "invalid-expression.py");
fs.writeFileSync(ungrouped, pythonSource.replace("(x * 2)", "x + x"));
const ungroupedExplain = invokeCli("explain", [], ungrouped);
assert.equal(ungroupedExplain.status, 1);
assert.deepEqual(JSON.parse(ungroupedExplain.stderr.toString()), {
  schema: "mosaic.profile-native-diagnostic.v1", language: "Python", code: 13,
  line: 3, column: 14, stage: "Python"
});
checks += 2;
const integerDivision = path.join(work, "invalid-integer-division.py");
fs.writeFileSync(integerDivision, pythonSource.replace("(x * 2)", "(x / 2)"));
const integerDivisionExplain = invokeCli("explain", [], integerDivision);
assert.equal(integerDivisionExplain.status, 1);
assert.deepEqual(JSON.parse(integerDivisionExplain.stderr.toString()), {
  schema: "mosaic.profile-native-diagnostic.v1", language: "Python", code: 5,
  line: 3, column: 15, stage: "Calima"
});
checks += 30;
console.log(`RESULT PASS ${checks} Node-free Python pipeline checks on ${process.platform}`);
