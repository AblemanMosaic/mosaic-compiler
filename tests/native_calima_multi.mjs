// Bounded Calima functions composed from the compiler-owned Native stage.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import * as Calima from "../calima/calima.mjs";
import {compilerEngine, nativeHostTarget} from "../tools/compiler-engine.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const host = nativeHostTarget();
if (!host) throw new Error("multi-function Native Calima needs Windows or Linux");
const cross = host === "win64" ? "linux" : "win64";
const W = createRequire(import.meta.url)("../wasm/sh2-wasm-f64-strict.js");
const work = path.join(root, "build/native-calima-multi", process.platform);
fs.mkdirSync(work, {recursive: true});
const invoke = (source, output, mode = "native") => {
  const command = process.platform === "win32" ? "powershell.exe" : "bash";
  const args = process.platform === "win32" ?
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(root, "native/build-calima.ps1"),
      "-Source", source, "-Output", output, "-Mode", mode] :
    [path.join(root, "native/build-calima.sh"), source, output,
      ...(mode === "native" ? [] : ["--" + (mode === "linux" ? "native" : mode)])];
  const result = spawnSync(command, args, {cwd: root, windowsHide: true, maxBuffer: 1 << 20});
  if (result.error) throw result.error;
  return result;
};
const expectCompiled = (target, tessera) => {
  const engine = compilerEngine(root, target, "hosted");
  try {
    const result = engine.run(Buffer.from(tessera));
    assert.equal(result.halt, 0);
    return Buffer.from(result.output);
  } finally { engine.dispose(); }
};
const examples = [
  ["helper-first", "function helper(x: u64) -> u64:\n    effects none\n    return x + 1\n\n" +
    "function main(y: u64) -> u64:\n    effects none\n    return y * 2\n", 14n],
  ["main-first", "function main(x: u64) -> u64:\n    effects none\n    var total: u64 = x + 1\n    return total\n\n" +
    "function spare(y: i32) -> i32:\n    effects none\n    return y * 2\n", 8n],
  ["last-entry", "function first(x: u64) -> u64:\n    effects none\n    return x + 1\n\n" +
    "function scale(y: u64) -> u64:\n    effects none\n    return y * 3\n", 21n],
  ["shared-array-name", "function helper(x: u64) -> u64:\n    effects none\n" +
    "    var values: u64[2] = [x, x + 1]\n    return values[1]\n\n" +
    "function main(y: u64) -> u64:\n    effects none\n" +
    "    var values: u64[2] = [y, y * 2]\n    return values[1]\n", 14n],
  ["spaced-array-declaration", "function helper(x: u64) -> u64:\n    effects none\n" +
    "    var  values : u64 [ 2 ]= [x, x + 1]\n    return values[1]\n\n" +
    "function main(y: u64) -> u64:\n    effects none\n    return helper(y)\n", 8n],
  ["spaced-header-effects", "function  helper ( x :u64 ) -> u64 :\n    effects   none\n" +
    "    return x + 1\n\nfunction main ( y : u64 ) ->u64 :\n" +
    "    effects  none\n    return helper(y)\n", 8n],
  ["two-digit-arena", "function helper(x: u64) -> u64:\n    effects none\n" +
    Array.from({length: 9}, (_, i) => `    var a${i + 1}: u64[1] = [x]\n`).join("") +
    "    return x\n\nfunction main(y: u64) -> u64:\n    effects none\n" +
    "    var values: u64[2] = [y, y * 2]\n    return values[1]\n", 14n],
  ["call", "function helper(x: u64) -> u64:\n    effects none\n    return x + 1\n\n" +
    "function main(y: u64) -> u64:\n    effects none\n    return helper(y)\n", 8n],
  ["nested-call", "function helper(x: u64) -> u64:\n    effects none\n    return x + 1\n\n" +
    "function main(y: u64) -> u64:\n    effects none\n    return helper(helper(y))\n", 9n],
  ["nested-call-48", "function helper(x: u64) -> u64:\n    effects none\n    return x\n\n" +
    "function main(y: u64) -> u64:\n    effects none\n    return " +
    "helper(".repeat(48) + "y" + ")".repeat(48) + "\n", 7n],
  ["two-args", "function helper(x: u64, z: u64) -> u64:\n    effects none\n    return x + z\n\n" +
    "function main(y: u64) -> u64:\n    effects none\n    return helper(y, 2)\n", 9n],
  ["call-with-array", "function helper(x: u64) -> u64:\n    effects none\n" +
    "    var values: u64[2] = [x, x + 1]\n    return values[1]\n\n" +
    "function main(y: u64) -> u64:\n    effects none\n    return helper(y) * 2\n", 16n],
  ["float-call", "function helper(x: u64, z: f64) -> f64:\n    effects none\n" +
    "    return f64(x) + z\n\nfunction main(y: u64) -> f64:\n    effects none\n" +
    "    return helper(y, 1.0)\n", 0x4020000000000000n],
  ["three-call", "function inc(x: u64) -> u64:\n    effects none\n    return x + 1\n\n" +
    "function mix(y: u64) -> u64:\n    effects none\n    return inc(y) * 2\n\n" +
    "function main(z: u64) -> u64:\n    effects none\n    return mix(z) + inc(z)\n", 24n],
  ["entry-middle", "function seed(x: u64) -> u64:\n    effects none\n    return x + 2\n\n" +
    "function main(y: u64) -> u64:\n    effects none\n    return seed(y) * 3\n\n" +
    "function spare(z: u64) -> u64:\n    effects none\n    return seed(z) + 1\n", 27n],
  ["four-array", "function base(x: u64) -> u64:\n    effects none\n" +
    "    var a: u64[2] = [x, x + 1]\n    return a[1]\n\n" +
    "function middle(y: u64) -> u64:\n    effects none\n" +
    "    var a: u64[2] = [y, y + 2]\n    return base(a[1])\n\n" +
    "function up(z: u64) -> u64:\n    effects none\n    return middle(z) + base(z)\n\n" +
    "function main(q: u64) -> u64:\n    effects none\n    return up(q)\n", 18n],
  ["commented-call", "# leading comment with main(7)\n\nfunction helper(x: u64) -> u64: # header\n" +
    "    effects none # effects\n    return x + 1 # body\n\n" +
    "# between functions with helper(7)\nfunction main(y: u64) -> u64:\n" +
     "    effects none\n    return helper(y) # final\n", 8n],
  ["boolean-call", "function helper(x: u64) -> u64:\n    effects none\n    return x + 1\n\n" +
    "function main(y: u64) -> u64:\n    effects none\n" +
    "    if (helper(y) > y + 0) == (not (y > 10)):\n" +
    "        return 1\n    else:\n        return 0\n", 1n]
];
const effectExamples = [
  ["input-call", "function first() -> u64:\n    effects input 8\n" +
    "    return input[0] + length(input)\n\nfunction main() -> u64:\n" +
    "    effects input 8\n    return first() + input[1]\n", Buffer.from([7, 8]),
    Buffer.from([17, 0, 0, 0, 0, 0, 0, 0])],
  ["output-call", "function emit(n: u64) -> u64:\n    effects output 4\n" +
    "    output[0] = n\n    return 1\n\nfunction main(n: u64) -> u64:\n" +
    "    effects output 4\n    return emit(n)\n", Buffer.from([7, 0, 0, 0, 0, 0, 0, 0]),
    Buffer.from([7])],
  ["mixed-call", "function copy() -> u64:\n    effects input 8 output 8\n" +
    "    output[0] = input[0]\n    return 1\n\nfunction main() -> u64:\n" +
    "    effects input 8 output 8\n    return copy()\n", Buffer.from([7]), Buffer.from([7])],
  ["spaced-mixed-call", "function copy ( )->u64 :\n    effects  input   8output 8\n" +
    "    output[0] = input[0]\n    return 1\n\nfunction main ( ) -> u64 :\n" +
    "    effects  input  8   output   8\n    return copy()\n", Buffer.from([7]), Buffer.from([7])],
  ["crlf-call", ("function helper() -> u64:\n    effects input 8\n" +
    "    return input[0]\n\nfunction main() -> u64:\n    effects input 8\n" +
    "    return helper() + 1").replaceAll("\n", "\r\n"), Buffer.from([7]),
    Buffer.from([8, 0, 0, 0, 0, 0, 0, 0])]
];
let checks = 0;
for (const name of ["base64_bytes", "clamp", "lcm", "main_entry", "primes"]) {
  const source = path.join(root, "calima/examples", name + ".calima");
  const lower = path.join(work, "public-" + name + ".hlir");
  const result = invoke(source, lower, "lower");
  assert.equal(result.status, 0, result.stderr.toString());
  assert.equal(fs.readFileSync(lower, "utf8"),
    Calima.toTessera(Calima.parse(fs.readFileSync(source, "utf8"))));
  checks += 2;
}
for (const [name, sourceText, value] of examples) {
  const source = path.join(work, name + ".calima");
  fs.writeFileSync(source, sourceText);
  const expectedMap = Calima.toTesseraWithMap(Calima.parse(sourceText));
  const expected = expectedMap.tessera;
  const lower = path.join(work, name + ".hlir");
  const lowered = invoke(source, lower, "lower");
  assert.equal(lowered.status, 0, lowered.stderr.toString());
  assert.equal(fs.readFileSync(lower, "utf8"), expected);
  checks += 2;
  const check = invoke(source, path.join(work, name + ".check"), "check");
  assert.equal(check.status, 0, check.stderr.toString());
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(work, name + ".check.map.json"), "utf8")),
    {schema: "mosaic.calima-native-map.v1", lineMap: expectedMap.lineMap});
  checks += 2;
  const product = path.join(work, name + (process.platform === "win32" ? ".exe" : ""));
  const built = invoke(source, product);
  assert.equal(built.status, 0, built.stderr.toString());
  assert.deepEqual(fs.readFileSync(product), expectCompiled(host, expected));
  assert.deepEqual(JSON.parse(fs.readFileSync(product + ".map.json", "utf8")),
    {schema: "mosaic.calima-native-map.v1", lineMap: expectedMap.lineMap});
  checks += 3;
  const input = Buffer.alloc(8);
  input.writeBigUInt64LE(7n);
  const ran = spawnSync(product, [], {input});
  assert.equal(ran.status, 0, ran.stderr.toString());
  assert.equal(ran.stdout.readBigUInt64LE(0), value);
  checks += 2;
  const wasm = path.join(work, name + ".wasm");
  const webBuilt = invoke(source, wasm, "wasm");
  assert.equal(webBuilt.status, 0, webBuilt.stderr.toString());
  assert.deepEqual(fs.readFileSync(wasm), Buffer.from(W.compile(expected).bytes));
  checks += 2;
  const crossFile = path.join(work, name + "." + cross);
  const crossBuilt = invoke(source, crossFile, cross);
  assert.equal(crossBuilt.status, 0, crossBuilt.stderr.toString());
  assert.deepEqual(fs.readFileSync(crossFile), expectCompiled(cross, expected));
  checks += 2;
}
for (const [name, sourceText, input, output] of effectExamples) {
  const source = path.join(work, name + ".calima");
  fs.writeFileSync(source, sourceText);
  const expectedMap = Calima.toTesseraWithMap(Calima.parse(sourceText));
  const expected = expectedMap.tessera;
  const lower = path.join(work, name + ".hlir");
  const lowered = invoke(source, lower, "lower");
  assert.equal(lowered.status, 0, lowered.stderr.toString());
  assert.equal(fs.readFileSync(lower, "utf8"), expected);
  checks += 2;
  const check = invoke(source, path.join(work, name + ".check"), "check");
  assert.equal(check.status, 0, check.stderr.toString());
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(work, name + ".check.map.json"), "utf8")),
    {schema: "mosaic.calima-native-map.v1", lineMap: expectedMap.lineMap});
  checks += 2;
  const product = path.join(work, name + (process.platform === "win32" ? ".exe" : ""));
  const built = invoke(source, product);
  assert.equal(built.status, 0, built.stderr.toString());
  assert.deepEqual(fs.readFileSync(product), expectCompiled(host, expected));
  assert.deepEqual(JSON.parse(fs.readFileSync(product + ".map.json", "utf8")),
    {schema: "mosaic.calima-native-map.v1", lineMap: expectedMap.lineMap});
  checks += 3;
  const ran = spawnSync(product, [], {input});
  assert.equal(ran.status, 0, ran.stderr.toString());
  assert.deepEqual(ran.stdout, output);
  assert.deepEqual(ran.stdout, Buffer.from(W.instantiate(W.compile(expected)).run(input).output));
  checks += 3;
  const wasm = path.join(work, name + ".wasm");
  const webBuilt = invoke(source, wasm, "wasm");
  assert.equal(webBuilt.status, 0, webBuilt.stderr.toString());
  assert.deepEqual(fs.readFileSync(wasm), Buffer.from(W.compile(expected).bytes));
  checks += 2;
  const crossFile = path.join(work, name + "." + cross);
  const crossBuilt = invoke(source, crossFile, cross);
  assert.equal(crossBuilt.status, 0, crossBuilt.stderr.toString());
  assert.deepEqual(fs.readFileSync(crossFile), expectCompiled(cross, expected));
  checks += 2;
}
for (const example of [examples[0], examples[3], examples[4], ...examples.slice(5), ...effectExamples]) {
  const [name, mapSource] = example;
  const mapTessera = Calima.toTessera(Calima.parse(mapSource));
  const generatedExpressions = new Set(W.compile(mapTessera).sourceMapFine
    .filter(item => item.kind === "expression").map(item => item.source));
  const sourceStarts = [0];
  for (let i = 0; i < mapSource.length; i++) if (mapSource[i] === "\n") sourceStarts.push(i + 1);
  const sourceAnchors = new Set();
  const visit = value => {
    if (!value || typeof value !== "object") return;
    if (Number.isInteger(value.line) && Number.isInteger(value.column))
      sourceAnchors.add(sourceStarts[value.line - 1] + value.column - 1);
    for (const child of Object.values(value)) {
      if (Array.isArray(child)) child.forEach(visit);
      else visit(child);
    }
  };
  visit(Calima.parse(mapSource));
  for (const [mode, header, fieldCount] of [["exprmap", "MCEXPR01", 2], ["exprspans", "MCEXPR02", 4]]) {
    const output = path.join(work, name + "." + mode);
    const result = invoke(path.join(work, name + ".calima"), output, mode);
    assert.equal(result.status, 0, result.stderr.toString());
    const rows = fs.readFileSync(output, "utf8").trimEnd().split("\n");
    assert.equal(rows.shift(), header);
    assert.ok(rows.length >= (effectExamples.includes(example) ? 1 : 5));
    let second = 0;
    for (const row of rows) {
      const values = row.split(",").map(Number);
      assert.equal(values.length, fieldCount);
      assert.ok(generatedExpressions.has(values[0]));
      assert.ok(sourceAnchors.has(values[1]));
      if (values[1] >= /^function +main/m.exec(mapSource)?.index) second++;
      if (fieldCount === 4) assert.ok(0 <= values[2] && values[2] <= values[1] &&
        values[1] < values[3] && values[3] <= mapSource.length);
    }
    assert.ok(second >= (effectExamples.includes(example) ? 1 : 2));
    checks += 5;
  }
}
const cliSource = path.join(work, "helper-first.calima");
const explainOutput = path.join(work, "explain-unused");
for (const file of [explainOutput, explainOutput + ".map.json"]) fs.rmSync(file, {force: true});
const directExplain = invoke(cliSource, explainOutput, "explain");
assert.equal(directExplain.status, 0, directExplain.stderr.toString());
assert.match(directExplain.stdout.toString(), /Native Calima accepted/);
assert.equal(fs.existsSync(explainOutput), false);
assert.equal(fs.existsSync(explainOutput + ".map.json"), false);
checks += 4;
const cliCommand = process.platform === "win32" ? "powershell.exe" : "bash";
const cliScript = path.join(root, process.platform === "win32" ? "native/mosaic.ps1" : "native/mosaic.sh");
const cliArgs = (action, source = cliSource) => process.platform === "win32" ?
  ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", cliScript, action, source] :
  [cliScript, action, source];
