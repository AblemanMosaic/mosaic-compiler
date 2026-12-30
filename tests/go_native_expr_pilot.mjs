// A small checked-integer Go view through Tessera-authored Go and Calima stages.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import * as Calima from "../calima/calima.mjs";
import {compileProfile} from "../polyglot/profiles/compile.mjs";
import {compilerEngine, nativeHostTarget} from "../tools/compiler-engine.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);
const P = require("../polyglot/profiles/core.cjs");
const W = require("../wasm/sh2-wasm-f64-strict.js");
const host = nativeHostTarget();
if (!host) throw new Error("Native Go expression pilot needs Windows or Linux");
const build = (target, source) => {
  const engine = compilerEngine(root, target, "compare");
  try { return engine.run(Buffer.from(source)); }
  finally { engine.dispose(); }
};
const frontend = fs.readFileSync(path.join(root, "native/go_expr_frontend.hlir"));
const calimaFrontend = fs.readFileSync(path.join(root, "native/calima_pilot.hlir"));
const frontBuild = build(host, frontend);
const calimaBuild = build(host, calimaFrontend);
assert.equal(frontBuild.halt, 0);
assert.equal(calimaBuild.halt, 0);
const ext = process.platform === "win32" ? ".exe" : "";
const frontExe = path.join(root, "build", "go-expr-pilot" + ext);
const calimaExe = path.join(root, "build", "go-expr-calima" + ext);
fs.mkdirSync(path.dirname(frontExe), {recursive: true});
fs.writeFileSync(frontExe, frontBuild.output);
fs.writeFileSync(calimaExe, calimaBuild.output);
if (process.platform !== "win32") {
  fs.chmodSync(frontExe, 0o755);
  fs.chmodSync(calimaExe, 0o755);
}
const compiledWasm = W.compile(frontend.toString("ascii"));
const wasmBuild = build("wasm", Buffer.concat([Buffer.from("(target wasm)\n"), frontend]));
assert.equal(wasmBuild.halt, 0);
assert.deepEqual(Buffer.from(wasmBuild.output), Buffer.from(compiledWasm.bytes));
let checks = 4;
const twoLoop = P.SAMPLES[0].src.replace("    return total",
  "    while i > 0 limit 1000:\n        i = i - 1\n        total = total + i\n    return total");
const andRequirement = P.SAMPLES[0].src.replace("require n >= 0", "require n >= 0 and n <= 10");
const orRequirement = P.SAMPLES[0].src.replace("require n >= 0", "require n < 0 or n >= 0");
const threeConditions = P.SAMPLES[0].src.replace("require n >= 0",
  "require n >= 0 and n <= 10 and n <= 100");
const mixedConditions = P.SAMPLES[0].src.replace("require n >= 0",
  "require n >= 0 and (n <= 10 or n <= 100)");
const manyConditions = P.SAMPLES[0].src.replace("require n >= 0",
  "require n >= 0" + " and n <= 100".repeat(15));
const maximumConditions = P.SAMPLES[0].src.replace("require n >= 0",
  "require n >= 0" + " and n <= 100".repeat(47));
const combinedDepth = P.SAMPLES[0].src.replace("require n >= 0",
  "require n >= 0" + " and n <= 100".repeat(14) +
  " and " + ("n" + " + 1".repeat(12)) + " <= 100");
const arithmeticRequirement = P.SAMPLES[0].src.replace("require n >= 0",
  "require n + 1 >= 1 and n * 2 <= 20");
const booleanRequirement = P.SAMPLES[0].src.replace("require n >= 0",
  "require true and not (n < 0)");
const falseRequirement = P.SAMPLES[4].src.replace("    effects none",
  "    require not false\n    effects none");
const negatedBranch = P.SAMPLES[8].src.replace("if y == 0:",
  "if not (y != 0):");
const modulo = "function modulo(x: i32) -> i32:\n" +
  "    effects none\n    return remainder(x, 5)";
const moduloBranch = "function modulo_branch(x: i32) -> i32:\n" +
  "    effects none\n    if remainder(x, 2) == 0:\n" +
  "        return 1\n    else:\n        return 0";
const falseNamedParameter = "function false_named(false_value: i32) -> i32:\n" +
  "    effects none\n    if false_value > 0 and false_value < 10:\n" +
  "        return 1\n    else:\n        return 0";
