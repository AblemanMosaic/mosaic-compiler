// Locate provable scalar call argument type mismatches in Native Calima.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import * as Calima from "../calima/calima.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const work = path.join(root, "build/calima-multi-call-type-diagnostic", process.platform);
fs.mkdirSync(work, {recursive: true});
const invoke = (source, cli = false) => {
  const command = process.platform === "win32" ? "powershell.exe" : "bash";
  const script = path.join(root, process.platform === "win32" ?
    cli ? "native/mosaic.ps1" : "native/build-calima.ps1" :
    cli ? "native/mosaic.sh" : "native/build-calima.sh");
  const args = process.platform === "win32" ?
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script,
      ...(cli ? ["explain", source] :
        ["-Source", source, "-Output", path.join(work, "unused"), "-Mode", "explain"])] :
    [script, ...(cli ? ["explain", source] :
      [source, path.join(work, "unused"), "--explain"])];
  const result = spawnSync(command, args, {cwd: root, windowsHide: true, maxBuffer: 1 << 20});
  if (result.error) throw result.error;
  return result;
};
const arrayArgument = (expected, element, indexType, index) =>
  `function helper(x: ${expected}) -> ${expected}:\n` +
  "    effects none\n    return x\n\n" +
  `function main(index: ${indexType}) -> ${expected}:\n` +
  "    effects none\n" +
  `    var values: ${element}[2] = ${element === "f64" ? "[1.0, 2.0]" : "[1, 2]"}\n` +
  `    return helper(values[${index}])\n`;
