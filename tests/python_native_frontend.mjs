// Canonical restricted Python view through Tessera-authored Python and Calima stages.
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
if (!host) throw new Error("Native Python profile pilot needs Windows or Linux");
const build = (target, source) => {
  const engine = compilerEngine(root, target, "compare");
  try { return engine.run(Buffer.from(source)); }
  finally { engine.dispose(); }
};
const frontend = fs.readFileSync(path.join(root, "native/python_profile_frontend.hlir"));
const calimaFrontend = fs.readFileSync(path.join(root, "native/calima_pilot.hlir"));
const frontBuild = build(host, frontend);
const calimaBuild = build(host, calimaFrontend);
assert.equal(frontBuild.halt, 0);
assert.equal(calimaBuild.halt, 0);
const ext = process.platform === "win32" ? ".exe" : "";
const dir = path.join(root, "build/native-python-pilot", process.platform);
fs.mkdirSync(dir, {recursive: true});
const frontExe = path.join(dir, "frontend" + ext);
const calimaExe = path.join(dir, "calima" + ext);
fs.writeFileSync(frontExe, frontBuild.output);
fs.writeFileSync(calimaExe, calimaBuild.output);
if (process.platform !== "win32") {
  fs.chmodSync(frontExe, 0o755);
  fs.chmodSync(calimaExe, 0o755);
}
const webBuild = W.compile(frontend.toString("ascii"));
const wasmBuild = build("wasm", Buffer.concat([Buffer.from("(target wasm)\n"), frontend]));
assert.equal(wasmBuild.halt, 0);
assert.deepEqual(Buffer.from(wasmBuild.output), Buffer.from(webBuild.bytes));
let checks = 4;
let deepCalima = "function deep(x: i32) -> i32:\n    effects none\n";
for (let depth = 0; depth < 15; depth++) {
  deepCalima += " ".repeat(4 + depth * 4) + "if x >= 0:\n";
}
deepCalima += " ".repeat(64) + "return x\n";
for (let depth = 14; depth >= 0; depth--) {
  deepCalima += " ".repeat(4 + depth * 4) + "else:\n" +
    " ".repeat(8 + depth * 4) + "return 0\n";
}
const deepLoopCalima = [
  "function deep_loops(n: i32) -> i32:",
  "    require n >= 0",
  "    require n <= 2",
  "    effects none",
  "    var a: i32 = 0",
  "    var b: i32 = 0",
  "    var c: i32 = 0",
  "    var d: i32 = 0",
  "    var total: i32 = 0",
  "    while a < n limit 2:",
  "        b = 0",
  "        while b < n limit 2:",
  "            c = 0",
  "            while c < n limit 2:",
  "                d = 0",
  "                while d < n limit 2:",
  "                    total = total + 1",
  "                    d = d + 1",
  "                c = c + 1",
  "            b = b + 1",
  "        a = a + 1",
  "    return total",
  ""
].join("\n");
const longCalima = [
  "function many_branches(n: i32) -> i32:",
  ...Array(16).fill("    require n >= -1000"),
  "    effects none",
  ...Array.from({length: 32}, (_, i) => `    var v${i}: i32 = n`),
  ...Array(62).fill("    v0 = n"),
  ...Array.from({length: 10}, () => ["    if n < 0:", "        return 0"]).flat(),
  "    return v0",
].join("\n");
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
const negativeQuotient = "function negative_quotient(x: i32) -> i32:\n" +
  "    effects none\n    return -quotient(x, 3)\n";
const negativeRemainder = "function negative_remainder(x: i32) -> i32:\n" +
  "    effects none\n    return -remainder(x, 3)\n";