const booleanEquality = "function compare(x: i32, y: i32) -> i32:\n" +
  "    effects none\n    if (x > 0) == (y > 0):\n" +
  "        return 1\n    else:\n        return 0\n";
const afterLoop = P.SAMPLES[0].src.replace("    return total", "    total = total + 1\n    return total");
const afterTwoLoops = twoLoop.replace("    return total", "    total = total + 1\n    return total");
const compoundBranch = P.SAMPLES[8].src.replace("if y == 0:", "if y == 0 or x < -2:");
const compoundLoop = P.SAMPLES[0].src.replace("while i < n limit 1000:",
  "while i < n and total < 1000 limit 1000:");
const threeLoop = P.SAMPLES[0].src.replace("while i < n limit 1000:",
  "while i < n and total < 1000 and n <= 10 limit 1000:");
const threeBranch = P.SAMPLES[8].src.replace("if y == 0:",
  "if y == 0 or x < -2 or x > 100:");
const arithmeticLoop = P.SAMPLES[0].src.replace("while i < n limit 1000:",
  "while i + 1 <= n and total < 1000 limit 1000:");
const arithmeticBranch = P.SAMPLES[8].src.replace("if y == 0:",
  "if y * 2 == 0 or x + 1 < -2:");
const earlyReturn = "function early(x: i32) -> i32:\n" +
  "    effects none\n    if x < 1:\n        return x\n    return x * 2";
const nestedBranch = "function nested_branch(x: i32, y: i32) -> i32:\n" +
  "    effects none\n    if x < 0:\n        if y < 0:\n            return 1\n" +
  "        else:\n            return 2\n    else:\n        return 3";
const branchLoop = "function branch_loop(n: i32) -> i32:\n" +
  "    require n >= 0\n    require n <= 3\n    effects none\n" +
  "    var i: i32 = 0\n    if n == 0:\n        return 0\n    else:\n" +
  "        while i < n limit 3:\n            i = i + 1\n        return i";
let deepControl = "function deep_control(x: i32) -> i32:\n    effects none\n";
for (let depth = 0; depth < 15; depth++) {
  deepControl += " ".repeat(4 + depth * 4) + "if x >= 0:\n";
}
deepControl += " ".repeat(64) + "return x\n";
for (let depth = 14; depth >= 0; depth--) {
  deepControl += " ".repeat(4 + depth * 4) + "else:\n" +
    " ".repeat(8 + depth * 4) + "return 0\n";
}
const manyLoops = "function forty_runs(x: i32) -> i32:\n    effects none\n" +
  "    var y: i32 = x\n" +
  "    y = -1\n    while y < 0 limit 1:\n        y = 0\n".repeat(40) +
  "    return y";
const manyAssignments = "function many_sets(x: i32) -> i32:\n    effects none\n" +
  "    var y: i32 = x\n" + "    y = y\n".repeat(300) + "    return y";
const parameterProgram = count => `function sum_many(${Array.from({length: count},
  (_, i) => `p${i}: i32`).join(", ")}) -> i32:\n    effects none\n` +
  `    return p0 + p${count - 1}`;
const localProgram = count => "function local_chain(x: i32) -> i32:\n    effects none\n" +
  Array.from({length: count}, (_, i) =>
    `    var v${i}: i32 = ${i ? `v${i - 1}` : "x"} + 1\n`).join("") +
  `    return v${count - 1}`;
const twelveArguments = Array(12).fill("0");
twelveArguments[0] = "21";
twelveArguments[11] = "21";
const deepHelpers = "function deep_helpers(x: i32) -> i32:\n    effects none\n    return " +
  "-(".repeat(48) + "x" + ")".repeat(48);
const combinedDeep = deepControl.replace(" ".repeat(64) + "return x",
  " ".repeat(64) + "return " + "-(".repeat(48) + "x" + ")".repeat(48));