for (const action of ["check", "inspect", "explain"]) {
  const result = spawnSync(cliCommand, cliArgs(action), {cwd: root, windowsHide: true, maxBuffer: 1 << 20});
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr.toString());
  if (action === "inspect") {
    assert.match(result.stdout.toString(), /fn\t7\t5\t1\t/);
    assert.match(result.stdout.toString(), /expression\t9\t7\t/);
  }
  if (action === "explain") {
    assert.match(result.stdout.toString(), /Native Calima accepted/);
  }
  checks++;
}
const badExplainSource = path.join(work, "bad-explain.calima");
fs.writeFileSync(badExplainSource, fs.readFileSync(cliSource, "utf8")
  .replace("function main(", "function helper("));
const badExplain = spawnSync(cliCommand, cliArgs("explain", badExplainSource),
  {cwd: root, windowsHide: true, maxBuffer: 1 << 20});
assert.notEqual(badExplain.status, 0);
assert.match(badExplain.stderr.toString(),
  /\{"schema":"mosaic\.calima-native-diagnostic\.v1","code":4,"line":5,"column":1\}/);
checks += 2;
const spacedDuplicateSource = path.join(work, "spaced-duplicate.calima");
fs.writeFileSync(spacedDuplicateSource, fs.readFileSync(cliSource, "utf8")
  .replace("function main(", "function   helper ("));
