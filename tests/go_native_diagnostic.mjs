// Native Go profile-stage refusal locations, including recursive control bodies.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {compilerEngine, nativeHostTarget} from "../tools/compiler-engine.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);
const P = require("../polyglot/profiles/core.cjs");
const W = require("../wasm/sh2-wasm-f64-strict.js");
const host = nativeHostTarget();
assert.ok(host, "Native Go diagnostic requires Windows or Linux");
const generated = spawnSync(process.execPath, ["tools/make_profile_diagnostic.mjs", "--check"],
  {cwd: root, encoding: "utf8"});
assert.equal(generated.status, 0, generated.stderr);
let checks = 1;
const primarySource = fs.readFileSync(path.join(root, "native/go_expr_frontend.hlir"));
const diagnosticSource = fs.readFileSync(path.join(root, "native/go_profile_diagnostic.hlir"));
const primary = W.compile(primarySource.toString("ascii"));
const diagnostic = W.compile(diagnosticSource.toString("ascii"));
const engine = compilerEngine(root, host, "compare");
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "mosaic-go-diagnostic-"));
let seed = 20261231;
const random = () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return seed >>> 0;
};
const alphabet = " abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789(){}!<>=+-_/,;:\n";
const sample = i => P.project(P.parse(P.SAMPLES[i].src, "Calima"), "Go");
let deepControl = "function deep_control(x: i32) -> i32:\n    effects none\n";
for (let depth = 0; depth < 15; depth++)
  deepControl += " ".repeat(4 + depth * 4) + "if x >= 0:\n";
deepControl += " ".repeat(64) + "return x\n";
for (let depth = 14; depth >= 0; depth--)
  deepControl += " ".repeat(4 + depth * 4) + "else:\n" +
    " ".repeat(8 + depth * 4) + "return 0\n";
const branchLoop = "function branch_loop(n: i32) -> i32:\n" +
  "    require n >= 0\n    require n <= 3\n    effects none\n" +
  "    var i: i32 = 0\n    if n == 0:\n        return 0\n    else:\n" +
  "        while i < n limit 3:\n            i = i + 1\n        return i";
const deep = P.project(P.parse(deepControl, "Calima"), "Go");
const base = sample(4), edge = sample(8), wide = sample(1), loop = sample(0);
const twelveParams = P.project(P.parse(
  `function sum_many(${Array.from({length: 12}, (_, i) => `p${i}: i32`).join(", ")}) -> i32:\n` +
  "    effects none\n    return p0 + p11", "Calima"), "Go");
const thirtyTwoLocals = P.project(P.parse(
  "function local_chain(x: i32) -> i32:\n    effects none\n" +
  Array.from({length: 32}, (_, i) =>
    `    var v${i}: i32 = ${i ? `v${i - 1}` : "x"} + 1\n`).join("") +
  "    return v31", "Calima"), "Go");
const manyAssignments = P.project(P.parse(
  "function many_sets(x: i32) -> i32:\n    effects none\n" +
  "    var y: i32 = x\n" + "    y = y\n".repeat(300) + "    return y", "Calima"), "Go");
const manyLoops = P.project(P.parse(
  "function forty_runs(x: i32) -> i32:\n    effects none\n" +
  "    var y: i32 = x\n" +
  "    y = -1\n    while y < 0 limit 1:\n        y = 0\n".repeat(40) +
  "    return y", "Calima"), "Go");
const deepHelpers = P.project(P.parse(
  "function deep_helpers(x: i32) -> i32:\n    effects none\n    return " +
  "-(".repeat(48) + "x" + ")".repeat(48), "Calima"), "Go");
const deepCombined = P.project(P.parse(deepControl.replace(
  " ".repeat(64) + "return x", " ".repeat(64) + "return " +
  "-(".repeat(48) + "x" + ")".repeat(48)), "Calima"), "Go");