const cases = [
  ...["true", "y == 0", "(y < 1) or false", "not (y > 9)", "helper(y != 2)"].map((arg, i) =>
    ["boolean-argument-" + i, "function helper(x: u64) -> u64:\n    effects none\n    return x\n\n" +
      "function main(y: u64) -> u64:\n    effects none\n    return helper(" + arg + ")\n"]),
  ["boolean-branch", "function helper(x: u64) -> u64:\n    effects none\n    return x\n\n" +
    "function main(y: u64) -> u64:\n    effects none\n    if helper(y) == false:\n" +
    "        return 0\n    else:\n        return 1", /Equality types must match/],
  ["integer-to-float", "function helper(x: f64) -> f64:\n    effects none\n    return x\n\n" +
    "function main(y: u64) -> f64:\n    effects none\n    return helper(y)\n"],
  ["float-to-integer", "function helper(x: u64) -> u64:\n    effects none\n    return x\n\n" +
    "function main(y: f64) -> u64:\n    effects none\n    return helper(y)\n"],
  ["second-argument", "function helper(x: u64, z: f64) -> u64:\n    effects none\n    return x\n\n" +
    "function main(y: u64, z: u64) -> u64:\n    effects none\n    return helper(y, z)\n"],
  ["local-name", "function helper(x: f64) -> f64:\n    effects none\n    return x\n\n" +
    "function main() -> f64:\n    effects none\n    var y: u64 = 1\n    return helper(y)\n"],
  ["integer-width", "function helper(x: u8) -> u8:\n    effects none\n    return x\n\n" +
    "function main(y: u64) -> u64:\n    effects none\n    return helper(y)\n", /Mixed integer widths/],
  ["integer-in-float-caller", "function helper(x: u64) -> u64:\n    effects none\n    return x\n\n" +
    "function main() -> f64:\n    effects none\n    return f64(helper(1))\n", /Mixed integer widths/],
  ["integer-literal-to-float", "function helper(x: f64) -> f64:\n    effects none\n    return x\n\n" +
    "function main(y: u64) -> f64:\n    effects none\n    return helper(1)\n"],
  ["float-literal-to-integer", "function helper(x: u64) -> u64:\n    effects none\n    return x\n\n" +
    "function main(y: u64) -> u64:\n    effects none\n    return helper(1.0)\n"],
  ["negative-integer-literal-to-float", "function helper(x: f64) -> f64:\n    effects none\n    return x\n\n" +
    "function main(y: i64) -> f64:\n    effects none\n    return helper(-1)\n"],
  ["negative-float-literal-to-integer", "function helper(x: i64) -> i64:\n    effects none\n    return x\n\n" +
    "function main(y: i64) -> i64:\n    effects none\n    return helper(-1.0)\n"],
  ["exponent-literal-to-integer", "function helper(x: u64) -> u64:\n    effects none\n    return x\n\n" +
    "function main(y: u64) -> u64:\n    effects none\n    return helper(1e3)\n"],
  ["negative-exponent-literal-to-integer", "function helper(x: i64) -> i64:\n    effects none\n    return x\n\n" +
    "function main(y: i64) -> i64:\n    effects none\n    return helper(-2.0e-3)\n"],
  ["grouped-integer-to-float", "function helper(x: f64) -> f64:\n    effects none\n    return x\n\n" +
    "function main(y: u64) -> f64:\n    effects none\n    return helper((y))\n"],
  ["nested-integer-to-float", "function helper(x: f64) -> f64:\n    effects none\n    return x\n\n" +
    "function main(y: u64) -> f64:\n    effects none\n    return helper(((y)))\n"],
  ["grouped-integer-literal-to-float", "function helper(x: f64) -> f64:\n    effects none\n    return x\n\n" +
    "function main(y: u64) -> f64:\n    effects none\n    return helper((1))\n"],
  ["grouped-float-to-integer", "function helper(x: u64) -> u64:\n    effects none\n    return x\n\n" +
    "function main(y: u64, z: f64) -> u64:\n    effects none\n    return helper((z))\n"],
  ["integer-add-to-float", "function helper(x: f64) -> f64:\n    effects none\n    return x\n\n" +
    "function main(y: u64) -> f64:\n    effects none\n    return helper(y + 1)\n"],
  ["integer-mul-to-float", "function helper(x: f64) -> f64:\n    effects none\n    return x\n\n" +
    "function main(y: u64) -> f64:\n    effects none\n    return helper(y * 2)\n"],
  ["float-sub-to-integer", "function helper(x: u64) -> u64:\n    effects none\n    return x\n\n" +
    "function main(y: u64, z: f64) -> u64:\n    effects none\n    return helper(2.0 - z)\n"],
  ["float-div-to-integer", "function helper(x: u64) -> u64:\n    effects none\n    return x\n\n" +
    "function main(y: u64, z: f64) -> u64:\n    effects none\n    return helper(z / 2.0)\n"],
  ["integer-array-to-float", arrayArgument("f64", "u64", "u64", "0")],
  ["float-array-to-integer", arrayArgument("u64", "f64", "u64", "0")],
  ["integer-array-index-name", arrayArgument("f64", "u64", "u64", "index")],
  ["extended-callee-count", Array.from({length: 255}, (_, i) =>
    `function pad${i}() -> u64:\n    effects none\n    return 0\n`).join("") +
    "function helper(x: f64) -> f64:\n    effects none\n    return x\n" +
    "function main() -> f64:\n    effects none\n    var acc: u64 = 0\n" +
    Array.from({length: 255}, (_, i) => `    acc = acc + pad${i}()\n`).join("") +
    "    return helper(acc)\n"],
];
let checks = 0;
for (const [name, sourceText, expectedMessage = /Argument of helper/] of cases) {
  let reference;
  try { Calima.toTessera(Calima.check(Calima.parse(sourceText))); }
  catch (error) { reference = error; }
  assert.equal(reference?.name, "CalimaError", name);
  assert.match(reference.message, expectedMessage);
  checks += 2;
  const source = path.join(work, name + ".calima");
  fs.writeFileSync(source, sourceText);
  const result = invoke(source);
  assert.equal(result.status, 1, `${name}: ${result.stderr}`);
  const records = result.stderr.toString().match(/\{"schema":"mosaic\.calima-native-diagnostic\.v1","code":\d+,"line":\d+,"column":\d+\}/g);
  assert.ok(records?.length, `${name}: ${result.stderr}`);
  assert.deepEqual(JSON.parse(records.at(-1)),
    {schema: "mosaic.calima-native-diagnostic.v1", code: 5,
      line: reference.line, column: reference.column}, name);
  checks += 3;
  if (name === "integer-to-float" || name === "integer-array-to-float" || name === "boolean-branch") {
    const cli = invoke(source, true);
    assert.equal(cli.status, 1, cli.stderr.toString());
    assert.match(cli.stderr.toString(), new RegExp(
      `\\{"schema":"mosaic\\.calima-native-diagnostic\\.v1","code":5,"line":${reference.line},"column":${reference.column}\\}`));
    checks += 2;
  }
}
const invalidIndexText = arrayArgument("f64", "u64", "f64", "index");
let indexReference;
assert.throws(() => Calima.toTessera(Calima.check(Calima.parse(invalidIndexText))), error => {
  indexReference = error;
  return error.name === "CalimaError" && /An index must be u64/.test(error.message);
});
const invalidIndexPath = path.join(work, "invalid-array-index.calima");
fs.writeFileSync(invalidIndexPath, invalidIndexText);
const invalidIndex = invoke(invalidIndexPath);
assert.equal(invalidIndex.status, 1, invalidIndex.stderr.toString());
assert.deepEqual(JSON.parse(invalidIndex.stderr.toString()),
  {schema: "mosaic.calima-native-diagnostic.v1", code: 5,
    line: indexReference.line, column: indexReference.column});
