// Node is only the test carrier; the invoked CLI scripts use native executables and host tools.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import * as Calima from "../calima/calima.mjs";
import {compileForth} from "../polyglot/forth/compile.mjs";
import {compileCobol} from "../polyglot/cobol/compile.mjs";
import {compileScheme} from "../polyglot/scheme/compile.mjs";
import {compileBasic} from "../polyglot/basic/compile.mjs";
import {compilerEngine, nativeHostTarget} from "../tools/compiler-engine.mjs";
import {readNativeMap2, describe} from "../tools/sourcemap.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const host = nativeHostTarget();
if (!host) throw new Error("Native CLI test requires Windows or Linux");
const work = path.join(root, "build/native-cli-test", process.platform);
fs.mkdirSync(work, {recursive: true});
const invoke = (mode, source, options = []) => {
  const script = path.join(root, process.platform === "win32" ? "native/mosaic.ps1" : "native/mosaic.sh");
  const command = process.platform === "win32" ? "powershell.exe" : "bash";
  const args = process.platform === "win32" ?
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, mode, source, ...options] :
    [script, mode, source, ...options];
  const done = spawnSync(command, args, {cwd: root, windowsHide: true, maxBuffer: 1 << 22});
  if (done.error) throw done.error;
  return done;
};
const outputOption = file => process.platform === "win32" ? ["-Output", file] : ["-o", file];
const targetOption = target => process.platform === "win32" ? ["-Target", target] : ["--target", target];
const spanOption = process.platform === "win32" ? ["-Spans"] : ["--spans"];
const inputOption = file => process.platform === "win32" ? ["-InputFile", file] : ["--input", file];
const expected = (source, target) => {
  const engine = compilerEngine(root, target, "hosted");
  try {
    const input = Buffer.from(target === "wasm" ? "(target wasm)\n" + source : source);
    const built = engine.run(input);
    assert.equal(built.halt, 0);
    return Buffer.from(built.output);
  } finally { engine.dispose(); }
};
let checks = 0;
const refusalTable = JSON.parse(fs.readFileSync(path.join(root, "tools/refusals.json"), "utf8"));
const nativeCategories = fs.readFileSync(path.join(root, "native/refusal-categories.tsv"), "utf8")
  .trimEnd().split(/\r?\n/);
assert.deepEqual(nativeCategories, Object.entries(refusalTable.categories)
  .map(([code, entry]) => [code, entry.title, entry.message].join("\t")));
