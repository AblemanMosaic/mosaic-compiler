// Node test carrier for the Node-free BASIC -> Scheme -> Tessera scripts.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {compileBasic} from "../polyglot/basic/compile.mjs";
import {compilerEngine, nativeHostTarget} from "../tools/compiler-engine.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const host = nativeHostTarget();
if (!host) throw new Error("Native BASIC pipeline needs Windows or Linux");
const windows = process.platform === "win32";
const W = createRequire(import.meta.url)(path.join(root, "wasm/sh2-wasm-f64-strict.js"));
const work = path.join(root, "build/native-basic-pipeline", process.platform);
fs.mkdirSync(work, {recursive: true});
const python = windows ? "python" : "python3";
const independentReference = path.join(root, "polyglot/basic/reference.py");
const script = path.join(root, windows ? "native/build-basic.ps1" : "native/build-basic.sh");
const invoke = (source, output, mode = "native") => spawnSync(windows ? "powershell.exe" : "bash",
  windows ? ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script,
    "-Source", source, "-Output", output, "-Mode", mode] :
    [script, source, output, ...(mode === "native" ? [] : ["--" + (mode === "linux" ? "win64" : mode)])],
  {cwd: root, maxBuffer: 1 << 22});
const source = path.join(root, "polyglot/basic/examples/r025.bas");
const sourceText = fs.readFileSync(source, "ascii");
const lowered = compileBasic(sourceText);
const expectedMap = lowered.lineMap.map(e => [e.generatedLine, e.sourceLine, e.sourceColumn]);
const expected = target => {
  const engine = compilerEngine(root, target, "hosted");
  try {
    const result = engine.run(Buffer.from(target === "wasm" ? "(target wasm)\n" + lowered.tessera : lowered.tessera));
    assert.equal(result.halt, 0);
    return Buffer.from(result.output);
  } finally { engine.dispose(); }
};
let checks = 0;
for (const target of [host, host === "win64" ? "linux" : "win64", "wasm"]) {
  const output = path.join(work, target === "wasm" ? "answer.wasm" : target === "win64" ? "answer.exe" : "answer.elf");
  const mode = target === host ? "native" : target === "wasm" ? "wasm" : windows ? "linux" : "win64";
  const made = invoke(source, output, mode);
  if (made.error) throw made.error;
  assert.equal(made.status, 0, made.stderr.toString());
  assert.deepEqual(fs.readFileSync(output), expected(target));
  assert.deepEqual(JSON.parse(fs.readFileSync(output + ".map.json", "utf8")).entries, expectedMap);
  checks += 3;
  if (target === host) {
    const ran = spawnSync(output, [], {input: Buffer.alloc(0)});
    assert.equal(ran.status, 0);
    assert.equal(ran.stdout.readBigUInt64LE(0), 42n);
    checks += 2;
  } else if (target === "wasm") {
    const ran = W.instantiate(W.compile(lowered.tessera)).run(Buffer.alloc(0));
    assert.equal(ran.halt, 0);
    assert.equal(Buffer.from(ran.output).readBigUInt64LE(0), 42n);
    checks += 2;
  }
}
const mapOnly = invoke(source, path.join(work, "unused"), "map");
assert.equal(mapOnly.status, 0, mapOnly.stderr.toString());
assert.deepEqual(JSON.parse(mapOnly.stdout.toString()).entries, expectedMap);
const checked = invoke(source, path.join(work, "unused"), "check");
assert.equal(checked.status, 0, checked.stderr.toString());
checks += 3;
const badSource = path.join(work, "bad.bas");
fs.writeFileSync(badSource, "10 RESULT 1 / 2\n");
const refused = invoke(badSource, path.join(work, "bad.exe"));
assert.equal(refused.status, 1);
assert.match(refused.stderr.toString(), /Native BASIC refused/);
const explained = invoke(badSource, path.join(work, "bad.exe"), "explain");
assert.equal(explained.status, 1);
assert.deepEqual(JSON.parse(explained.stderr.toString()),
  {schema: "mosaic.basic-native-diagnostic.v1", code: 4, line: 1, column: 13});
checks += 4;
const oversizedSource = path.join(work, "oversized.bas");
fs.writeFileSync(oversizedSource, "10 RESULT 1\n" + " ".repeat(1 << 20));
const oversizedExplain = invoke(oversizedSource, path.join(work, "oversized.exe"), "explain");
assert.equal(oversizedExplain.status, 1);
assert.deepEqual(JSON.parse(oversizedExplain.stderr.toString()),
  {schema: "mosaic.basic-native-diagnostic.v1", code: 1, line: 1, column: 1});