checks += 3;
const compoundText = "function helper(x: f64) -> f64:\n    effects none\n    return x\n\n" +
  "function main(y: u64) -> f64:\n    effects none\n    return helper((y + 1))\n";
const compoundPath = path.join(work, "compound-argument.calima");
fs.writeFileSync(compoundPath, compoundText);
let compoundReference;
try { Calima.toTessera(Calima.check(Calima.parse(compoundText))); }
catch (error) { compoundReference = error; }
assert.equal(compoundReference?.name, "CalimaError");
assert.match(compoundReference.message, /Argument of helper/);
const compound = invoke(compoundPath);
assert.equal(compound.status, 1);
const compoundRecords = compound.stderr.toString().match(/\{"schema":"mosaic\.calima-native-diagnostic\.v1","code":\d+,"line":\d+,"column":\d+\}/g);
assert.deepEqual(JSON.parse(compoundRecords?.at(-1)),
  {schema: "mosaic.calima-native-diagnostic.v1", code: 5,
    line: compoundReference.line, column: compoundReference.column});
const W = createRequire(import.meta.url)("../wasm/sh2-wasm-f64-strict.js");
const diagnosticWeb = W.instantiate(W.compile(fs.readFileSync(
  path.join(root, "native/calima_diagnostic.hlir"), "ascii")));
const caller = compoundText.slice(compoundText.indexOf("function main"));
const metadata = Buffer.from([4, 1, 6, ...Buffer.from("helper"), 6, 0, 1, 6]);
const webRecord = diagnosticWeb.run(Buffer.concat([metadata, Buffer.from(caller)]));
assert.equal(webRecord.halt, 0);
assert.deepEqual(JSON.parse(Buffer.from(webRecord.output).toString()),
  {schema: "mosaic.calima-native-diagnostic.v1", code: 5,
    line: 3, column: compoundReference.column});