checks++;
const tesseraFile = path.join(root, "examples/06_loops.hlir");
const tessera = fs.readFileSync(tesseraFile, "ascii");
if (process.platform === "win32") {
  // Set-Location changes PowerShell's working directory independently of the process.
  const dir = fs.mkdtempSync(path.join(work, "relative output "));
  const result = spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command",
    "Set-Location -LiteralPath $env:TEST_DIR; & $env:TEST_SCRIPT build $env:TEST_SOURCE -Target wasm -Output 'out file.wasm'"],
    {cwd: work, windowsHide: true, env: {...process.env, TEST_DIR: dir,
      TEST_SCRIPT: path.join(root, "native/mosaic.ps1"), TEST_SOURCE: tesseraFile}});
  assert.equal(result.status, 0, result.stderr.toString());
  assert.deepEqual(fs.readFileSync(path.join(dir, "out file.wasm")), expected(tessera, "wasm"));
  fs.rmSync(dir, {recursive: true});
  checks += 2;
}
const hostOutput = path.join(work, process.platform === "win32" ? "loops.exe" : "loops.elf");
const made = invoke("build", tesseraFile, [...outputOption(hostOutput)]);
assert.equal(made.status, 0, made.stderr.toString());
assert.deepEqual(fs.readFileSync(hostOutput), expected(tessera, host));
checks += 2;
for (const target of ["wasm", host === "win64" ? "linux" : "win64"]) {
  const out = path.join(work, target === "wasm" ? "loops.wasm" : host === "win64" ? "loops.elf" : "loops.exe");
  const result = invoke("build", tesseraFile, [...outputOption(out), ...targetOption(target)]);
  assert.equal(result.status, 0, result.stderr.toString());
  assert.deepEqual(fs.readFileSync(out), expected(tessera, target));
  assert.equal(invoke("check", tesseraFile, targetOption(target)).status, 0);
  checks += 3;
}
const inputFile = path.join(work, "input.bin");
fs.writeFileSync(inputFile, Buffer.from([1, 2, 0]));
const run = invoke("run", tesseraFile, inputOption(inputFile));
assert.equal(run.status, 0, run.stderr.toString());
assert.deepEqual(run.stdout, Buffer.from([0, 1, 1]));
checks += 2;
for (const target of [host, host === "win64" ? "linux" : "win64", "wasm"]) {
  const inspected = invoke("inspect", tesseraFile, targetOption(target));
  assert.equal(inspected.status, 0, inspected.stderr.toString());
  const engine = compilerEngine(root, target, "hosted");
  let entries;
  try {
    const prefix = target === "wasm" ? "(target mapw2)\n" : "(target map2)\n";
    const mapped = engine.run(Buffer.from(prefix + tessera));
    assert.equal(mapped.halt, 0);
    entries = describe(tessera, readNativeMap2(Buffer.from(mapped.output), prefix.length).entries);
  } finally { engine.dispose(); }
  const rows = inspected.stdout.toString().trim().split(/\r?\n/).slice(1)
    .map(row => row.split("\t"));
  assert.deepEqual(rows.map(row => [row[0], +row[1], +row[2], +row[3], +row[4], +row[5]]),
    entries.map(e => [e.kind, e.source, e.line, e.column, e.from, e.to]));
  checks += 3;
}
const refusedFile = path.join(root, "tests/base-fixtures/reject_diag_bad_float.hlir");
const refused = invoke("explain", refusedFile);
assert.equal(refused.status, 1);
const refusalSource = fs.readFileSync(refusedFile);
const refusalEngine = compilerEngine(root, host, "hosted");
let refusal;
try { refusal = refusalEngine.run(refusalSource); } finally { refusalEngine.dispose(); }
assert.match(refused.stderr.toString(), new RegExp(`refusal category ${refusal.halt} at byte ${refusal.offset}`));
assert.match(refused.stderr.toString(), /line 4, column 25:/);
assert.match(refused.stderr.toString(), /bad number or literal:/);
assert.equal(invoke("explain", tesseraFile).status, 0);
checks += 5;
for (const target of ["wasm", host === "win64" ? "linux" : "win64"]) {
  const crossRefusal = invoke("explain", refusedFile, targetOption(target));
  assert.equal(crossRefusal.status, 1);
  assert.match(crossRefusal.stderr.toString(),
    new RegExp(`refusal category ${refusal.halt} at byte ${refusal.offset}`));
  checks += 2;
}
const calima = "function pilot_nested(a: u64, b: u64) -> u64:\n    effects none\n    return a + b * 2\n";
const calimaFile = path.join(work, "nested.calima");
fs.writeFileSync(calimaFile, calima);
const calimaOutput = path.join(work, process.platform === "win32" ? "nested.exe" : "nested.elf");
const compiledCalima = invoke("build", calimaFile, outputOption(calimaOutput));
assert.equal(compiledCalima.status, 0, compiledCalima.stderr.toString());
assert.deepEqual(fs.readFileSync(calimaOutput), expected(Calima.toTessera(Calima.parse(calima)), host));
assert.ok(fs.existsSync(calimaOutput + ".map.json"));
checks += 3;
const calimaCrossTarget = host === "win64" ? "linux" : "win64";
const calimaCrossOutput = path.join(work, host === "win64" ? "nested.elf" : "nested.exe");
const crossCalima = invoke("build", calimaFile,
  [...outputOption(calimaCrossOutput), ...targetOption(calimaCrossTarget)]);
assert.equal(crossCalima.status, 0, crossCalima.stderr.toString());
assert.deepEqual(fs.readFileSync(calimaCrossOutput),
  expected(Calima.toTessera(Calima.parse(calima)), calimaCrossTarget));
assert.ok(fs.existsSync(calimaCrossOutput + ".map.json"));
checks += 3;
const args = Buffer.alloc(16);
args.writeBigUInt64LE(7n);
args.writeBigUInt64LE(9n, 8);
fs.writeFileSync(inputFile, args);
const calimaRun = invoke("run", calimaFile, inputOption(inputFile));
assert.equal(calimaRun.status, 0, calimaRun.stderr.toString());
assert.equal(calimaRun.stdout.readBigUInt64LE(0), 25n);
checks += 2;
const byteCalima = "function pilot_bytes() -> u64:\n    effects input 8\n" +
  "    return input[0] + length(input)\n";