const spacedDuplicate = spawnSync(cliCommand, cliArgs("explain", spacedDuplicateSource),
  {cwd: root, windowsHide: true, maxBuffer: 1 << 20});
assert.notEqual(spacedDuplicate.status, 0);
assert.match(spacedDuplicate.stderr.toString(),
  /\{"schema":"mosaic\.calima-native-diagnostic\.v1","code":4,"line":5,"column":1\}/);
checks += 2;
const locatedExplainSource = path.join(work, "located-explain.calima");
fs.writeFileSync(locatedExplainSource, [
  "function helper(x: u64) -> u64:",
  "    effects none",
  "    return x + 1",
  "",
  "function main(y: u64) -> u64:",
  "    effects none",
  "    return missing",
  ""
].join("\r\n"));
const locatedExplain = spawnSync(cliCommand, cliArgs("explain", locatedExplainSource),
  {cwd: root, windowsHide: true, maxBuffer: 1 << 20});
assert.notEqual(locatedExplain.status, 0);
assert.match(locatedExplain.stderr.toString(),
  /\{"schema":"mosaic\.calima-native-diagnostic\.v1","code":6,"line":7,"column":12\}/);
checks += 2;
const beforeCallSource = path.join(work, "before-call-explain.calima");
fs.writeFileSync(beforeCallSource, [
  "function helper(x: u64) -> u64:",
  "    effects none",
  "    return x + 1",
  "",
  "function main(y: u64) -> u64:",
  "    effects none",
  "    var result: u64 = missing",
  "    return helper(y)",
  ""
].join("\r\n"));
const beforeCallExplain = spawnSync(cliCommand, cliArgs("explain", beforeCallSource),
  {cwd: root, windowsHide: true, maxBuffer: 1 << 20});
