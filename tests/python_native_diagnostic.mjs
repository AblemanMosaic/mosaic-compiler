// Compare the generated Python refusal companion with its primary Native stage.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {compilerEngine, nativeHostTarget} from "../tools/compiler-engine.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);
const P = require("../polyglot/profiles/core.cjs");
const W = require("../wasm/sh2-wasm-f64-strict.js");
const host = nativeHostTarget();
if (!host) throw new Error("Native Python diagnostic needs Windows or Linux");
const primarySource = fs.readFileSync(path.join(root, "native/python_profile_frontend.hlir"), "ascii");
const diagnosticSource = fs.readFileSync(path.join(root, "native/python_profile_diagnostic.hlir"), "ascii");
const primaryWeb = W.compile(primarySource);
const diagnosticWeb = W.compile(diagnosticSource);
const engine = compilerEngine(root, host, "compare");
let built;
try { built = engine.run(Buffer.from(diagnosticSource)); }
finally { engine.dispose(); }
assert.equal(built.halt, 0);
const work = path.join(root, "build/python-native-diagnostic", process.platform);
fs.mkdirSync(work, {recursive: true});
const executable = path.join(work, process.platform === "win32" ? "diagnostic.exe" : "diagnostic");
fs.writeFileSync(executable, built.output);
if (process.platform !== "win32") fs.chmodSync(executable, 0o755);
const base = P.project(P.parse(P.SAMPLES[4].src, "Calima"), "Python");
const examples = [
  [base, 0, 0],
  ...["\r", "\t", "\0", "\x7f", "\u00e9"].map(ch => [base + ch, 3, base.split("\n").at(-1).length + 1]),
  [base.replace("return", "\treturn"), 3, 5],
  [base.replace(") -> ", ")->"), 1, 17],
  [base.replace("I32", "I64"), 1, 14],
  [base.replace("x: I32", "x:i32"), 1, 12],
  [base.replace("x: I32", "x: I32, y:f64"), 1, 20],
  [base.replace("x: I32", "x: I32,y: I32"), 1, 17],
  [base.replace("-> I32:", "-> f64:"), 1, 22],
  [base.replace("(x * 2)", "x + x"), 3, 14],
  [base.replace("(x * 2)", "(x + x + x)"), 3, 19],
  [base.replace("(x * 2)", "--1"), 3, 12],
  [base.replace("(x * 2)", "(-1)"), 3, 15],
  [base.replace("(x * 2)", "quotient(x + x, 2)"), 3, 23],
  [base.replace("    return", "    import os\n    return"), 3, 5],
];
let checks = 1;
for (const [source, line, column] of examples) {
  const input = Buffer.from(source);
  const primary = W.instantiate(primaryWeb).run(input);
  assert.equal(primary.halt === 0, line === 0);
  const web = W.instantiate(diagnosticWeb).run(input);
  assert.equal(web.halt, 0);
  const expected = {schema: "mosaic.profile-native-diagnostic.v1",
    language: "Python", code: 13, line, column, stage: "Python"};
  assert.deepEqual(JSON.parse(Buffer.from(web.output).toString()), expected);
  const native = spawnSync(executable, [], {input});
  assert.equal(native.status, 0, native.stderr.toString());
  assert.deepEqual(Buffer.from(native.stdout), Buffer.from(web.output));
  checks += 5;
}
const bases = P.SAMPLES.map(sample => P.project(P.parse(sample.src, "Calima"), "Python"));
const alphabet = " abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789(){}!<>=+-_/,;:\n";
for (const initial of [20261231, 20270101, 20270102, 20270103]) {
  let seed = initial;
  const random = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return seed >>> 0;
  };
  for (let index = 0; index < 3600; index++) {
    const original = bases[random() % bases.length];
    const at = random() % original.length;
    const character = alphabet[random() % alphabet.length];
    const source = index % 3 === 0 ?
      original.slice(0, at) + character + original.slice(at + 1) : index % 3 === 1 ?
        original.slice(0, at) + character + original.slice(at) :
        original.slice(0, at) + original.slice(at + 1);
    const input = Buffer.from(source);
    const primary = W.instantiate(primaryWeb).run(input);
    const web = W.instantiate(diagnosticWeb).run(input);
    assert.equal(web.halt, 0, `${initial}:${index}`);
    const record = JSON.parse(Buffer.from(web.output).toString());
    assert.equal(record.schema, "mosaic.profile-native-diagnostic.v1");
    assert.equal(record.language, "Python");
    assert.equal(record.stage, "Python");
    assert.equal(record.code, 13);
    assert.equal(record.line === 0 && record.column === 0, primary.halt === 0,
      `${initial}:${index}`);
    checks += 6;
    if (primary.halt !== 0) {
      assert.ok(record.line > 0 && record.column > 0);
      checks++;
    }
  }
}
let randomState = 20270104;
const randomByte = () => {
  randomState ^= randomState << 13;
  randomState ^= randomState >>> 17;
  randomState ^= randomState << 5;
  return randomState >>> 0;
};
for (let index = 0; index < 10000; index++) {
  const input = Buffer.from(Array.from({length: randomByte() % 129}, () => randomByte() % 256));
  const primary = W.instantiate(primaryWeb).run(input);
  const web = W.instantiate(diagnosticWeb).run(input);
  assert.equal(web.halt, 0, `random:${index}`);
  const record = JSON.parse(Buffer.from(web.output).toString());
  assert.equal(record.schema, "mosaic.profile-native-diagnostic.v1");
  assert.equal(record.language, "Python");
  assert.equal(record.stage, "Python");
  assert.equal(record.code, 13);
  assert.equal(record.line === 0 && record.column === 0, primary.halt === 0,
    `random:${index}`);
  checks += 6;
  if (primary.halt !== 0) {
    assert.ok(record.line > 0 && record.column > 0);
    checks++;
  }
}
console.log(`RESULT PASS ${checks} Python diagnostic checks on ${process.platform}`);