const byteCalimaFile = path.join(work, "bytes.calima");
fs.writeFileSync(byteCalimaFile, byteCalima);
fs.writeFileSync(inputFile, Buffer.from([7, 8]));
const byteCalimaRun = invoke("run", byteCalimaFile, inputOption(inputFile));
assert.equal(byteCalimaRun.status, 0, byteCalimaRun.stderr.toString());
assert.equal(byteCalimaRun.stdout.readBigUInt64LE(0), 9n);
assert.equal(invoke("check", byteCalimaFile).status, 0);
checks += 3;
const outputCalima = "function pilot_output() -> u64:\n    effects input 8 output 4\n" +
  "    output[0] = input[0]\n    return 1\n";
const outputCalimaFile = path.join(work, "output.calima");
fs.writeFileSync(outputCalimaFile, outputCalima);
fs.writeFileSync(inputFile, Buffer.from([65]));
const outputCalimaRun = invoke("run", outputCalimaFile, inputOption(inputFile));
assert.equal(outputCalimaRun.status, 0, outputCalimaRun.stderr.toString());
assert.deepEqual(outputCalimaRun.stdout, Buffer.from([65]));
assert.equal(invoke("check", outputCalimaFile).status, 0);
checks += 3;
const arrayCalima = "function pilot_array(n: u64) -> u64:\n    effects none\n" +
  "    var buf: u64[3] = [n, n + 1, n + 2]\n    return buf[1]\n";
const arrayCalimaFile = path.join(work, "array.calima");
fs.writeFileSync(arrayCalimaFile, arrayCalima);
const arrayInput = Buffer.alloc(8);
arrayInput.writeBigUInt64LE(9n);
fs.writeFileSync(inputFile, arrayInput);
const arrayCalimaRun = invoke("run", arrayCalimaFile, inputOption(inputFile));
assert.equal(arrayCalimaRun.status, 0, arrayCalimaRun.stderr.toString());
assert.equal(arrayCalimaRun.stdout.readBigUInt64LE(0), 10n);
assert.equal(invoke("check", arrayCalimaFile).status, 0);
checks += 3;
assert.equal(invoke("explain", calimaFile).status, 0);
const badCalimaFile = path.join(work, "bad.calima");
fs.writeFileSync(badCalimaFile, calima.replace("a + b * 2", "a / b"));
const badCalima = invoke("explain", badCalimaFile);
assert.equal(badCalima.status, 1);
assert.deepEqual(JSON.parse(badCalima.stderr.toString()),
  {schema: "mosaic.calima-native-diagnostic.v1", code: 5, line: 3, column: 14});