checks += 6;
const ambiguousText = compoundText.replace("(y + 1)", "(y + 1 + 2)");
const ambiguousPath = path.join(work, "multi-operator-argument.calima");
fs.writeFileSync(ambiguousPath, ambiguousText);
let ambiguousReference;
try { Calima.toTessera(Calima.check(Calima.parse(ambiguousText))); }
catch (error) { ambiguousReference = error; }
assert.match(ambiguousReference?.message ?? "", /Argument of helper/);
const ambiguous = invoke(ambiguousPath);
assert.equal(ambiguous.status, 1);
const ambiguousRecords = ambiguous.stderr.toString().match(/\{"schema":"mosaic\.calima-native-diagnostic\.v1","code":\d+,"line":\d+,"column":\d+\}/g);
assert.deepEqual(JSON.parse(ambiguousRecords?.at(-1)),
  {schema: "mosaic.calima-native-diagnostic.v1", code: 5,
    line: ambiguousReference.line, column: ambiguousReference.column});
checks += 3;
for (const argument of ["y + 1 + 2", "y * 2 + 3", "y + 1 * 2", "y * 2 * 3",
  "y+1", "y +1", "y+ 1", "y*2+3", "y+1*2"]) {
  const text = compoundText.replace("(y + 1)", argument);
  let reference;
  try { Calima.toTessera(Calima.check(Calima.parse(text))); }
  catch (error) { reference = error; }
  assert.match(reference?.message ?? "", /Argument of helper/, argument);
  const caller = text.slice(text.indexOf("function main"));
  const record = diagnosticWeb.run(Buffer.concat([metadata, Buffer.from(caller)]));
  assert.equal(record.halt, 0, argument);
  assert.deepEqual(JSON.parse(Buffer.from(record.output).toString()),
    {schema: "mosaic.calima-native-diagnostic.v1", code: 5,
      line: 3, column: reference.column}, argument);
  checks += 3;
  if (argument === "y+1") {
    const source = path.join(work, "unspaced-argument.calima");
    fs.writeFileSync(source, text);
    const native = invoke(source);
    assert.equal(native.status, 1, native.stderr.toString());
    assert.match(native.stderr.toString(),
      new RegExp(`\\"code\\":5,\\"line\\":${reference.line},\\"column\\":${reference.column}`));
    checks += 2;
  }
}
const builtinCases = [
  ["f64", "y: u64", "quotient(y, 2)"],
  ["f64", "y: u64", "remainder(y, 2)"],
  ["f64", "y: u64", "quotient(quotient(y, 2), 3)"],
  ["f64", "y: u64", "remainder(quotient(y, 2), 3)"],
  ["f64", "y: u64", "quotient(y, remainder(y, 2))"],
  ["u64", "y: u64", "f64(y)"],
  ["f64", "z: f64, y: u64", "u64(z)"],
  ...["fsqrt", "ffloor", "fceil", "ftrunc", "fround", "fabs", "fsin", "fcos"]
    .map(name => ["u64", "z: f64, y: u64", `${name}(z)`]),
];
for (const [expectedType, parameters, argument] of builtinCases) {
  const sourceText = `function helper(x: ${expectedType}) -> ${expectedType}:\n` +
    `    effects none\n    return x\n\nfunction main(${parameters}) -> ${expectedType}:\n` +
    `    effects none\n    return helper(${argument})\n`;
  let reference;
  try { Calima.toTessera(Calima.check(Calima.parse(sourceText))); }
  catch (error) { reference = error; }
  assert.match(reference?.message ?? "", /Argument of helper/, argument);
  const type = expectedType === "f64" ? [6, 0, 1, 6] : [1, 1, 1, 1];
  const signature = Buffer.from([4, 1, 6, ...Buffer.from("helper"), ...type]);
  const caller = sourceText.slice(sourceText.indexOf("function main"));
  const record = diagnosticWeb.run(Buffer.concat([signature, Buffer.from(caller)]));
  assert.equal(record.halt, 0, argument);
  assert.deepEqual(JSON.parse(Buffer.from(record.output).toString()),
    {schema: "mosaic.calima-native-diagnostic.v1", code: 5,
      line: 3, column: reference.column}, argument);
  checks += 3;
  if (argument === "quotient(y, 2)" || argument === "fsqrt(z)" ||
      argument === "quotient(quotient(y, 2), 3)") {
    const source = path.join(work, `builtin-${argument.slice(0, argument.indexOf("("))}.calima`);
    fs.writeFileSync(source, sourceText);
    const native = invoke(source);
    assert.equal(native.status, 1, native.stderr.toString());
    const records = native.stderr.toString().match(/\{"schema":"mosaic\.calima-native-diagnostic\.v1","code":\d+,"line":\d+,"column":\d+\}/g);
    assert.deepEqual(JSON.parse(records?.at(-1)),
      {schema: "mosaic.calima-native-diagnostic.v1", code: 5,
        line: reference.line, column: reference.column}, argument);
    checks += 2;
    if (argument === "quotient(quotient(y, 2), 3)") {
      const cli = invoke(source, true);
      assert.equal(cli.status, 1, cli.stderr.toString());
      assert.match(cli.stderr.toString(),
        new RegExp(`\\"code\\":5,\\"line\\":${reference.line},\\"column\\":${reference.column}`));
      checks += 2;
    }
  }
}
// The fallback scanner can locate the missing comma and the out-of-range
// byte before inferring any outer call type. Compare both with Calima.
for (const [type, argument] of [["u64", "ffma(z)"], ["u8", "quotient(y, 999)"]]) {
  const caller = `function main(y: ${type}, z: f64) -> f64:\n` +
    `    effects none\n    return helper(${argument})\n`;
  const full = "function helper(x: f64) -> f64:\n    effects none\n    return x\n\n" + caller;
  let reference;
  try { Calima.check(Calima.parse(full)); } catch (error) { reference = error; }
  assert.equal(reference?.name, "CalimaError");
  const record = diagnosticWeb.run(Buffer.concat([metadata, Buffer.from(caller)]));
  assert.equal(record.halt, 0);
  assert.deepEqual(JSON.parse(Buffer.from(record.output).toString()),
    {schema: "mosaic.calima-native-diagnostic.v1", code: 5,
      line: reference.line - 4, column: reference.column});
  checks += 3;
}
for (const argument of ["quotient(y, z)", "f64(z)", "fsqrt(y)",
  "i32(z)", "quotient(quotient(y, z), 3)",
  "quotient(y, remainder(y, z))"]) {
  const caller = `function main(y: u64, z: f64) -> f64:\n` +
    `    effects none\n    return helper(${argument})\n`;
  const record = diagnosticWeb.run(Buffer.concat([metadata, Buffer.from(caller)]));
  assert.equal(record.halt, 0, argument);
  assert.equal(Buffer.from(record.output).length, 0, argument);
  checks += 2;
}
for (const caller of [
  "function main(y: u64) -> f64:\n    effects none\n    return helper(fsqrt(1e999))\n",
]) {
  const record = diagnosticWeb.run(Buffer.concat([metadata, Buffer.from(caller)]));
  assert.equal(record.halt, 0);
  assert.equal(Buffer.from(record.output).length, 0);
  checks += 2;
}
for (const [type, argument] of [["f64", "y"], ["u64", "y"],
  ["f64", "1.0"], ["u64", "1"], ["f64", "y + 1.0"],
  ["u64", "y + 1"]]) {
  const accepted = `function helper(x: ${type}) -> ${type}:\n    effects none\n    return x\n\n` +
    `function main(y: ${type}) -> ${type}:\n    effects none\n    return helper(${argument})\n`;
  Calima.toTessera(Calima.check(Calima.parse(accepted)));
  const acceptedPath = path.join(work, `matching-${type}-${argument}-argument.calima`);
  fs.writeFileSync(acceptedPath, accepted);
  const matching = invoke(acceptedPath);
  assert.equal(matching.status, 0, matching.stderr.toString());
  checks += 2;
}
console.log(`RESULT PASS ${checks} multi-function Calima call type diagnostics on ${process.platform}`);