assert.notEqual(beforeCallExplain.status, 0);
assert.match(beforeCallExplain.stderr.toString(),
  /\{"schema":"mosaic\.calima-native-diagnostic\.v1","code":6,"line":7,"column":23\}/);
checks += 2;
const afterCallSource = path.join(work, "after-call-explain.calima");
fs.writeFileSync(afterCallSource, [
  "function helper(x: u64) -> u64:",
  "    effects none",
  "    return x + 1",
  "",
  "function main(y: u64) -> u64:",
  "    effects none",
  "    var result: u64 = helper(y)",
  "    return missing",
  ""
].join("\r\n"));
const afterCallExplain = spawnSync(cliCommand, cliArgs("explain", afterCallSource),
  {cwd: root, windowsHide: true, maxBuffer: 1 << 20});
assert.notEqual(afterCallExplain.status, 0);
assert.match(afterCallExplain.stderr.toString(),
  /\{"schema":"mosaic\.calima-native-diagnostic\.v1","code":6,"line":8,"column":12\}/);
checks += 2;
const badCallSource = path.join(work, "bad-call-explain.calima");
fs.writeFileSync(badCallSource, [
  "function helper(x: u64) -> u64:",
  "    effects none",
  "    return x + 1",
  "",
  "function main(y: u64) -> u64:",
  "    effects none",
  "    return helper(y, y)",
  ""
].join("\r\n"));
const badCallExplain = spawnSync(cliCommand, cliArgs("explain", badCallSource),
  {cwd: root, windowsHide: true, maxBuffer: 1 << 20});