checks += 3;
// Check the complete source and byte ranges against the retained lowering
// and the Hosted writer for the requested target, including mapw2 on Wasm.
function inspectRows(source, {tessera, lineMap}, target) {
  const inspected = invoke("inspect", source, targetOption(target));
  assert.equal(inspected.status, 0, inspected.stderr.toString());
  const [header, ...rows] = inspected.stdout.toString().trimEnd().split(/\r?\n/);
  assert.equal(header, "kind\tgeneratedLine\tsourceLine\tsourceColumn\tfrom\tto");
  const actualRows = rows.map(row => row.split("\t").map((v, i) => i ? Number(v) : v));
  const prefix = target === "wasm" ? "(target mapw2)\n" : "(target map2)\n";
  const engine = compilerEngine(root, target, "hosted");
  let mapped;
  try { mapped = engine.run(Buffer.from(prefix + tessera)); }
  finally { engine.dispose(); }
  assert.equal(mapped.halt, 0);
  const locations = new Map(lineMap.map(e => [e.generatedLine, [e.sourceLine, e.sourceColumn]]));
  const expectedRows = describe(tessera, readNativeMap2(Buffer.from(mapped.output), prefix.length).entries)
    .map(e => [e.kind, e.line, ...(locations.get(e.line) || [0, 0]), e.from, e.to]);
  assert.ok(expectedRows.some(row => row[2] > 0));
  return {actualRows, expectedRows};
}
function checkProfileMaps(source, lowered) {
  for (const target of [host, calimaCrossTarget, "wasm"]) {
    const {actualRows, expectedRows} = inspectRows(source, lowered, target);
    assert.deepEqual(actualRows, expectedRows, path.basename(source) + " " + target);
    checks += 2;
  }
}
for (const sourceText of [calima,
  byteCalima,
  "function sum(a: u64, b: u64) -> u64:\n    effects none\n    return a + b\n",
  "function named(first: u64, second: u64, third: u64) -> u64:\n    effects none\n    return first + second * third\n",
  "function calc(a: u64, b: u64) -> u64:\n    effects none\n    var total: u64 = a + b\n    return total * 2\n",
  "function pilot_var(a: u64, b: u64) -> u64:\n    effects none\n    var x: u64 = a + 1\n    return x * b\n",
  "function pilot_two(a: u64) -> u64:\n    effects none\n    var x: u64 = a + 1\n    var y: u64 = x * 2\n    return y + x\n",
  "function pilot_required(a: u64, b: u64) -> u64:\n    require a + 1 < b * 2\n    effects none\n    var x: u64 = a + 1\n    return x * b\n",
  "function pilot_many(a: u64, b: u64) -> u64:\n    require a > 0\n    require b > a\n    effects none\n    var x: u64 = a + 1\n    var y: u64 = x * b\n    return y + x\n",
  "function pilot_sixteen(a: u64) -> u64:\n" + "    require a > 0\n".repeat(16) +
    "    effects none\n    return a\n",
  "function pilot_three(first: u64) -> u64:\n    effects none\n" +
    "    var start: u64 = first + 1\n    var middle: u64 = start * 2\n" +
    "    var finish: u64 = middle + start\n    return finish\n",
  "function pilot_thirty_two() -> u64:\n    effects none\n" +
    Array.from({length: 32}, (_, i) =>
      `    var value${i}: u64 = ${i ? `value${i - 1} + 1` : "1"}\n`).join("") +
    "    return value31\n",
  "function pilot_combined(a: u64) -> u64:\n" + "    require a > 0\n".repeat(16) +
    "    effects none\n" + Array.from({length: 32}, (_, i) =>
      `    var value${i}: u64 = ${i ? `value${i - 1} + 1` : "a"}\n`).join("") +
    "    return value31\n",
  "function pilot_assign(a: u64) -> u64:\n    effects none\n    var total: u64 = a\n" +
    "    total = total + 1\n    total = total * 2\n    return total\n",
  "function pilot_choice(a: u64, b: u64) -> u64:\n    effects none\n" +
    "    var total: u64 = a\n    if (a < b and b > 0):\n        total = b + 1\n" +
    "    else:\n        total = a + 1\n    return total\n",
  "function pilot_loop(a: u64, b: u64) -> u64:\n    effects none\n" +
    "    var total: u64 = a\n    while total < b limit 10:\n" +
    "        total = total + 1\n    return total\n",
  "function pilot_return(a: u64, b: u64) -> u64:\n    effects none\n" +
    "    if a < b:\n        return a + 1\n" +
    "    else:\n        return b + 1\n",
  "function pilot_literal(a: u64) -> u64:\n    require true\n    effects none\n" +
    "    var total: u64 = a\n    if false:\n        total = total + 1\n" +
    "    return total\n",
  "function pilot_for(n: u64) -> u64:\n    effects none\n    var i: u64 = 0\n" +
    "    var total: u64 = 0\n    for i from 0 to n limit 10:\n" +
    "        total = total + i\n    return total\n",
  "# before\r\n\r\nfunction pilot_layout(a: u64) -> u64: # header\r\n" +
    "    effects none # contract\r\n    var total: u64 = a + 1 # value\r\n" +
    "    return total # no final line ending",
  "function pilot_many_assign() -> u64:\n    effects none\n    var counter: u64 = 0\n" +
    "    counter = counter + 1\n".repeat(64) + "    return counter\n"]) {
  const source = path.join(work, sourceText === calima ? "nested.calima" :
    sourceText.includes("pilot_two") ? "two.calima" :
    sourceText.includes("pilot_required") ? "required.calima" :
    sourceText.includes("pilot_many") ? "many.calima" : "var.calima");
  fs.writeFileSync(source, sourceText);
  const lowered = Calima.toTesseraWithMap(Calima.parse(sourceText));
  const targets = [host, calimaCrossTarget];
  if (sourceText === calima) targets.push("wasm");
  for (const target of targets) {
    const {actualRows, expectedRows} = inspectRows(source, lowered, target);
    assert.equal(actualRows.length, expectedRows.length);
    for (let i = 0; i < actualRows.length; i++) {
      const actual = actualRows[i], expectedRow = expectedRows[i];
      if (actual[0] === "expression" && expectedRow[2] !== 0) {
        assert.deepEqual([actual[0], actual[1], actual[2], actual[4], actual[5]],
          [expectedRow[0], expectedRow[1], expectedRow[2], expectedRow[4], expectedRow[5]]);
        assert.ok(actual[3] >= 1 && actual[3] <= sourceText.split(/\r?\n/)[actual[2] - 1].length);
      } else assert.deepEqual(actual, expectedRow);
    }
    if (sourceText === calima && target === host) {
      assert.deepEqual(actualRows.filter(row => row[0] === "expression" && row[2] === 3)
        .map(row => row[3]).sort((a, b) => a - b), [12, 14, 16, 18, 20]);
      const spanInspection = invoke("inspect", source, [...targetOption(target), ...spanOption]);
      assert.equal(spanInspection.status, 0, spanInspection.stderr.toString());
      const spanLines = spanInspection.stdout.toString().trim().split(/\r?\n/);
      assert.equal(spanLines.shift(),
        "kind\tgeneratedLine\tsourceLine\tsourceColumn\tsourceStartLine\tsourceStartColumn\tsourceEndLine\tsourceEndColumn\tfrom\tto");
      const spanRows = spanLines.map(row => row.split("\t").map((field, index) =>
        index === 0 ? field : Number(field)));
      assert.equal(spanRows.length, actualRows.length);
      for (let i = 0; i < spanRows.length; i++) {
        const row = spanRows[i], ordinary = actualRows[i];
        assert.deepEqual([row[0], row[1], row[2], row[3], row[8], row[9]], ordinary);
        if (row[0] === "expression" && row[2] === 3) {
          assert.equal(row[4], 3);
          assert.equal(row[6], 3);
          assert.ok(row[5] <= row[3] && row[3] < row[7]);
        }
      }
      assert.ok(spanRows.some(row => row[0] === "expression" && row[3] === 14 &&
        row[5] === 12 && row[7] === 21));
      for (const otherTarget of [host === "win64" ? "linux" : "win64", "wasm"]) {
        const otherInspection = invoke("inspect", source,
          [...targetOption(otherTarget), ...spanOption]);
        assert.equal(otherInspection.status, 0, otherInspection.stderr.toString());
        const otherRows = otherInspection.stdout.toString().trim().split(/\r?\n/).slice(1)
          .map(row => row.split("\t").map((field, index) => index === 0 ? field : Number(field)));
        assert.deepEqual(otherRows.map(row => row.slice(2, 8)),
          spanRows.map(row => row.slice(2, 8)));
      }
      checks += 11;
    }
    checks += 2;
  }
  if (sourceText.includes("pilot_required") || sourceText.includes("pilot_many")) {
    assert.equal(invoke("explain", source).status, 0);
    checks++;
  }
}
const trusted = invoke("check", path.join(root, "tests/native_exec_wasm.hlir"));
assert.notEqual(trusted.status, 0);
assert.match(trusted.stderr.toString(), /native_exec requires/);
checks += 2;
const forthSource = "5 DUP * 17 +";
const forthFile = path.join(work, "answer.forth");
fs.writeFileSync(forthFile, forthSource);
const forthLowered = compileForth(forthSource);
const forthOutput = path.join(work, process.platform === "win32" ? "forth.exe" : "forth.elf");
const forthBuild = invoke("build", forthFile, outputOption(forthOutput));
assert.equal(forthBuild.status, 0, forthBuild.stderr.toString());
assert.deepEqual(fs.readFileSync(forthOutput), expected(forthLowered.tessera, host));
const forthRun = invoke("run", forthFile);
assert.equal(forthRun.status, 0, forthRun.stderr.toString());
assert.equal(forthRun.stdout.readBigUInt64LE(0), 42n);
checkProfileMaps(forthFile, forthLowered);
const badForthFile = path.join(work, "bad.forth");
fs.writeFileSync(badForthFile, "1 +");
const forthExplain = invoke("explain", badForthFile);
assert.equal(forthExplain.status, 1);
assert.deepEqual(JSON.parse(forthExplain.stderr.toString()),
  {schema: "mosaic.forth-native-refusal.v1", code: 6, line: 1, column: 3});