assert.ok(longCalima.split("\n").length > 128);
checks++;
const cases = [
  [0, ["10"]], [1, ["9007199254740993"]], [2, ["-17"]], [3, ["2"]],
  [4, ["21"]], [5, ["42", "7"]], [6, ["5", "3"]], [7, ["2"]],
  [8, ["-1"]], [8, ["0"]], [deepCalima, ["1"]], [deepCalima, ["-1"]],
  [deepLoopCalima, ["2"]], [deepLoopCalima, ["0"]],
  [longCalima, ["9"]], [longCalima, ["-1"]],
  [booleanCalima, ["9"]], [booleanCalima, ["-1"]],
  [negativeQuotient, ["8"]], [negativeQuotient, ["-8"]],
  [negativeRemainder, ["8"]], [negativeRemainder, ["-8"]],
];
const python = process.platform === "win32" ? "python" : "python3";
const referenceScript = `import sys
I32 = int
U64 = int
def quotient(a, b):
    return (abs(a) // abs(b)) * (-1 if (a < 0) != (b < 0) else 1)
def remainder(a, b):
    return a - quotient(a, b) * b
exec(sys.stdin.read(), globals())
print(globals()[sys.argv[1]](*map(int, sys.argv[2:])))
`;
for (const [index, args] of cases) {
  const profile = P.parse(typeof index === "number" ? P.SAMPLES[index].src : index, "Calima");
  const source = P.project(profile, "Python");
  const canonical = P.project(profile, "Calima");
  const retained = compileProfile(source, "Python");
  assert.equal(retained.calima, canonical);
  const native = spawnSync(frontExe, [], {input: source});
  assert.equal(native.status, 0);
  assert.equal(native.stdout.toString(), canonical);
  const web = W.instantiate(webBuild).run(Buffer.from(source));
  assert.equal(web.halt, 0);
  assert.equal(Buffer.from(web.output).toString(), canonical);
  const lowered = spawnSync(calimaExe, [], {input: native.stdout});
  assert.equal(lowered.status, 0);
  assert.equal(lowered.stdout.toString(), retained.tessera);
  const product = build(host, lowered.stdout);
  assert.equal(product.halt, 0);
  const file = path.join(dir, "product" + ext);
  fs.writeFileSync(file, product.output);
  if (process.platform !== "win32") fs.chmodSync(file, 0o755);
  const input = Buffer.from(Calima.inputOf(retained.ast, args).input);
  const executed = spawnSync(file, [], {input});
  assert.equal(executed.status, 0);
  assert.equal(executed.stdout.length, 8);
  const actual = retained.program.type === "i32" ?
    executed.stdout.readBigInt64LE(0) : executed.stdout.readBigUInt64LE(0);
  assert.equal(actual.toString(), P.execute(retained.program, args).value);
  const outside = spawnSync(python, ["-c", referenceScript, profile.name, ...args], {input: source});
  assert.equal(outside.status, 0, outside.stderr.toString());
  assert.equal(outside.stdout.toString().trim(), actual.toString());
  checks += 13;
}
const source = P.project(P.parse(P.SAMPLES[4].src, "Calima"), "Python");
const magnitudeSource = P.project(P.parse(P.SAMPLES[2].src, "Calima"), "Python");
const wideSource = P.project(P.parse(P.SAMPLES[1].src, "Calima"), "Python");
const pairSource = P.project(P.parse(P.SAMPLES[5].src, "Calima"), "Python");
const loopSource = P.project(P.parse(P.SAMPLES[0].src, "Calima"), "Python");
const deepPython = P.project(P.parse(deepCalima, "Calima"), "Python");
const falseFriend = P.project(P.parse(booleanCalima, "Calima"), "Python")
  .replace("True and", "Truevalue and");
const preserved = spawnSync(frontExe, [], {input: falseFriend});
assert.equal(preserved.status, 0);
assert.ok(preserved.stdout.toString().includes("Truevalue and"));
assert.equal(spawnSync(calimaExe, [], {input: preserved.stdout}).status, 13);
checks += 3;
for (const changed of ["import os\n" + source,
  source.replace("    return", "    print(x)\n    return"),
  source.replace("I32", "i32"),
  source.replace(") ->", ")->"),
  source.replace("(x * 2)", "(x* 2)"),
  ...["x + x", "(x + x + x)", "--1", "(-1)", "(-(-1))", "(x + (-1))",
    "quotient(x + x, 2)", "((x * 2))"].map(expr => source.replace("(x * 2)", expr)),
  loopSource.replace("(n >= 0)", "n >= 0"),
  loopSource.replace("total: I32 = 0", "total: I32 = (-1)"),
  loopSource.replace("(i < n)", "i < n"),
  loopSource.replace("(i + 1)", "i + 1"),
  magnitudeSource.replace("(n < 0)", "n < 0"),
  source.replace("return (x * 2)", "return  (x * 2)"),
  source.replace("def scale(", "def scale ("),
  source.replace("I32:", "I32 :"),
  pairSource.replace(", b:", ",b:"),
  magnitudeSource.replace("return (-n)", "return (n)"),
  magnitudeSource.replace("if (n < 0)", "if (-n < 0)"),
  wideSource.replace("18446744073709551615", "18446744-73709551615"),
  deepPython.replace(" ".repeat(64) + "return x", " ".repeat(68) + "return x")]) {
  const native = spawnSync(frontExe, [], {input: changed});
  const web = W.instantiate(webBuild).run(Buffer.from(changed));
  assert.equal(native.status, 13);
  assert.equal(native.stdout.length, 0);
  assert.equal(web.halt, 13);
  assert.equal(Buffer.from(web.output).length, 0);
  checks += 4;
}
console.log(`RESULT PASS ${checks} Native Python profile pilot checks on ${process.platform}`);