assert.notEqual(badCallExplain.status, 0);
assert.match(badCallExplain.stderr.toString(),
  /\{"schema":"mosaic\.calima-native-diagnostic\.v1","code":5,"line":7,"column":12\}/);
checks += 2;
const longCommentExplainSource = path.join(work, "long-comment-explain.calima");
fs.writeFileSync(longCommentExplainSource, fs.readFileSync(cliSource, "utf8") +
  "#" + "x".repeat(4096));
const longCommentExplain = spawnSync(cliCommand, cliArgs("explain", longCommentExplainSource),
  {cwd: root, windowsHide: true, maxBuffer: 1 << 20});
assert.equal(longCommentExplain.status, 0, longCommentExplain.stderr.toString());
assert.match(longCommentExplain.stdout.toString(), /Native Calima accepted/);
checks += 2;
const excessiveFile = path.join(work, "excessive-file.calima");
fs.writeFileSync(excessiveFile, fs.readFileSync(cliSource, "utf8") +
  "#" + "x".repeat(65536));
const excessiveExplain = spawnSync(cliCommand, cliArgs("explain", excessiveFile),
  {cwd: root, windowsHide: true, maxBuffer: 1 << 20});
assert.equal(excessiveExplain.status, 1);
assert.deepEqual(JSON.parse(excessiveExplain.stderr),
  {schema:"mosaic.calima-native-diagnostic.v1", code:1, line:1, column:1});