checks += 6;
const cobolFile = path.join(root, "polyglot/cobol/examples/r025.cob");
const cobolLowered = compileCobol(fs.readFileSync(cobolFile, "ascii"));
const cobolOutput = path.join(work, process.platform === "win32" ? "cobol.exe" : "cobol.elf");
const cobolBuild = invoke("build", cobolFile, outputOption(cobolOutput));
assert.equal(cobolBuild.status, 0, cobolBuild.stderr.toString());
assert.deepEqual(fs.readFileSync(cobolOutput), expected(cobolLowered.tessera, host));
const cobolRun = invoke("run", cobolFile);
assert.equal(cobolRun.status, 0, cobolRun.stderr.toString());
assert.equal(cobolRun.stdout.readBigUInt64LE(0), 46n);
checkProfileMaps(cobolFile, cobolLowered);
const badCobolFile = path.join(work, "bad.cob");
fs.writeFileSync(badCobolFile, fs.readFileSync(cobolFile, "ascii").replace("ADD Y TO X.", "ADD Z TO X."));
const cobolExplain = invoke("explain", badCobolFile);
assert.equal(cobolExplain.status, 1);
assert.deepEqual(JSON.parse(cobolExplain.stderr.toString()),
  {schema: "mosaic.cobol-native-refusal.v1", code: 10, line: 8, column: 1});