checks += 2;
const costlySource = path.join(work, "costly.bas");
fs.writeFileSync(costlySource, "10 RESULT " + "1 + ".repeat(60) + "1\n");
const costlyExplain = invoke(costlySource, path.join(work, "costly.exe"), "explain");
assert.equal(costlyExplain.status, 1);
assert.deepEqual(JSON.parse(costlyExplain.stderr.toString()),
  {schema: "mosaic.basic-native-diagnostic.v1", code: 11, line: 1, column: 13, schemeCode: 8});
checks += 2;
for (const [terms, column] of [[80, 77], [100, 157], [128, 269], [2045, 7937]]) {
  const text = `10 RESULT ${"1 + ".repeat(terms)}1\n`;
  assert.throws(() => compileBasic(text), error => error.name === "SchemeRefusal" &&
    /nesting exceeds 64/.test(error.message));
  const sourceFile = path.join(work, `depth-${terms}.bas`);
  fs.writeFileSync(sourceFile, text);
  const explained = invoke(sourceFile, path.join(work, "unused"), "explain");
  assert.equal(explained.status, 1, explained.stderr.toString());
  assert.deepEqual(JSON.parse(explained.stderr.toString()),
    {schema: "mosaic.basic-native-diagnostic.v1", code: 11,
      line: 1, column, schemeCode: 9});
  checks += 3;
  if (terms === 80) {
    const cli = spawnSync(windows ? "powershell.exe" : "bash",
      windows ? ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
        path.join(root, "native/mosaic.ps1"), "explain", sourceFile] :
        [path.join(root, "native/mosaic.sh"), "explain", sourceFile],
      {cwd: root, maxBuffer: 1 << 20});
    assert.equal(cli.status, 1, cli.stderr.toString());
    assert.deepEqual(JSON.parse(cli.stderr.toString()),
      {schema: "mosaic.basic-native-diagnostic.v1", code: 11,
        line: 1, column, schemeCode: 9});
    checks += 2;
  }
}
// Scheme's first excess token is a right operand in the shorter
// chain and an operator in the longer one. Count physical CRLF rows.
for (const [terms, column] of [[2046, 8195], [4095, 25]]) {
  const text = "5 REM chain\r\n\r\n10 RESULT " + "1 + ".repeat(terms) + "1\r\n";
  assert.throws(() => compileBasic(text), /8192-token profile budget/);
  const sourceFile = path.join(work, `tokens-${terms}.bas`);
  fs.writeFileSync(sourceFile, text);
  const explained = invoke(sourceFile, path.join(work, "unused"), "explain");
  assert.equal(explained.status, 1, explained.stderr.toString());
  assert.deepEqual(JSON.parse(explained.stderr.toString()),
    {schema: "mosaic.basic-native-diagnostic.v1", code: 11, line: 3, column, schemeCode: 3});
  checks += 3;
}
const independentCases = [
  sourceText,
  "10 RESULT 2 + 3 * 4\n",
  "10 RESULT (2 + 3) * 4\n",
  "10 rem ignored\n20 let X = 6\n30 ReSuLt x * 7\n",
  "10 LET A = 7\n20 LET B = A + 2\n30 RESULT B * 5\n",
  "10 LET X = 18446744073709551615\n20 RESULT X + 1\n",
  "10 RESULT 0 - 1\n",
  "10 RESULT 18446744073709551615 * 2\n",
  "10 RESULT 18446744073709551616\n"
];
for (const [index, basic] of independentCases.entries()) {
  const caseSource = path.join(work, `reference-${index}.bas`);
  const caseProgram = path.join(work, `reference-${index}${windows ? ".exe" : ".elf"}`);
  fs.writeFileSync(caseSource, basic);
  const independent = spawnSync(python, [independentReference],
    {input: basic, encoding: "utf8", maxBuffer: 1 << 20});
  if (independent.error) throw independent.error;
  assert.equal(independent.status, 0, independent.stderr);
  const built = invoke(caseSource, caseProgram);
  assert.equal(built.status, 0, `Native BASIC reference ${index}: ${built.stderr.toString()}`);
  const ran = spawnSync(caseProgram, [], {input: Buffer.alloc(0), maxBuffer: 1 << 20});
  if (ran.error) throw ran.error;
  assert.equal(ran.status, 0, `Native BASIC execution ${index}: ${ran.stderr.toString()}`);
  assert.equal(ran.stdout.length, 8);
  assert.equal(ran.stdout.readBigUInt64LE(0).toString(), independent.stdout.trim());
  checks += 5;
}
console.log(`RESULT PASS ${checks} Node-free BASIC pipeline checks on ${process.platform}`);