const candidates = [
  [deepHelpers, ["42"]],
  [combinedDeep, ["42"]],
  [combinedDeep, ["-1"]],
  [parameterProgram(12), twelveArguments],
  [localProgram(32), ["10"]],
  [manyAssignments, ["1"]],
  [manyLoops, ["1"]],
  [P.SAMPLES[4].src, ["21"]],
  [P.SAMPLES[5].src, ["42", "7"]],
  [P.SAMPLES[1].src, ["9007199254740993"]],
  [P.SAMPLES[2].src, ["-17"]],
  [P.SAMPLES[0].src, ["10"]],
  [twoLoop, ["5"]],
  [andRequirement, ["5"]],
  [orRequirement, ["5"]],
  [threeConditions, ["5"]],
  [mixedConditions, ["5"]],
  [manyConditions, ["5"]],
  [maximumConditions, ["5"]],
  [combinedDepth, ["5"]],
  [arithmeticRequirement, ["5"]],
  [booleanRequirement, ["5"]],
  [falseRequirement, ["21"]],
  [negatedBranch, ["0"]],
  [modulo, ["17"]],
  [modulo, ["-17"]],
  [moduloBranch, ["8"]],
  [moduloBranch, ["9"]],
  [falseNamedParameter, ["5"]],
  [booleanEquality, ["2", "3"]],
  [booleanEquality, ["2", "-3"]],
  [afterLoop, ["5"]],
  [afterTwoLoops, ["5"]],
  [P.SAMPLES[7].src, ["3"]],
  [twoLoop.replace("    return total",
    "    while i < n limit 1000:\n        i = i + 1\n    return total"), ["3"]],
  [earlyReturn, ["0"]],
  [earlyReturn, ["2"]],
  [nestedBranch, ["-1", "-1"]],
  [nestedBranch, ["-1", "1"]],
  [nestedBranch, ["1", "1"]],
  [branchLoop, ["0"]],
  [branchLoop, ["3"]],
  [deepControl, ["1"]],
  [deepControl, ["-1"]],
  [compoundBranch, ["-3"]],
  [compoundBranch, ["0"]],
  [compoundLoop, ["5"]],
  [threeLoop, ["5"]],
  [threeBranch, ["0"]],
  [arithmeticLoop, ["5"]],
  [arithmeticBranch, ["0"]],
  [P.SAMPLES[3].src, ["2"]],
  [P.SAMPLES[6].src, ["12", "3"]],
  [P.SAMPLES[8].src, ["-1"]],
  [P.SAMPLES[8].src, ["0"]],
  ["function wide(x: u64) -> u64:\n    effects none\n    return x + 1", ["9007199254740993"]],
  ["function identity(x: i32) -> i32:\n    effects none\n    return x", ["-41"]],
  ["function local_sum(x: i32) -> i32:\n    effects none\n    var y: i32 = x + 1\n    return y", ["41"]],
  ["function assigned_sum(x: i32) -> i32:\n    effects none\n    var y: i32 = 1\n    y = y + x\n    return y", ["41"]],
];
for (const [calima, args] of candidates) {
  const canonical = P.parse(calima, "Calima");
  const go = P.project(canonical, "Go");
  const expectedCalima = P.project(canonical, "Calima");
  const retained = compileProfile(go, "Go");
  assert.equal(retained.calima, expectedCalima);
  const native = spawnSync(frontExe, [], {input: go});
  assert.equal(native.status, 0, go);
  assert.equal(native.stdout.toString(), expectedCalima);
  const web = W.instantiate(compiledWasm).run(Buffer.from(go));
  assert.equal(web.halt, 0);
  assert.equal(Buffer.from(web.output).toString(), expectedCalima);
  const lowered = spawnSync(calimaExe, [], {input: native.stdout});
  assert.equal(lowered.status, 0);
  assert.equal(lowered.stdout.toString(), retained.tessera);
  const product = build(host, lowered.stdout);
  assert.equal(product.halt, 0);
  const file = path.join(root, "build", "go-expr-product" + ext);
  fs.writeFileSync(file, product.output);
  if (process.platform !== "win32") fs.chmodSync(file, 0o755);
  const input = Buffer.from(Calima.inputOf(retained.ast, args).input);
  const executed = spawnSync(file, [], {input});
  assert.equal(executed.status, 0);
  assert.equal(executed.stdout.length, 8);
  const type = retained.program.type;
  const actual = type === "i32" ? executed.stdout.readBigInt64LE(0) : executed.stdout.readBigUInt64LE(0);
  const reference = P.execute(retained.program, args);
  assert.equal(actual.toString(), reference.value);
  checks += 11;
}
const fuelGo = P.project(P.parse(P.SAMPLES[3].src, "Calima"), "Go");
const fuelProfile = compileProfile(fuelGo, "Go");
const fuelCalima = spawnSync(frontExe, [], {input: fuelGo});
assert.equal(fuelCalima.status, 0);
const fuelTessera = spawnSync(calimaExe, [], {input: fuelCalima.stdout});
assert.equal(fuelTessera.status, 0);
assert.equal(fuelTessera.stdout.toString(), fuelProfile.tessera);
const fuelProduct = build(host, fuelTessera.stdout);
assert.equal(fuelProduct.halt, 0);
const fuelFile = path.join(root, "build", "go-expr-fuel" + ext);
fs.writeFileSync(fuelFile, fuelProduct.output);
if (process.platform !== "win32") fs.chmodSync(fuelFile, 0o755);
const fuelRun = spawnSync(fuelFile, [], {input: Buffer.from(Calima.inputOf(fuelProfile.ast, ["5"]).input)});
assert.equal(fuelRun.status, 9);
assert.equal(P.execute(fuelProfile.program, ["5"]).code, "LOOP_FUEL");
checks += 6;
const valid = P.project(P.parse(P.SAMPLES[4].src, "Calima"), "Go");
const loop = P.project(P.parse(P.SAMPLES[0].src, "Calima"), "Go");
const deepGo = P.project(P.parse(deepControl, "Calima"), "Go");
const tooDeepControl = deepGo.replace(" ".repeat(64) + "return x",
  " ".repeat(64) + "if (x >= 0) {\n" +
  " ".repeat(68) + "return x\n" + " ".repeat(64) + "}");