checks += 6;
const schemeFile = path.join(root, "polyglot/scheme/examples/r025.scm");
const schemeLowered = compileScheme(fs.readFileSync(schemeFile, "ascii"));
const schemeOutput = path.join(work, process.platform === "win32" ? "scheme.exe" : "scheme.elf");
const schemeBuild = invoke("build", schemeFile, outputOption(schemeOutput));
assert.equal(schemeBuild.status, 0, schemeBuild.stderr.toString());
assert.deepEqual(fs.readFileSync(schemeOutput), expected(schemeLowered.tessera, host));
const schemeRun = invoke("run", schemeFile);
assert.equal(schemeRun.status, 0, schemeRun.stderr.toString());
assert.equal(schemeRun.stdout.readBigUInt64LE(0), 44n);
checkProfileMaps(schemeFile, schemeLowered);
const schemeExplain = invoke("explain", schemeFile);
assert.equal(schemeExplain.status, 0, schemeExplain.stderr.toString());
assert.match(schemeExplain.stdout.toString(), /Native Scheme accepted/);
const badSchemeFile = path.join(work, "bad.scm");
fs.writeFileSync(badSchemeFile, "(define (mosaic-main) (let ((x y)) x))");
const badSchemeExplain = invoke("explain", badSchemeFile);
assert.equal(badSchemeExplain.status, 1);
assert.deepEqual(JSON.parse(badSchemeExplain.stderr.toString()),
  {schema: "mosaic.scheme-native-diagnostic.v1", code: 6, line: 1, column: 32});
checks += 7;
const basicFile = path.join(root, "polyglot/basic/examples/r025.bas");
const basicLowered = compileBasic(fs.readFileSync(basicFile, "ascii"));
const basicOutput = path.join(work, process.platform === "win32" ? "basic.exe" : "basic.elf");
const basicBuild = invoke("build", basicFile, outputOption(basicOutput));
assert.equal(basicBuild.status, 0, basicBuild.stderr.toString());
assert.deepEqual(fs.readFileSync(basicOutput), expected(basicLowered.tessera, host));
const basicRun = invoke("run", basicFile);
assert.equal(basicRun.status, 0, basicRun.stderr.toString());
assert.equal(basicRun.stdout.readBigUInt64LE(0), 42n);
checkProfileMaps(basicFile, basicLowered);
const basicExplain = invoke("explain", basicFile);
assert.equal(basicExplain.status, 0, basicExplain.stderr.toString());
assert.match(basicExplain.stdout.toString(), /Native BASIC accepted/);
const badBasicFile = path.join(work, "bad.bas");
fs.writeFileSync(badBasicFile, "10 RESULT Y\n");
const badBasicExplain = invoke("explain", badBasicFile);
assert.equal(badBasicExplain.status, 1);
assert.deepEqual(JSON.parse(badBasicExplain.stderr.toString()),
  {schema: "mosaic.basic-native-diagnostic.v1", code: 7, line: 1, column: 11});
checks += 7;
console.log(`RESULT PASS ${checks} Node-free host CLI checks on ${process.platform}`);