checks += 2;
const spanArgs = cliArgs("inspect");
spanArgs.push(process.platform === "win32" ? "-Spans" : "--spans");
const spans = spawnSync(cliCommand, spanArgs, {cwd: root, windowsHide: true, maxBuffer: 1 << 20});
assert.equal(spans.status, 0, spans.stderr.toString());
assert.match(spans.stdout.toString(), /expression\t9\t7\t14\t7\t12\t7\t17\t/);
checks++;
const webArgs = cliArgs("inspect");
webArgs.push(process.platform === "win32" ? "-Target" : "--target", "wasm",
  process.platform === "win32" ? "-Spans" : "--spans");
const webMap = spawnSync(cliCommand, webArgs, {cwd: root, windowsHide: true, maxBuffer: 1 << 20});
assert.equal(webMap.status, 0, webMap.stderr.toString());
assert.match(webMap.stdout.toString(), /expression\t9\t7\t14\t7\t12\t7\t17\t/);
checks++;
const refused = [
  ["forward-call", "function main(y: u64) -> u64:\n    effects none\n    return helper(y)\n\n" +
    "function helper(x: u64) -> u64:\n    effects none\n    return x + 1\n"],
  ["wrong-arity", "function helper(x: u64) -> u64:\n    effects none\n    return x\n\n" +
    "function main(y: u64) -> u64:\n    effects none\n    return helper(y, 1)\n"],
  ["wrong-type", "function helper(x: f64) -> f64:\n    effects none\n    return x\n\n" +
    "function main(y: u64) -> u64:\n    effects none\n    return helper(y)\n"],
  ["nonascii-comment", "function helper(x: u64) -> u64:\n    effects none\n    return x # \u00e9\n\n" +
    "function main(y: u64) -> u64:\n    effects none\n    return y\n"],
  ["stream", "function helper() -> u64:\n    effects input 8\n    return 1\n\n" +
    "function main(y: u64) -> u64:\n    effects none\n    return y\n"],
  ["caller-missing-effect", "function helper() -> u64:\n    effects input 8\n" +
    "    return input[0]\n\nfunction middle() -> u64:\n    effects none\n" +
    "    return helper()\n\nfunction main() -> u64:\n    effects input 8\n" +
    "    return middle()\n"],
  ["input-bounds", "function helper() -> u64:\n    effects input 8\n" +
    "    return input[0]\n\nfunction main() -> u64:\n    effects input 4\n" +
    "    return helper()\n"],
  ["output-bounds", "function helper() -> u64:\n    effects output 4\n" +
    "    output[0] = 1\n    return 1\n\nfunction main() -> u64:\n" +
    "    effects output 8\n    return helper()\n"],
  ["entry-missing-output", "function helper() -> u64:\n    effects output 4\n" +
    "    output[0] = 1\n    return 1\n\nfunction main() -> u64:\n" +
    "    effects none\n    return 0\n"],
  ["duplicate", "function main(x: u64) -> u64:\n    effects none\n    return x\n\n" +
    "function main(y: u64) -> u64:\n    effects none\n    return y\n"],
];
for (const [name, sourceText] of refused) {
  const source = path.join(work, name + ".calima");
  const output = path.join(work, name + ".bin");
  fs.writeFileSync(source, sourceText);
  if (fs.existsSync(output)) fs.unlinkSync(output);
  const result = invoke(source, output);
  assert.notEqual(result.status, 0, name);
  assert.equal(fs.existsSync(output), false);
  checks += 2;
}
const boundSource = Array.from({length: 16}, (_, i) =>
  `function step${i}(x: u64) -> u64:\n    effects none\n    return ${i ? `step${i - 1}(x)` : 'x'} + 1\n`)
  .concat('function main(x: u64) -> u64:\n    effects none\n    return step15(x)\n').join('\n');