const excessiveConditionDepth = P.project(P.parse(maximumConditions, "Calima"), "Go")
  .replace("(n >= 0)", "((n >= 0) && (n >= 0))");
assert.throws(() => P.parse(excessiveConditionDepth, "Go"), /Expression budget/);
for (const changed of [
  valid.replace("// @mosaic checked-integer.v0.1\n", ""),
  valid.replace("mosaic_mul", "unadmitted"),
  P.project(P.parse(arithmeticRequirement, "Calima"), "Go")
    .replace("mosaic_add(n, 1)", "mosaic_pow(n, 1)"),
  valid.replace("// effects: none", "// effects: io"),
  valid.replace("    // effects: none", "    mosaic_require(((x < 1) & (x > 0)))\n    // effects: none"),
  excessiveConditionDepth,
  tooDeepControl,
  P.project(P.parse(parameterProgram(12), "Calima"), "Go")
    .replace("p11 int32)", "p11 int32, p12 int32)"),
  P.project(P.parse(localProgram(32), "Calima"), "Go")
    .replace("    return v31", "    var v32 int32 = mosaic_add(v31, 1)\n    return v32"),
  loop.replace("// @mosaic limit 1000", "// @mosaic limit 0"),
  loop.replace("// @mosaic limit 1000", "// @mosaic limit 10001"),
]) {
  const native = spawnSync(frontExe, [], {input: changed});
  const web = W.instantiate(compiledWasm).run(Buffer.from(changed));
  assert.equal(native.status, 13);
  assert.equal(native.stdout.length, 0);
  assert.equal(web.halt, 13);
  assert.equal(Buffer.from(web.output).length, 0);
  checks += 4;
}
let deepExpression = "x";
for (let i = 0; i < 49; i++) deepExpression = `mosaic_add(${deepExpression}, 1)`;
const tooDeep = valid.replace("return mosaic_mul(x, 2)", `return ${deepExpression}`);
const deepNative = spawnSync(frontExe, [], {input: tooDeep});
const deepWeb = W.instantiate(compiledWasm).run(Buffer.from(tooDeep));
assert.equal(deepNative.status, 13);
assert.equal(deepNative.stdout.length, 0);
assert.equal(deepWeb.halt, 13);
assert.equal(Buffer.from(deepWeb.output).length, 0);
checks += 4;
const combinedGo = P.project(P.parse(combinedDeep, "Calima"), "Go");
const combinedExcess = combinedGo.replace("return mosaic_neg(",
  "return mosaic_neg(mosaic_neg(").replace(/(\n *return mosaic_neg\([^\n]+)(\n)/,
  "$1)$2");
assert.throws(() => P.parse(combinedExcess, "Go"));
const combinedNative = spawnSync(frontExe, [], {input: combinedExcess});
const combinedWeb = W.instantiate(compiledWasm).run(Buffer.from(combinedExcess));
assert.equal(combinedNative.status, 13);
assert.equal(combinedNative.stdout.length, 0);
assert.equal(combinedWeb.halt, 13);
assert.equal(Buffer.from(combinedWeb.output).length, 0);
checks += 5;
console.log(`RESULT PASS ${checks} Native Go expression pilot checks on ${process.platform}`);