const cases = [
  ["accepted", base, 0, 0],
  ["combined control and helpers accepted", deepCombined, 0, 0],
  ["combined control and excess helper", deepCombined.replace("return mosaic_neg(",
    "return mosaic_neg(mosaic_neg(").replace(/(\n *return mosaic_neg\([^\n]+)(\n)/,
    "$1)$2"), 19, 611],
  ["forty-eight helpers accepted", deepHelpers, 0, 0],
  ["forty-nine helpers refused", deepHelpers.replace("return ",
    "return mosaic_neg(").replace(/(\n})$/, ")$1"), 4, 551],
  ["deep accepted", deep, 0, 0],
  ["twelve parameters accepted", twelveParams, 0, 0],
  ["thirty-two locals accepted", thirtyTwoLocals, 0, 0],
  ["thirteenth parameter", twelveParams.replace("p11 int32)", "p11 int32, p12 int32)"), 2, 135],
  ["thirty-third local", thirtyTwoLocals.replace("    return v31",
    "    var v32 int32 = mosaic_add(v31, 1)\n    return v32"), 36, 1],
  ["three hundred assignments accepted", manyAssignments, 0, 0],
  ["three hundred assignments late fault", manyAssignments.replace("    return y",
    "    return mosaic_pow(y, 1)"), 305, 22],
  ["forty loops accepted", manyLoops, 0, 0],
  ["forty loops late fault", manyLoops.replace("    return y",
    "    return mosaic_pow(y, 1)"), 205, 22],
  ["marker", base.replace("// @mosaic checked-integer.v0.1\n", ""), 1, 1],
  ["helper", base.replace("mosaic_mul", "unadmitted"), 4, 22],
  ["close", base.slice(0, -1), 5, 1],
  ["type", base.replace("int32", "int16"), 2, 14],
  ["internal-minus", wide.replace("18446744073709551615", "18446744-73709551615"), 3, 33],
  ["loop-limit", loop.replace("// @mosaic limit 1000", "// @mosaic limit 0"), 8, 22],
  ["if-open", edge.replace("if (y == 0) {", "if (y == 0) ["), 5, 16],
  ["loop-open", loop.replace("for (i < n) {", "for (i < n) ["), 9, 16],
];
try {
  const built = engine.run(diagnosticSource);
  assert.equal(built.halt, 0);
  checks++;
  const exe = path.join(scratch, process.platform === "win32" ? "go-diagnostic.exe" : "go-diagnostic");
  fs.writeFileSync(exe, built.output);
  if (process.platform !== "win32") fs.chmodSync(exe, 0o700);
  for (const [label, source, line, column] of cases) {
    const input = Buffer.from(source);
    const original = W.instantiate(primary).run(input);
    const web = W.instantiate(diagnostic).run(input);
    const native = spawnSync(exe, [], {input, maxBuffer: 1 << 20, windowsHide: true});
    assert.equal(web.halt, 0, `${label} web diagnostic`);
    assert.equal(native.status, 0, `${label} native diagnostic: ${native.stderr}`);
    assert.deepEqual(Buffer.from(web.output), native.stdout, `${label} target output`);
    const record = JSON.parse(native.stdout.toString());
    assert.deepEqual(record, {schema: "mosaic.profile-native-diagnostic.v1",
      language: "Go", code: 13, line, column, stage: "Go"}, label);
    assert.equal(original.halt === 0, line === 0, `${label} admission`);
    checks += 5;
  }
  const bases = P.SAMPLES.map(sample => P.project(P.parse(sample.src, "Calima"), "Go"));
  bases.push(P.project(P.parse(branchLoop, "Calima"), "Go"), deep);
  for (let index = 0; index < 20000; index++) {
    const source = bases[random() % bases.length];
    const at = random() % source.length;
    const character = alphabet[random() % alphabet.length];
    const changed = index % 3 === 0 ?
      source.slice(0, at) + character + source.slice(at + 1) : index % 3 === 1 ?
        source.slice(0, at) + character + source.slice(at) :
        source.slice(0, at) + source.slice(at + 1);
    const normal = W.instantiate(primary).run(Buffer.from(changed));
    const traced = W.instantiate(diagnostic).run(Buffer.from(changed));
    assert.equal(traced.halt, 0, `edit ${index} diagnostic run`);
    const record = JSON.parse(Buffer.from(traced.output).toString());
    assert.equal(record.line === 0, normal.halt === 0, `edit ${index} admission`);
    if (record.line !== 0) assert.ok(record.column > 0);
    checks += 2;
  }
  seed = 20270104;
  for (let index = 0; index < 10000; index++) {
    const length = 1 + random() % 4096;
    let source = "";
    for (let i = 0; i < length; i++) source += alphabet[random() % alphabet.length];
    const input = Buffer.from(source);
    const normal = W.instantiate(primary).run(input);
    const traced = W.instantiate(diagnostic).run(input);
    assert.equal(traced.halt, 0, `arbitrary input ${index} diagnostic run`);
    const record = JSON.parse(Buffer.from(traced.output).toString());
    assert.equal(record.line === 0, normal.halt === 0,
      `arbitrary input ${index} admission`);
    checks += 2;
  }
  seed = 20270105;
  for (let index = 0; index < 10000; index++) {
    const base = bases[random() % bases.length];
    let source = base.slice(0, random() % base.length);
    const length = random() % (4097 - source.length);
    for (let i = 0; i < length; i++) source += alphabet[random() % alphabet.length];
    const input = Buffer.from(source);
    const normal = W.instantiate(primary).run(input);
    const traced = W.instantiate(diagnostic).run(input);
    assert.equal(traced.halt, 0, `prefix input ${index} diagnostic run`);
    const record = JSON.parse(Buffer.from(traced.output).toString());
    assert.equal(record.line === 0, normal.halt === 0,
      `prefix input ${index} admission`);
    checks += 2;
  }
} finally {
  engine.dispose();
  fs.rmSync(scratch, {recursive: true, force: true});
}
console.log(`RESULT PASS ${checks} Go diagnostic checks on ${process.platform}`);