const boundFile = path.join(work, 'seventeen.calima');
fs.writeFileSync(boundFile, boundSource);
const boundExpected = Calima.toTessera(Calima.parse(boundSource));
const boundLower = path.join(work, 'seventeen.hlir');
const boundLowered = invoke(boundFile, boundLower, 'lower');
assert.equal(boundLowered.status, 0, boundLowered.stderr.toString());
assert.equal(fs.readFileSync(boundLower, 'utf8'), boundExpected);
checks += 2;
const boundProduct = path.join(work, process.platform === 'win32' ? 'seventeen.exe' : 'seventeen');
const boundBuilt = invoke(boundFile, boundProduct);
assert.equal(boundBuilt.status, 0, boundBuilt.stderr.toString());
const boundInput = Buffer.alloc(8);
boundInput.writeBigUInt64LE(7n);
const boundRun = spawnSync(boundProduct, [], {input: boundInput});
assert.equal(boundRun.status, 0, boundRun.stderr.toString());
assert.equal(boundRun.stdout.readBigUInt64LE(), 23n);
checks += 2;
const fanNames = Array.from({length: 20}, (_, i) => `leaf${i}`);
const fanSource = fanNames.map((name, i) =>
  `function ${name}() -> u64:\n    effects none\n    return ${i}\n`).join("") +
  "function main() -> u64:\n    effects none\n    return " +
  fanNames.map(name => `${name}()`).join(" + ") + "\n";
const fanFile = path.join(work, "fanout.calima");
fs.writeFileSync(fanFile, fanSource);
const fanExpected = Calima.toTessera(Calima.parse(fanSource));
const fanLower = path.join(work, "fanout.hlir");
const fanLowered = invoke(fanFile, fanLower, "lower");
assert.equal(fanLowered.status, 0, fanLowered.stderr.toString());
assert.equal(fs.readFileSync(fanLower, "utf8"), fanExpected);
const fanProduct = path.join(work, process.platform === "win32" ?
  "fanout.exe" : "fanout");
const fanBuilt = invoke(fanFile, fanProduct);
assert.equal(fanBuilt.status, 0, fanBuilt.stderr.toString());
const fanRun = spawnSync(fanProduct, [], {input: Buffer.alloc(0)});
assert.equal(fanRun.status, 0, fanRun.stderr.toString());
assert.equal(fanRun.stdout.readBigUInt64LE(), 190n);
checks += 5;
const largeHelpers = Array.from({length: 10}, (_, i) =>
  `function step${i}(x: u64) -> u64:\n    effects none\n` +
  Array.from({length: 16}, (_, j) =>
    `    var v${j}: u64 = ${j === 0 ? "x" : `v${j - 1}`} + 1\n`).join("") +
  `    return ${i === 0 ? "v15" : `step${i - 1}(v15)`}\n\n`).join("");
const largeSource = largeHelpers +
  "function main(x: u64) -> u64:\n    effects none\n    return step9(x)\n";
assert.ok(Buffer.byteLength(largeSource) > 4096);
assert.ok(Buffer.byteLength(largeSource) <= 65536);
const largeFile = path.join(work, "large-composition.calima");
fs.writeFileSync(largeFile, largeSource);
const largeExpected = Calima.toTessera(Calima.parse(largeSource));
const largeLower = path.join(work, "large-composition.hlir");
const largeLowered = invoke(largeFile, largeLower, "lower");
assert.equal(largeLowered.status, 0, largeLowered.stderr.toString());
assert.equal(fs.readFileSync(largeLower, "utf8"), largeExpected);
const largeProduct = path.join(work, process.platform === "win32" ?
  "large-composition.exe" : "large-composition");
const largeBuilt = invoke(largeFile, largeProduct);
assert.equal(largeBuilt.status, 0, largeBuilt.stderr.toString());
const largeInput = Buffer.alloc(8);
largeInput.writeBigUInt64LE(7n);
const largeRun = spawnSync(largeProduct, [], {input: largeInput});
assert.equal(largeRun.status, 0, largeRun.stderr.toString());
assert.equal(largeRun.stdout.readBigUInt64LE(), 167n);
const largeSpans = path.join(work, "large-composition.exprspans");
const largeMapped = invoke(largeFile, largeSpans, "exprspans");
assert.equal(largeMapped.status, 0, largeMapped.stderr.toString());
const mainCall = largeSource.lastIndexOf("step9(x)");
assert.ok(mainCall > 4096 && fs.readFileSync(largeSpans, "utf8").trimEnd()
  .split("\n").slice(1).some(row => {
    const [, source, start, end] = row.split(",").map(Number);
    return source === mainCall && start === mainCall && end === mainCall + 8;
  }));
checks += 9;
const wideSource = "function helper() -> u64:\n    effects none\n" +
  "    var values: u64[1700] = [" + Array(1700).fill("1").join(", ") +
  "]\n    return values[0]\n\nfunction main() -> u64:\n" +
  "    effects none\n    return helper()\n";
const wideExpected = Calima.toTessera(Calima.parse(wideSource));
assert.ok(Buffer.byteLength(wideSource) < 65536);
assert.ok(Buffer.byteLength(wideExpected) > 65536);
assert.ok(Buffer.byteLength(wideExpected) <= 262144);
const wideFile = path.join(work, "wide-composition.calima");
const wideLower = path.join(work, "wide-composition.hlir");
const wideProduct = path.join(work, process.platform === "win32" ?
  "wide-composition.exe" : "wide-composition");
fs.writeFileSync(wideFile, wideSource);
const wideLowered = invoke(wideFile, wideLower, "lower");
assert.equal(wideLowered.status, 0, wideLowered.stderr.toString());
assert.equal(fs.readFileSync(wideLower, "utf8"), wideExpected);
const wideBuilt = invoke(wideFile, wideProduct);
assert.equal(wideBuilt.status, 0, wideBuilt.stderr.toString());
assert.deepEqual(fs.readFileSync(wideProduct), expectCompiled(host, wideExpected));
const wideRun = spawnSync(wideProduct, [], {input: Buffer.alloc(0)});
assert.equal(wideRun.status, 0, wideRun.stderr.toString());
assert.equal(wideRun.stdout.readBigUInt64LE(), 1n);
checks += 9;
const tooWideSource = Array.from({length: 4}, (_, i) =>
  `function values${i}() -> u64:\n    effects none\n` +
  "    var values: u64[1700] = [" + Array(1700).fill("1").join(", ") +
  "]\n    return values[0]\n\n").join("") +
  "function main() -> u64:\n    effects none\n    return 1\n";
const tooWideExpected = Calima.toTessera(Calima.parse(tooWideSource));
assert.ok(Buffer.byteLength(tooWideExpected) > 262144);
const tooWideFile = path.join(work, "too-wide-composition.calima");
fs.writeFileSync(tooWideFile, tooWideSource);
// Up to r044 a joined text of this size was refused.
const tooWideLower = path.join(work, "too-wide-composition.hlir");
const tooWideLowered = invoke(tooWideFile, tooWideLower, "lower");
assert.equal(tooWideLowered.status, 0, tooWideLowered.stderr.toString());
assert.equal(fs.readFileSync(tooWideLower, "utf8"), tooWideExpected);
const tooWideProduct = path.join(work, process.platform === "win32" ?
  "too-wide-composition.exe" : "too-wide-composition");
const tooWideBuilt = invoke(tooWideFile, tooWideProduct);
assert.equal(tooWideBuilt.status, 0, tooWideBuilt.stderr.toString());
const tooWideRun = spawnSync(tooWideProduct, [], {input: Buffer.alloc(0)});
assert.equal(tooWideRun.status, 0, tooWideRun.stderr.toString());
assert.equal(tooWideRun.stdout.readBigUInt64LE(), 1n);
checks += 6;
const nearSource = Array.from({length: 16}, (_, i) =>
  `function ${i === 15 ? "main" : `pad${i}`}() -> u64:\n` +
  `    effects none\n    return ${i === 15 ? 7 : 0}\n` +
  `#${"x".repeat(3700)}\n`).join("");
assert.ok(Buffer.byteLength(nearSource) > 60000);
assert.ok(Buffer.byteLength(nearSource) <= 65536);
const nearFile = path.join(work, "near-file-limit.calima");
fs.writeFileSync(nearFile, nearSource);
const nearExpected = Calima.toTessera(Calima.parse(nearSource));
const nearLower = path.join(work, "near-file-limit.hlir");
const nearLowered = invoke(nearFile, nearLower, "lower");
assert.equal(nearLowered.status, 0, nearLowered.stderr.toString());
assert.equal(fs.readFileSync(nearLower, "utf8"), nearExpected);
const nearProduct = path.join(work, process.platform === "win32" ?
  "near-file-limit.exe" : "near-file-limit");
const nearBuilt = invoke(nearFile, nearProduct);
assert.equal(nearBuilt.status, 0, nearBuilt.stderr.toString());
const nearRun = spawnSync(nearProduct, [], {input: Buffer.alloc(0)});
assert.equal(nearRun.status, 0, nearRun.stderr.toString());
assert.equal(nearRun.stdout.readBigUInt64LE(), 7n);
checks += 7;
console.log(`RESULT PASS ${checks} bounded multi-function Native Calima checks on ${process.platform}`);
