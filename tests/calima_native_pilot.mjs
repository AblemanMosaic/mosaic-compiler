// Narrow Calima frontend authored in Tessera, compared with the full Calima lowering.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import * as Calima from "../calima/calima.mjs";
import {prng, randomProgram, write} from "../calima/generate.mjs";
import {compilerEngine, nativeHostTarget} from "../tools/compiler-engine.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const W = createRequire(import.meta.url)(path.join(root, "wasm/sh2-wasm-f64-strict.js"));
const source = fs.readFileSync(path.join(root, "native/calima_pilot.hlir"), "ascii");
const calimaSource = fs.readFileSync(path.join(root, "calima/calima.mjs"), "ascii");
const reservedBody = /const RESERVED = new Set\(\(([\s\S]*?)\)\.split\(" "\)\);/.exec(calimaSource)?.[1];
assert.ok(reservedBody);
const reserved = [...reservedBody.matchAll(/"([^"]*)"/g)].map(match => match[1]).join("").trim();
const nativeReserved = /\(data reserved_words \(bytes "([^"]*)"\)\)/.exec(source)?.[1]?.trim();
// The locator keeps one list of words: signs, then the reserved words from or to selftype, then others.
const diagnosticWords = [.../\(data words \(bytes ((?:"[^"]*"\s*)+)\)\)/.exec(
  fs.readFileSync(path.join(root, "native/calima_diagnostic.hlir"), "ascii"))[1].matchAll(/"([^"]*)"/g)]
  .map(match => match[1]).join("").trim().split(" ");
const diagnosticReserved = diagnosticWords.slice(diagnosticWords.indexOf("or"),
  diagnosticWords.indexOf("selftype") + 1);
assert.equal(nativeReserved, reserved);
assert.deepEqual([...diagnosticReserved].sort(), reserved.split(" ").sort());
const build = (target, input) => {
  const engine = compilerEngine(root, target, "compare");
  try { return engine.run(input); }
  finally { engine.dispose(); }
};
const host = nativeHostTarget();
if (!host) throw new Error("Calima Native pilot needs Windows or Linux");
const nativeBuild = build(host, Buffer.from(source));
assert.equal(nativeBuild.halt, 0);
const executable = path.join(root, "build", process.platform === "win32" ?
  "calima-native-pilot.exe" : "calima-native-pilot");
fs.mkdirSync(path.dirname(executable), {recursive: true});
fs.writeFileSync(executable, nativeBuild.output);
if (process.platform !== "win32") fs.chmodSync(executable, 0o755);
const wasmBuild = build("wasm", Buffer.from("(target wasm)\n" + source));
assert.equal(wasmBuild.halt, 0);
const wasm = W.compile(source);
assert.deepEqual(Buffer.from(wasmBuild.output), Buffer.from(wasm.bytes));

const program = (name, op) =>
  `function pilot_${name}(a: u64, b: u64) -> u64:\n    effects none\n    return a ${op} b\n`;
const cases = [["sum", "+"], ["difference", "-"], ["product", "*"],
  ["x1", "+"], ["edge_7", "-"], ["long_name_123", "*"]];
const expressionProgram = (name, expression) =>
  `function pilot_${name}(a: u64, b: u64) -> u64:\n    effects none\n    return ${expression}\n`;
const arityProgram = (name, params, expression) =>
  `function pilot_${name}(${params}) -> u64:\n    effects none\n    return ${expression}\n`;
const variableProgram = (name, initial, returned, params = "a: u64, b: u64") =>
  `function pilot_${name}(${params}) -> u64:\n    effects none\n    var x: u64 = ${initial}\n    return ${returned}\n`;
const twoVariableProgram = (name, params, first, second, returned) =>
  `function pilot_${name}(${params}) -> u64:\n    effects none\n    var x: u64 = ${first}\n    var y: u64 = ${second}\n    return ${returned}\n`;
const requirementProgram = (name, params, condition, initializers, returned) =>
  `function pilot_${name}(${params}) -> u64:\n` +
  (Array.isArray(condition) ? condition : [condition]).map(value => `    require ${value}\n`).join("") +
  "    effects none\n" +
  initializers.map((value, index) => `    var ${index ? "y" : "x"}: u64 = ${value}\n`).join("") +
  `    return ${returned}\n`;
const namedLocalProgram = (name, params, locals, returned) =>
  `function ${name}(${params}) -> u64:\n    effects none\n` +
  locals.map(([local, value]) => `    var ${local}: u64 = ${value}\n`).join("") +
  `    return ${returned}\n`;
const assignmentProgram = (name, params, locals, assignments, returned) =>
  `function ${name}(${params}) -> u64:\n    effects none\n` +
  locals.map(([local, value]) => `    var ${local}: u64 = ${value}\n`).join("") +
  assignments.map(([local, value]) => `    ${local} = ${value}\n`).join("") +
  `    return ${returned}\n`;
const admitted = cases.map(([name, op]) => program(name, op));
for (const name of ["evaluation_order", "newton_sqrt"]) admitted.push(
  fs.readFileSync(path.join(root, "calima/examples", name + ".calima"), "utf8"));
for (const type of ["u64", "i32", "f64"]) {
  const one = type === "f64" ? "1.0" : "1";
  const two = type === "f64" ? "2.0" : "2";
  for (const [name, operator] of [["greater", ">"], ["less_equal", "<="]]) {
    admitted.push(`function pilot_order_${type}_${name}(a: ${type}, b: ${type}) -> ${type}:\n` +
      `    effects none\n    if a + ${one} ${operator} b * ${two}:\n` +
      "        return a\n    else:\n        return b\n");
  }
}
admitted.push("function pilot_boolean_equality(a: u64, b: u64) -> u64:\n" +
  "    effects none\n    if (a < b) == (not (b <= a)):\n" +
  "        return 1\n    else:\n        return 0\n");
admitted.push("function pilot_boolean_not_right(a: u64, b: u64) -> u64:\n" +
  "    effects none\n    if (a < b) == not b < a:\n" +
  "        return 1\n    else:\n        return 0\n");
admitted.push("function pilot_boolean_not_left(a: u64, b: u64) -> u64:\n" +
  "    effects none\n    if not (a < b) == (b > a):\n" +
  "        return 1\n    else:\n        return 0\n");
for (const [index, expression] of [
  "(a + 1) + b > 3", "(a + 1) - b > 3", "(a + 1) * b > 3",
  "(a + 1.0) / (b + 2.0) > 0.5",
].entries()) {
  const type = index === 3 ? "f64" : "u64";
  admitted.push(`function pilot_grouped_arithmetic_${index}(a: ${type}, b: ${type}) -> u64:\n` +
    `    effects none\n    if ${expression}:\n` +
    "        return 1\n    else:\n        return 0\n");
}
admitted.push("function pilot_boolean_literal_equality() -> u64:\n" +
  "    effects none\n    if true != false:\n" +
  "        return 1\n    else:\n        return 0\n");
admitted.push("function pilot_grouped_boolean_chain(a: u64, b: u64) -> u64:\n" +
  "    effects none\n    if ((a < b) == (b > a)) == true:\n" +
  "        return 1\n    else:\n        return 0\n");
admitted.push("function pilot_grouped_boolean_prefix(xtrue: u64) -> u64:\n" +
  "    effects none\n    if (xtrue) == 1:\n" +
  "        return xtrue\n    else:\n        return 0\n");
admitted.push("# leading comment\n\nfunction pilot_comments(a: u64, b: u64) -> u64: # header\n" +
  "    require a > 0 # precondition\n\n    effects none # contract\n" +
  "    # between declarations\n    var x: u64 = a + 1 # initializer\n\n" +
  "    x = x + b # assignment\n    if x > 0: # branch\n" +
  "        x = x + 1 # nested assignment\n    else: # alternate\n" +
  "        x = x + 2\n    return x # result\n# trailing comment\n");
admitted.push(program("crlf", "-").replaceAll("\n", "\r\n"));
admitted.push(program("no_lf", "+").trimEnd());
admitted.push("function pilot_float_no_lf() -> f64:\n    effects none\n    return 255.0");
admitted.push("function pilot_float_exponent_no_lf() -> f64:\n    effects none\n    return 2.0e-300");
admitted.push("#" + "x".repeat(60000) + "\n" + program("long_comment", "+"));
admitted.push("function pilot_branch_end(a: u64) -> u64:\n    effects none\n" +
  "    if a > 0:\n        return a\n    else:\n        return 0");
admitted.push("function   pilot_header_spacing ( a :u64 ,  b: u64 )  -> u64 : # header\n" +
  "    effects none\n    return a + b\n");
admitted.push("function pilot_header_compact()->u64:\n    effects none\n    return 7\n");
admitted.push("function pilot_while_spacing() -> u64:\n    effects none\n" +
  "    var x: u64 = 0\n    while  x<3  limit 4 :\n        x=x+1\n    return x\n");
admitted.push("function pilot_while_compact_open() -> u64:\n    effects none\n" +
  "    var x: u64 = 0\n    while(x<3)limit 4:\n        x=x+1\n    return x\n");
admitted.push("function pilot_while_compact_limit() -> u64:\n    effects none\n" +
  "    var x: u64 = 0\n    while x<3limit 4:\n        x=x+1\n    return x\n");
admitted.push("function pilot_for_layout() -> u64:\n    effects none\n" +
  "    var x: u64 = 0\n    var total: u64 = 0\n" +
  "    for  x  from  0  to  3  limit  3 :\n" +
  "        total = total + x\n    return total\n");
admitted.push("function pilot_for_compact() -> u64:\n    effects none\n" +
  "    var x: u64 = 0\n    var total: u64 = 0\n" +
  "    for x from(0)to(3)limit 3:\n" +
  "        total = total + x\n    return total\n");
admitted.push("function pilot_for_context_words() -> u64:\n    effects none\n" +
  "    var x: u64 = 0\n    var from: u64 = 0\n" +
  "    var to: u64 = 3\n    var total: u64 = 0\n" +
  "    for x from from to to limit 3:\n" +
  "        total = total + x\n    return total\n");
admitted.push("function pilot_compact_statements(a: u64) -> u64:\n" +
  "    require(a>0)\n    effects none\n" +
  "    if(a>1):\n        return(a)\n    else:\n        return(1)\n");
admitted.push("function pilot_compact_negative_if() -> u64:\n    effects none\n" +
  "    if-1.0 < 0.0:\n        return 7\n    return 0\n");
admitted.push("function pilot_compact_negative_while() -> u64:\n    effects none\n" +
  "    while-1.0 < 0.0 limit 1:\n        return 7\n    return 0\n");
admitted.push("function pilot_compact_negative_return() -> f64:\n    effects none\n" +
  "    return-1.0\n");
admitted.push("function pilot_compact_negative_require() -> u64:\n" +
  "    require-1.0 < 0.0\n    effects none\n    return 7\n");
for (const [name, condition] of [
  ["and_group", "true and(1 < 2)"],
  ["or_group", "false or(1 < 2)"],
  ["not_group", "not(1 < 2)"],
  ["and_negative", "true and-1 < 0"],
  ["or_negative", "false or-1 < 0"],
  ["not_negative", "not-1 < 0"],
]) admitted.push(`function pilot_compact_${name}() -> i64:\n    effects none\n` +
  `    if ${condition}:\n        return 1\n    return 0\n`);
admitted.push("function pilot_boolean_prefix_names() -> i64:\n    effects none\n" +
  "    var andx: i64 = 1\n    var orx: i64 = 2\n    var notx: i64 = 3\n" +
  "    if andx < orx and notx > orx:\n        return 1\n    return 0\n");
admitted.push("function pilot_keyword_prefix_names() -> u64:\n    effects none\n" +
  "    var ifx: u64 = 1\n    var returnx: u64 = 2\n" +
  "    ifx = ifx + returnx\n    return ifx\n");
admitted.push("function pilot_else_spacing(a: u64) -> u64:\n    effects none\n" +
  "    if a > 0:\n        return a\n    else  :\n        return 0\n");
admitted.push("function pilot_input() -> u64:\n    effects input 8\n" +
  "    return input[0] + length(input)\n");
admitted.push("function pilot_effects_none_spacing() -> u64:\n    effects   none  # declaration\n" +
  "    return 7\n");
admitted.push("function pilot_effects_input_spacing() -> u64:\n    effects  input   8\n" +
  "    return input[0]\n");
admitted.push("function pilot_effects_output_spacing() -> u64:\n    effects  output   4\n" +
  "    output[0] = 7\n    return 1\n");
admitted.push("function pilot_effects_both_spacing() -> u64:\n    effects  input   8  output  4\n" +
  "    output[0] = input[0]\n    return 1\n");
admitted.push("function pilot_input_sum() -> u64:\n    require length(input) > 0\n" +
  "    effects input 8\n    var i: u64 = 0\n    var total: u64 = 0\n" +
  "    for i from 0 to length(input) limit 8:\n" +
  "        total = total + input[i]\n    return total\n");
admitted.push("function pilot_input_bound() -> u64:\n    effects input 2097168\n" +
  "    return length(input)\n");
admitted.push("function pilot_output(n: u64) -> u64:\n    effects output 4\n" +
  "    output[0] = n\n    return 1\n");
admitted.push("function pilot_copy() -> u64:\n    effects input 8 output 4\n" +
  "    output[0] = input[0]\n    return 1\n");
admitted.push("function pilot_branch_output(n: u64) -> u64:\n    effects output 4\n" +
  "    if n > 0:\n        output[0] = n\n    else:\n        output[0] = 0\n    return 1\n");
admitted.push("function pilot_array() -> u64:\n    effects none\n" +
  "    var buf: u64[4] = 7\n    return buf[2] + length(buf)\n");
admitted.push("function pilot_array_write(n: u64) -> u64:\n    effects none\n" +
  "    var buf: u64[4] = 7\n    buf[2] = n\n    return buf[2] + length(buf)\n");
admitted.push("function pilot_two_arrays() -> u64:\n    effects none\n" +
  "    var left: u64[2] = 3\n    var right: u64[3] = 5\n" +
  "    right[1] = left[0]\n    return right[1] + length(left)\n");
admitted.push("function pilot_array_list() -> u64:\n    effects none\n" +
  "    var buf: u64[3] = [2, 4, 6]\n    return buf[1] + length(buf)\n");
admitted.push("function pilot_array_values(n: u64) -> u64:\n    effects none\n" +
  "    var seed: u64 = n + 1\n    var buf: u64[3] = [seed, seed + 2, seed * 3]\n" +
  "    buf[1] = buf[2] - buf[0]\n    return buf[1]\n");
admitted.push("function pilot_array_loop() -> u64:\n    effects none\n" +
  "    var i: u64 = 0\n    var buf: u64[4] = 0\n" +
  "    for i from 0 to 4 limit 4:\n        buf[i] = i + 1\n    return buf[3]\n");
admitted.push("function pilot_array_sources() -> u64:\n    effects input 8\n" +
  "    var buf: u64[4] = [input[0], length(input), quotient(input[0], 2), -input[0]]\n" +
  "    return buf[2]\n");
admitted.push("function pilot_array_named_output() -> u64:\n    effects none\n" +
  "    var output: u64[2] = 1\n    output[0] = 2\n    return output[0]\n");
admitted.push("function pilot_u32(a: u32, b: u32) -> u32:\n    effects none\n    return a + b\n");
admitted.push("function pilot_u8(a: u8) -> u8:\n    effects none\n    return a * 2\n");
admitted.push("function pilot_u32_array(n: u32) -> u32:\n    effects none\n" +
  "    var buf: u32[3] = [n, n + 1, n + 2]\n    return buf[1] + length(buf)\n");
admitted.push("function pilot_u8_stream() -> u8:\n    effects input 8 output 8\n" +
  "    output[0] = input[0]\n    return 1\n");
admitted.push("function pilot_u32_loop() -> u32:\n    effects none\n" +
  "    var i: u32 = 0\n    var sum: u32 = 0\n" +
  "    for i from 0 to 4 limit 4:\n        sum = sum + i\n    return sum\n");
admitted.push("function pilot_u8_array_loop() -> u8:\n    effects none\n" +
  "    var i: u8 = 0\n    var buf: u8[3] = 0\n" +
  "    for i from 0 to 3 limit 3:\n        buf[i] = i + 1\n    return buf[2]\n");
admitted.push("function pilot_i32_div(a: i32, b: i32) -> i32:\n    effects none\n" +
  "    return quotient(a, b) + remainder(a, b)\n");
admitted.push("function pilot_i64_array(a: i64) -> i64:\n    effects none\n" +
  "    var buf: i64[3] = [a, a + 1, 7]\n    return buf[1]\n");
admitted.push("function pilot_i32_min() -> i32:\n    effects none\n    return -2147483648\n");
admitted.push("function pilot_i64_min() -> i64:\n    effects none\n    return -9223372036854775808\n");
admitted.push("function pilot_i32_negation(a: i32) -> i32:\n    effects none\n" +
  "    var x: i32 = -7\n    return -(-1) + -a + x\n");
admitted.push("function pilot_i32_group_min() -> i32:\n    effects none\n" +
  "    return -(2147483648)\n");
admitted.push("function pilot_i32_loop() -> i32:\n    effects none\n" +
  "    var i: i32 = 0\n    var buf: i32[3] = 0\n" +
  "    for i from 0 to 3 limit 3:\n        buf[i] = i + 1\n" +
  "    return -buf[2]\n");
admitted.push("function pilot_i64_branch(a: i64) -> i64:\n    effects none\n" +
  "    if a < 0:\n        return -1\n    else:\n        return a\n");
admitted.push("function pilot_i32_stream() -> i32:\n    effects input 8 output 8\n" +
  "    output[0] = input[0]\n    return 1\n");
admitted.push("function pilot_i32_negative_zero() -> i32:\n    effects none\n    return -0\n");
admitted.push("function pilot_i32_fill() -> i32:\n    effects none\n" +
  "    var buf: i32[3] = -7\n    return buf[1]\n");
admitted.push("function pilot_i64_signed_branch(a: i64, b: i64) -> i64:\n" +
  "    require a < b or b < 0\n    effects none\n" +
  "    if a < -1:\n        return quotient(a, b)\n" +
  "    return remainder(a, b)\n");
admitted.push("function pilot_f64_arithmetic(a: f64, b: f64) -> f64:\n" +
  "    effects none\n    return a + b * 1.5\n");
admitted.push("function pilot_f64_negative(a: f64) -> f64:\n" +
  "    effects none\n    var x: f64 = -1.25\n" +
  "    return -(a + x) / 2.0e1\n");
admitted.push("function pilot_f64_compare(a: f64) -> f64:\n" +
  "    require a > -1.0\n    effects none\n" +
  "    if a < 1e3:\n        return a\n    else:\n        return 0.0\n");
for (const form of ["fsqrt", "ffloor", "fceil", "ftrunc", "fround", "fabs", "fsin", "fcos"])
  admitted.push(`function pilot_${form}(a: f64) -> f64:\n    effects none\n` +
    `    return ${form}(a)\n`);
admitted.push("function pilot_ffma(a: f64, b: f64, c: f64) -> f64:\n" +
  "    effects none\n    return ffma(a, b, c)\n");
admitted.push("function pilot_nested_math(a: f64) -> f64:\n    effects none\n" +
  "    return fsqrt(fabs(a)) + ffma(a, 2.0, -1.0)\n");
admitted.push("function pilot_mixed_integer(a: u64, b: f64) -> u64:\n" +
  "    effects none\n    var x: f64 = b + 1.5\n    return a\n");
admitted.push("function pilot_mixed_float(a: u32, b: f64) -> f64:\n" +
  "    effects none\n    var x: u32 = a + 1\n    return b * 2.0\n");
for (const type of ["u64", "u32", "u8", "i32", "i64"]) {
  admitted.push(`function pilot_to_float_${type}(a: ${type}) -> f64:\n` +
    `    effects none\n    return f64(a)\n`);
  admitted.push(`function pilot_from_float_${type}(a: f64) -> ${type}:\n` +
    `    effects none\n    return ${type}(a)\n`);
}
admitted.push("function pilot_mixed_compute(a: i32, b: f64) -> i32:\n" +
  "    effects none\n    var x: f64 = f64(a) + b\n    return i32(x)\n");
admitted.push("function pilot_mixed_array(i: u32, v: f64) -> f64:\n" +
  "    effects none\n    var buf: f64[2] = [v, v + 1.5]\n" +
  "    return buf[i]\n");
admitted.push("function pilot_mixed_loop(n: u32) -> f64:\n" +
  "    effects none\n    var i: u32 = 0\n    var total: f64 = 0.0\n" +
  "    for i from 0 to n limit 4:\n        total = total + f64(i)\n" +
  "    return total\n");
admitted.push("function pilot_late_integer(a: f64) -> f64:\n" +
  "    require quotient(4, 2) > 1\n    effects none\n" +
  "    var i: u32 = 1\n    return a + f64(i)\n");
admitted.push("function pilot_late_signed(a: f64) -> f64:\n" +
  "    require -2147483648 < 0\n    effects none\n" +
  "    var i: i32 = -1\n    return a + f64(i)\n");
admitted.push("function pilot_depth(a: u64) -> u64:\n    effects none\n    return " +
  "(".repeat(20) + "a" + ")".repeat(20) + "\n");
for (const count of [20, 21, 35, 37, 38, 40, 48]) admitted.push(
  `function pilot_interleaved_${count}() -> u64:\n    effects none\n    return ` +
  "1 + (".repeat(count) + "1" + ")".repeat(count) + "\n");
admitted.push("function pilot_nested_neg_48(a: i32) -> i32:\n    effects none\n    return " +
  "-(".repeat(48) + "a" + ")".repeat(48) + "\n");
admitted.push("function pilot_nested_quotient_left_48(a: i32) -> i32:\n    effects none\n    return " +
  "quotient(".repeat(48) + "a" + ", 1)".repeat(48) + "\n");
admitted.push("function pilot_nested_quotient_right_48(a: i32) -> i32:\n    effects none\n    return " +
  "quotient(1, ".repeat(48) + "a" + ")".repeat(48) + "\n");
admitted.push("function pilot_grouped_quotient_48(a: i32) -> i32:\n    effects none\n    return " +
  "(quotient(".repeat(48) + "a" + ", 1))".repeat(48) + "\n");
admitted.push("function pilot_nested_math_48(a: f64) -> f64:\n    effects none\n    return " +
  "fsqrt(".repeat(48) + "a" + ")".repeat(48) + "\n");
admitted.push("function pilot_nested_array_48() -> u64:\n    effects none\n" +
  "    var a: u64[2] = 0\n    return " + "a[".repeat(48) + "0" + "]".repeat(48) + "\n");
admitted.push("function pilot_nested_conversion_24(a: f64, b: i32) -> f64:\n    effects none\n    return " +
  "f64(i32(".repeat(24) + "a" + "))".repeat(24) + "\n");
const nestedMapIf = level => {
  const indent = " ".repeat(4 * (level + 1));
  return `${indent}if a < 2:\n` +
    (level === 14 ? `${indent}    return a\n` : nestedMapIf(level + 1)) +
    `${indent}else:\n${indent}    return a\n`;
};
admitted.push("function pilot_map_depth(a: u64) -> u64:\n    effects none\n" +
  nestedMapIf(0));
admitted.push("function pilot_call_depth() -> u64:\n    effects none\n    return " +
  "quotient(".repeat(20) + "1" + ", 1)".repeat(20) + "\n");
admitted.push(expressionProgram("plain", "a + b").replace("pilot_plain", "sum"));
admitted.push(expressionProgram("plain", "a + b").replace("pilot_plain", "n".repeat(48)));
admitted.push(variableProgram("plain", "a + b", "x").replace("pilot_plain", "calc_01"));
admitted.push(arityProgram("plain", "", "1").replace("pilot_plain", "a"));
admitted.push(arityProgram("plain", "a: u64", "a").replace("pilot_plain", "b"));
admitted.push(...[
  ["division", "quotient(a, b)"], ["modulus", "remainder(a, b)"],
  ["left", "a"], ["right", "b"], ["zero", "0"], ["one", "1"],
  ["small", "42"], ["power", "4294967296"], ["largest", "18446744073709551615"],
  ["spaced", "42 "], ["nested", "a + b * 2"], ["grouped", "(a + b) * 2"],
  ["calls", "quotient(a + 3, remainder(b, 5))"], ["minus", "a - b - 2"],
  ["order", "remainder(quotient(100, b + 1), 7)"],
  ["mixed", "a + (b - 3) * remainder(a, 10)"],
  ["spaces", " quotient( a + 2 , b ) "],
  ["long_space", `a + ${" ".repeat(300)}b`],
  ["arena_edge", `a + ${" ".repeat(3900)}b`],
  ["negation", "-a * b"], ["double_negation", "-(-a)"],
  ["negated_sum", "-(1 + 2)"], ["sub_negated", "a - -b"],
].map(([name, expression]) => expressionProgram(name, expression)));
admitted.push(...[
  ["none_zero", "", "0"], ["none_sum", "", "1 + 2"],
  ["none_calls", "", "quotient(42, 2)"],
  ["one_a", "a: u64", "a"], ["one_add", "a: u64", "a + 1"],
  ["one_neg", "a: u64", "-a"],
].map(([name, params, expression]) => arityProgram(name, params, expression)));
admitted.push(...[
  ["var_sum", "a + 1", "x * b"],
  ["var_division", "quotient(a, b + 1)", "x + remainder(b, 7)"],
  ["var_constant", "42", "x"],
  ["var_zero", "1", "x * 2", ""],
  ["var_one", "a + 1", "x * 2", "a: u64"],
].map(([name, initial, returned, params]) => variableProgram(name, initial, returned, params)));
admitted.push(...[
  ["two_zero", "", "1", "x * 2", "x + y"],
  ["two_one", "a: u64", "a + 1", "x * 2", "y + x"],
  ["two_both", "a: u64, b: u64", "a + b", "x * b", "y - x"],
].map(args => twoVariableProgram(...args)));
admitted.push(...[
  namedLocalProgram("sum", "a: u64, b: u64", [["total", "a + b"]], "total * 2"),
  namedLocalProgram("calc_42", "a: u64", [["left", "a + 1"], ["right", "left * 2"]], "right + left"),
  namedLocalProgram("constant", "", [["a", "1"]], "a + 2"),
  namedLocalProgram("increment", "a: u64", [["b", "a + 1"]], "b"),
  namedLocalProgram("prefixes", "a: u64", [["x1", "a + 1"], ["x", "x1 * 2"]], "x + x1"),
  namedLocalProgram("extended", "", [["n".repeat(48), "1"]], "n".repeat(48)),
  namedLocalProgram("three_locals", "first: u64",
    [["start", "first + 1"], ["middle", "start * 2"], ["finish", "middle + start"]], "finish"),
  namedLocalProgram("thirty_two_locals", "",
    Array.from({length: 32}, (_, i) => [`value${i}`, i ? `value${i - 1} + 1` : "1"]), "value31"),
]);
admitted.push(...[
  arityProgram("named_one", "value: u64", "value + 1"),
  arityProgram("named_two", "first: u64, second: u64", "first + second"),
  arityProgram("named_three", "first: u64, second: u64, third: u64", "first + second * third"),
  arityProgram("named_twelve", Array.from({length: 12}, (_, i) => `arg${i}: u64`).join(", "),
    "arg0 + arg11"),
  namedLocalProgram("named_local", "first: u64, second: u64", [["total", "first + second"]],
    "total + first"),
  requirementProgram("named_requirement", "first: u64, second: u64", "first < second",
    ["first + 1"], "x + second"),
]);
admitted.push(...[
  ["req_zero", "", "1 < 2", [], "42"],
  ["req_literal_true", "", "true", [], "42"],
  ["req_literal_false", "", "false", [], "42"],
  ["req_literal_chain", "a: u64", "not false and a > 0 or true", [], "a"],
  ["req_boolean_prefix_names", "false_value: u64, true_count: u64",
    "false_value < true_count", [], "false_value"],
  ["req_not_prefix_name", "notable: u64", "notable > 0", [], "notable"],
  ["req_grouped_boolean", "a: u64, b: u64", "(a < b) and (b > 0)", [], "a"],
  ["req_grouped_arithmetic", "a: u64, b: u64", "(a + 1) < b", [], "a"],
  ["req_nested_boolean", "a: u64, b: u64", "not ((a + 1) < b)", [], "a"],
  ["req_grouped_literal", "", "(true)", [], "42"],
  ["req_grouped_chain", "a: u64, b: u64", "(a < b and b > 0)", [], "a"],
  ["req_grouped_mixed", "a: u64, b: u64", "not (a < b or a == 0) and b > 0", [], "b"],
  ["req_nested_boolean_group", "a: u64, b: u64", "((a < b))", [], "a"],
  ["req_nested_boolean_chain", "a: u64, b: u64", "((a < b or b == 0) and a > 0)", [], "a"],
  ["req_nested_boolean_not", "a: u64, b: u64", "(not (a < b) or b > 0)", [], "a"],
  ["req_nested_arithmetic_mix", "a: u64, b: u64",
    "((a + 1) < b and not (a == 0 or b == 0))", [], "a"],
  ["req_deep_not_group", "a: u64, b: u64",
    "(".repeat(40) + "not ".repeat(30) + "a < b" + ")".repeat(40), [], "a"],
  ["req_boolean_chain_40", "a: u64, b: u64",
    "a < b" + " and a < b".repeat(39), [], "a"],
  ...[3, 10, 20, 40, 48].map(depth => ["req_boolean_depth_" + depth,
    "a: u64, b: u64", "(".repeat(depth) + "a < b" + ")".repeat(depth), [], "a"]),
  ["req_lt", "a: u64, b: u64", "a < b", [], "a + b"],
  ["req_le", "a: u64, b: u64", "a <= b", [], "a"],
  ["req_gt", "a: u64, b: u64", "b > a", [], "b"],
  ["req_ge", "a: u64", "a >= 1", [], "a + 1"],
  ["req_eq", "a: u64", "a == a", [], "a"],
  ["req_ne", "a: u64, b: u64", "a != b", [], "b"],
  ["req_arithmetic", "a: u64, b: u64", "a + 1 < b * 2", [], "a"],
  ["req_var", "a: u64", "a > 0", ["a + 1"], "x * 2"],
  ["req_two_var", "a: u64", "a > 0", ["a + 1", "x * 2"], "y + x"],
  ["req_double", "a: u64, b: u64", ["a > 0", "b > a"], [], "a + b"],
  ["req_triple_var", "a: u64, b: u64", ["a > 0", "b > a", "a != b"], ["a + b"], "x"],
  ["req_four_two", "a: u64, b: u64", ["a < b", "a <= b", "b > a", "a != b"], ["a + 1", "x * b"], "y + x"],
  ["req_and", "a: u64, b: u64", "a < b and b > 0", [], "a + b"],
  ["req_or", "a: u64, b: u64", "a < b or a == 0", [], "a + b"],
  ["req_precedence", "a: u64, b: u64", "a < b and b > 0 or a == 0", [], "a + b"],
  ["req_chain", "a: u64, b: u64", "a > 0 and b > 0 and a < b", [], "a + b"],
  ["req_mixed", "a: u64, b: u64", ["a < b or a == 0", "b > 0 and b >= a"], [], "b"],
  ...[41, 48].map(n => ["req_chain_" + n, "a: u64", Array(n).fill("a > 0").join(" and "), [], "a"]),
  ["req_not_limit", "a: u64", "not ".repeat(48) + "true", [], "a"],
  ["req_mixed_limit", "a: u64", "not ".repeat(46) + "a + 1 > 0", [], "a"],
  ["req_group_limit", "a: u64", "(".repeat(200) + "a > 0" + ")".repeat(200), [], "a"],
  ["req_mixed_groups", "a: u64", "(".repeat(199) + "(a + 1) > 0" + ")".repeat(199), [], "a"],
  ["req_boundary", "a: u64", Array(40).fill("a > 0").join(" and "), [], "a"],
  ["req_not", "a: u64, b: u64", "not a < b", [], "a"],
  ["req_double_not", "a: u64, b: u64", "not not a < b", [], "a"],
  ["req_not_or", "a: u64, b: u64", "not a < b or a < b", [], "a"],
  ["req_and_not", "a: u64, b: u64", "a < b and not a == 0", [], "a"],
  ["req_sixteen", "a: u64", Array(16).fill("a > 0"), [], "a"],
].map(args => requirementProgram(...args)));
admitted.push("function pilot_combined(a: u64) -> u64:\n" +
  "    require a > 0\n".repeat(16) + "    effects none\n" +
  Array.from({length: 32}, (_, i) =>
    `    var value${i}: u64 = ${i ? `value${i - 1} + 1` : "a"}\n`).join("") +
  "    return value31\n");
admitted.push(...[
  assignmentProgram("single_assignment", "a: u64", [["total", "a"]],
    [["total", "total + 1"]], "total"),
  assignmentProgram("ordered_assignments", "first: u64, second: u64",
    [["left", "first"], ["right", "second"]],
    [["left", "left + right"], ["right", "left * 2"], ["left", "right - left"]], "left"),
  assignmentProgram("many_assignments", "", [["counter", "0"]],
    Array.from({length: 64}, () => ["counter", "counter + 1"]), "counter"),
]);
admitted.push(...[
  "function choose(a: u64, b: u64) -> u64:\n" +
    "    effects none\n    var result: u64 = 0\n" +
    "    if a < b:\n        result = a + 1\n" +
    "    else:\n        result = b + 1\n    return result\n",
  "function maybe_increment(a: u64) -> u64:\n" +
    "    effects none\n    var result: u64 = a\n" +
    "    if a > 0:\n        result = result + 1\n    return result\n",
  "function two_choices(a: u64, b: u64) -> u64:\n" +
    "    effects none\n    var result: u64 = a\n" +
    "    if a < b:\n        result = b\n        result = result + 1\n" +
    "    else:\n        result = a\n    result = result * 2\n" +
    "    if result == 0 or a > b:\n        result = result + 3\n    return result\n",
  "function count_to_b(a: u64, b: u64) -> u64:\n" +
    "    effects none\n    var result: u64 = a\n" +
    "    while result < b limit 10:\n        result = result + 1\n    return result\n",
  "function skip_loop(a: u64) -> u64:\n" +
    "    effects none\n    var result: u64 = a\n" +
    "    while result < 0 limit 10000:\n        result = result + 1\n    return result\n",
  "function sequence(a: u64, b: u64) -> u64:\n" +
    "    effects none\n    var result: u64 = a\n" +
    "    if a < b:\n        result = result + 1\n" +
    "    while result < b limit 5:\n        result = result + 1\n" +
    "    return result\n",
  "function early_return(a: u64, b: u64) -> u64:\n    effects none\n" +
    "    if a < b:\n        return a + 1\n    return b + 1\n",
  "function either_return(a: u64, b: u64) -> u64:\n    effects none\n" +
    "    if a < b:\n        return a + 1\n" +
    "    else:\n        return b + 1\n",
  "function assigned_return(a: u64, b: u64) -> u64:\n    effects none\n" +
    "    var result: u64 = 0\n    if a < b:\n" +
    "        result = a\n        return result + 1\n" +
    "    else:\n        result = b\n        return result + 1\n",
  "function nested_assignment(a: u64, b: u64) -> u64:\n    effects none\n" +
    "    var result: u64 = 0\n    if a < b:\n" +
    "        if b > 0:\n            result = b\n" +
    "        else:\n            result = a\n" +
    "    else:\n        result = a\n    return result\n",
  "function nested_terminal(a: u64, b: u64) -> u64:\n    effects none\n" +
    "    if a < b:\n        if b > 0:\n            return b\n" +
    "        else:\n            return a\n" +
    "    else:\n        return a + 1\n",
  "function nested_loop_branch(a: u64, b: u64) -> u64:\n    effects none\n" +
    "    var result: u64 = a\n" +
    "    while result < b limit 5:\n" +
    "        if result == 0:\n            result = result + 2\n" +
    "        else:\n            result = result + 1\n" +
    "    return result\n",
  "function nested_while(n: u64) -> u64:\n    effects none\n" +
    "    var outer: u64 = 0\n    var inner: u64 = 0\n    var total: u64 = 0\n" +
    "    while outer < n limit 4:\n        inner = 0\n" +
    "        while inner < outer limit 4:\n" +
    "            total = total + 1\n            inner = inner + 1\n" +
    "        outer = outer + 1\n    return total\n",
  "function nested_for(n: u64) -> u64:\n    effects none\n" +
    "    var i: u64 = 0\n    var j: u64 = 0\n    var total: u64 = 0\n" +
    "    for i from 0 to n limit 5:\n" +
    "        for j from 0 to i limit 5:\n" +
    "            total = total + 1\n    return total\n",
  "function deep_if() -> u64:\n    effects none\n" +
    Array.from({length: 15}, (_, level) => " ".repeat(4 + level * 4) + "if true:\n").join("") +
    " ".repeat(64) + "return 1\n    return 0\n",
  "function loop_return(a: u64, b: u64) -> u64:\n    effects none\n" +
    "    while a < b limit 1:\n        return a\n    return b\n",
  "function literal_branch(a: u64) -> u64:\n    effects none\n    var result: u64 = a\n" +
    "    if true:\n        result = result + 1\n" +
    "    if false:\n        result = result + 2\n    return result\n",
  "function literal_loop(a: u64) -> u64:\n    effects none\n    var result: u64 = a\n" +
    "    while false limit 2:\n        result = result + 1\n    return result\n",
  "function grouped_branch(a: u64, b: u64) -> u64:\n    effects none\n" +
    "    if (a < b) and (b > 0):\n        return a + 1\n" +
    "    else:\n        return b + 1\n",
  "function grouped_loop(a: u64, b: u64) -> u64:\n    effects none\n    var result: u64 = a\n" +
    "    while ((result + 1) < b) limit 5:\n        result = result + 1\n" +
    "    return result\n",
  "function grouped_chain(a: u64, b: u64) -> u64:\n    effects none\n" +
    "    if (a < b and b > 0):\n        return a\n" +
    "    else:\n        return b\n",
  "function sum_to_n(n: u64) -> u64:\n    effects none\n" +
    "    var i: u64 = 0\n    var total: u64 = 0\n" +
    "    for i from 0 to n limit 10:\n        total = total + i\n" +
    "    return total\n",
  "function ranged(a: u64, b: u64) -> u64:\n    effects none\n" +
    "    var index: u64 = 0\n    var total: u64 = a\n" +
    "    for index from a + 1 to b * 2 limit 4:\n" +
    "        total = total + index\n        return total\n" +
    "    return total\n",
]);
admitted.push("function pilot_full_budget() -> u64:\n" +
  "    require 1 < 2\n".repeat(16) + "    effects none\n" +
  Array.from({length: 32}, (_, i) => `    var value${i}: u64 = 1\n`).join("") +
  "    value0 = 1\n".repeat(64) + "    return value0\n");
admitted.push("function pilot_many_branches() -> u64:\n    effects none\n    var x: u64 = 0\n" +
  "    if 1 < 2:\n        x = x + 1\n".repeat(48) + "    return x\n");
admitted.push("function pilot_many_assignments() -> u64:\n    effects none\n    var x: u64 = 0\n" +
  "    x = x + 1\n".repeat(400) + "    return x\n");
admitted.push("function pilot_many_branches_extended() -> u64:\n    effects none\n    var x: u64 = 0\n" +
  "    if 1 < 2:\n        x = x + 1\n".repeat(200) + "    return x\n");
admitted.push("function pilot_many_array_values() -> u64:\n    effects none\n" +
  "    var a: u64[1700] = [" + Array(1700).fill("1").join(", ") + "]\n    return a[0]\n");
admitted.push(namedLocalProgram("pilot_many_local_expressions", "",
  Array.from({length: 32}, (_, i) => [`value${i}`, Array(10).fill("1").join(" + ")]), "value31"));
admitted.push(assignmentProgram("pilot_assignment_limit", "", [["counter", "0"]],
  Array.from({length: 65}, () => ["counter", "counter + 1"]), "counter"));
admitted.push("function pilot_assignment_spacing() -> u64:\n    effects none\n" +
  "    var total: u64 = 0\n    total=1\n    total  =  total + 1\n" +
  "    if true:\n        total=total + 1\n    return total\n");
admitted.push("function pilot_declaration_spacing() -> u64:\n    effects none\n" +
  "    var   total :u64=1\n    return total\n");
admitted.push("function pilot_array_declaration_spacing() -> u64:\n    effects none\n" +
  "    var values : u64 [ 2 ]= [1, 2]\n    return values[1]\n");
admitted.push("function pilot_array_write_spacing() -> u64:\n    effects none\n" +
  "    var values: u64[2] = [1, 2]\n    values [ 0 ] = values [ 1 ] + 1\n" +
  "    return values [ 0 ]\n");
admitted.push("function pilot_output_write_spacing() -> u64:\n    effects output 2\n" +
  "    output [ 0 ] = 7\n    if true:\n        output [ 1 ] = 8\n" +
  "    return 2\n");
let seed = 20261228;
const pick = n => ((seed = (1664525 * seed + 1013904223) >>> 0) % n);
const terminals = ["a", "b", "0", "1", "2", "42", "4294967296"];
const generated = depth => {
  if (!depth) return terminals[pick(terminals.length)];
  const left = generated(depth - 1), right = generated(depth - 1);
  const kind = pick(5);
  return kind < 3 ? `(${left} ${["+", "-", "*"][kind]} ${right})` :
    `${kind === 3 ? "quotient" : "remainder"}(${left}, ${right})`;
};
for (let i = 0; i < 24; i++) admitted.push(expressionProgram(`g${i}`, generated(2)));
for (const [index, literal] of [
  "1e308", "1.7e308", "1.7976931348623157e308", "1.7976931348623158e308",
  "2.2250738585072012e-308", "2.2250738585072014e-308", "3e-308",
  "1.797693134862315807937289714053034150799e308",
  "2.225073858507201136057409796709131975935e-308",
].entries()) admitted.push(`function pilot_float_edge_${index}() -> f64:\n    effects none\n    return ${literal}\n`);
for (const [index, literal] of [
  "0e1001", "0.0e-1001", "0.000e+999999999999999999999999", "-0.0e-1001",
  "0e" + "0".repeat(61), "-0e" + "0".repeat(61),
].entries()) admitted.push(`function pilot_float_zero_${index}() -> f64:\n    effects none\n    return ${literal}\n`);
for (const count of [20, 21, 100, 200]) admitted.push(
  `function pilot_groups_${count}(a: u64) -> u64:\n    effects none\n` +
  `    return ${"(".repeat(count)}a${")".repeat(count)}\n`);
admitted.push("function pilot_adjacent(a: i32) -> i32:\n    effects none\n    return " +
  "-".repeat(48) + "a\n");
admitted.push(expressionProgram("left_chain_49", Array(49).fill("a").join(" + ")));
for (const [type, value] of [
  ["u8", "-0"], ["u32", "-(-4294967295)"], ["u64", "--18446744073709551615"],
  ["i32", "-".repeat(51) + "2147483648"], ["i64", "-".repeat(50) + "9223372036854775807"],
  ["f64", "-".repeat(49) + "0.0"], ["f64", "- ".repeat(50) + "1.0"],
]) admitted.push(`function folded() -> ${type}:\n    effects none\n    return ${value}\n`);
let checks = 5;
{
  const session = W.instantiate(wasm);
  const good = Buffer.from(expressionProgram("session", "quotient(a, b)"));
  const bad = Buffer.from(expressionProgram("session", "quotient(".repeat(48) + "a + missing"));
  const map = Buffer.concat([Buffer.from([3]), good]);
  const expected = session.run(map);
  assert.equal(expected.halt, 0);
  for (let i = 0; i < 2; i++) assert.equal(session.run(bad).halt, 13);
  const next = session.run(map);
  assert.equal(next.halt, 0);
  assert.deepEqual(next.output, expected.output);
  checks += 5;
}
for (const text of admitted) {
  const expected = Calima.toTessera(Calima.parse(text));
  const native = spawnSync(executable, [], {input: text});
  if (native.error) throw native.error;
  assert.equal(native.status, 0, text.slice(0, 160));
  assert.equal(native.stderr.length, 0);
  assert.equal(native.stdout.toString(), expected);
  const web = W.instantiate(wasm).run(Buffer.from(text));
  assert.equal(web.halt, 0);
  assert.equal(Buffer.from(web.output).toString(), expected);
  checks += 5;
  const mappedInput = Buffer.concat([Buffer.from([1]), Buffer.from(text)]);
  const nativeMap = spawnSync(executable, [], {input: mappedInput});
  if (nativeMap.error) throw nativeMap.error;
  assert.equal(nativeMap.status, 0);
  const expectedMap = {schema: "mosaic.calima-native-map.v1",
    lineMap: Calima.toTesseraWithMap(Calima.parse(text)).lineMap};
  assert.deepEqual(JSON.parse(nativeMap.stdout.toString()), expectedMap);
  const wasmMap = W.instantiate(wasm).run(mappedInput);
  assert.equal(wasmMap.halt, 0);
  assert.deepEqual(JSON.parse(Buffer.from(wasmMap.output).toString()), expectedMap);
  checks += 4;
}
const singleExamples = fs.readdirSync(path.join(root, "calima/examples"))
  .filter(name => name.endsWith(".calima"))
  .map(name => fs.readFileSync(path.join(root, "calima/examples", name), "utf8"))
  .filter(text => (text.match(/^function /gm) ?? []).length === 1 &&
    Buffer.byteLength(text) <= 4096);
assert.equal(singleExamples.length, 40);
checks++;
for (const text of singleExamples) {
  const expected = Calima.toTessera(Calima.parse(text));
  const native = spawnSync(executable, [], {input: text});
  assert.equal(native.status, 0);
  assert.equal(native.stdout.toString(), expected);
  const web = W.instantiate(wasm).run(Buffer.from(text));
  assert.equal(web.halt, 0);
  assert.equal(Buffer.from(web.output).toString(), expected);
  checks += 4;
}
const r001 = prng(20261229);
let groupedEquality = 0;
for (let i = 0; i < 300; i++) {
  const text = Calima.print(randomProgram(r001, {r001: true}));
  if (/\) (?:==|!=) \(/.test(text)) groupedEquality++;
  assert.ok(Buffer.byteLength(text) <= 4096);
  const expected = Calima.toTessera(Calima.parse(text));
  const native = spawnSync(executable, [], {input: text});
  assert.equal(native.status, 0);
  assert.equal(native.stdout.toString(), expected);
  const web = W.instantiate(wasm).run(Buffer.from(text));
  assert.equal(web.halt, 0);
  assert.equal(Buffer.from(web.output).toString(), expected);
  checks += 5;
}
assert.equal(groupedEquality, 28);
checks++;
const looseR001 = prng(20261229);
for (let i = 0; i < 300; i++) {
  const ast = randomProgram(looseR001, {r001: true});
  const canonical = write(ast, looseR001, "canonical");
  const nativeCanonical = spawnSync(executable, [], {input: canonical});
  assert.equal(nativeCanonical.status, 0);
  const loose = write(ast, looseR001, "loose");
  const expected = Calima.toTessera(Calima.parse(loose));
  const native = spawnSync(executable, [], {input: loose});
  assert.equal(native.status, 0, `loose R001 case ${i}`);
  assert.equal(native.stdout.toString(), expected, `loose R001 case ${i}`);
  const web = W.instantiate(wasm).run(Buffer.from(loose));
  assert.equal(web.halt, 0, `loose R001 case ${i}`);
  assert.equal(Buffer.from(web.output).toString(), expected, `loose R001 case ${i}`);
  checks += 5;
}
const longZero = `function pilot_zero_cap() -> f64:\n    effects none\n` +
  `    return 0e${"0".repeat(62)}\n`;
const longZeroExpected = Calima.toTessera(Calima.parse(longZero));
const longZeroNative = spawnSync(executable, [], {input: longZero});
assert.equal(longZeroNative.status, 0);
assert.equal(longZeroNative.stdout.toString(), longZeroExpected);
const longZeroWeb = W.instantiate(wasm).run(Buffer.from(longZero));
assert.equal(longZeroWeb.halt, 0);
assert.equal(Buffer.from(longZeroWeb.output).toString(), longZeroExpected);
checks += 4;
const group = (n, value) => "(".repeat(n) + value + ")".repeat(n);
const callGroups = [
  ["u64", "u64", x => "quotient(".repeat(48) + x + ", 1)".repeat(48)],
  ["u64", "u64", x => "quotient(" + x + ", 1)"],
  ["u64", "u64", x => "remainder(1, " + x + ")"],
  ["f64", "f64", x => "fsqrt(" + x + ")"],
  ["f64", "f64", x => "ffma(1.0, 2.0, " + x + ")"],
  ["i32", "f64", x => "f64(" + x + ")"],
];
for (const [type, result, wrap] of callGroups) {
  for (const n of [200, 201]) {
    const input = "function probe(a: " + type + ") -> " + result +
      ":\n    effects none\n    return " + wrap(group(n, "a")) + "\n";
    const web = W.instantiate(wasm).run(Buffer.from(input));
    const native = spawnSync(executable, [], {input, windowsHide: true});
    if (n === 200) {
      const expected = Calima.toTessera(Calima.parse(input));
      assert.equal(native.status, 0, wrap("a"));
      assert.equal(native.stdout.toString(), expected);
      checks += 4;
      assert.equal(web.halt, 0, wrap("a"));
      assert.equal(Buffer.from(web.output).toString(), expected);
    } else {
      assert.throws(() => Calima.parse(input), Calima.CalimaError);
      assert.equal(native.status, 13, wrap("a"));
      checks += 3;
      assert.equal(web.halt, 13, wrap("a"));
    }
  }
}
const overNestedGroups = "function pilot_groups_over(a: u64) -> u64:\n    effects none\n" +
  `    return ${"(".repeat(201)}a${")".repeat(201)}\n`;
assert.throws(() => Calima.parse(overNestedGroups), Calima.CalimaError);
assert.equal(spawnSync(executable, [], {input: overNestedGroups}).status, 13);
assert.equal(W.instantiate(wasm).run(Buffer.from(overNestedGroups)).halt, 13);
checks += 3;
for (const text of [
  expressionProgram("exprmap", "a + b * 2"),
  expressionProgram("span_group", "(a + b) * 2"),
  "function span_negative(a: i32) -> i32:\n    effects none\n    return -(a + 2)\n",
  "function span_signs(a: i32) -> i32:\n    effects none\n    return - - -(a + 2) + (-(-3))\n",
  "function span_fold(a: f64) -> f64:\n    effects none\n    return a + (-(-0.0)) * 2.0\n",
  "function span_math(a: f64) -> f64:\n    effects none\n    return fsqrt(a + 1.0)\n",
  "function pilot_array_values() -> u64:\n    effects none\n" +
    "    var seed: u64 = 3\n    var buf: u64[3] = [seed, seed + 2, seed * 3]\n" +
    "    buf[1] = buf[2] - buf[0]\n    return buf[1]\n",
  "function mixed(a: u32, b: f64) -> f64:\n    effects none\n    return f64(a) + fsqrt(b)\n",
  requirementProgram("exprmap", "a: u64, b: u64", "a + 1 < b * 2", [], "a"),
  "function pilot_boolean_map(a: u64, b: u64) -> u64:\n    effects none\n" +
    "    if (a + 1 > b * 2) == (not (a < b)):\n" +
    "        return a\n    else:\n        return b\n",
]) {
  const lowered = Calima.toTessera(Calima.parse(text));
  const generatedExpressions = new Set(W.compile(lowered).sourceMapFine
    .filter(entry => entry.kind === "expression").map(entry => entry.source));
  const sourceStarts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === "\n") sourceStarts.push(i + 1);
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
  visit(Calima.parse(text));
  const input = Buffer.concat([Buffer.from([2]), Buffer.from(text)]);
  const native = spawnSync(executable, [], {input});
  const web = W.instantiate(wasm).run(input);
  assert.equal(native.status, 0);
  assert.equal(web.halt, 0);
  assert.deepEqual(Buffer.from(web.output), native.stdout);
  const rows = native.stdout.toString().trimEnd().split("\n");
  assert.equal(rows.shift(), "MCEXPR01");
  const generated = new Set();
  for (const row of rows) {
    const match = /^(\d+),(\d+)$/.exec(row);
    assert.ok(match, "invalid Calima expression anchor");
    const position = Number(match[1]), origin = Number(match[2]);
    assert.ok(generatedExpressions.has(position), "anchor has no Tessera expression");
    assert.ok(sourceAnchors.has(origin), "anchor has no Calima AST origin");
    assert.ok(!generated.has(position), "duplicate generated expression anchor");
    generated.add(position);
  }
  assert.ok(rows.length >= 3);
  const spanInput = Buffer.concat([Buffer.from([3]), Buffer.from(text)]);
  const nativeSpans = spawnSync(executable, [], {input: spanInput});
  const webSpans = W.instantiate(wasm).run(spanInput);
  assert.equal(nativeSpans.status, 0);
  assert.equal(webSpans.halt, 0);
  assert.deepEqual(Buffer.from(webSpans.output), nativeSpans.stdout);
  const spanRows = nativeSpans.stdout.toString().trimEnd().split("\n");
  assert.equal(spanRows.shift(), "MCEXPR02");
  assert.equal(spanRows.length, rows.length);
  const snippets = new Set();
  for (let i = 0; i < spanRows.length; i++) {
    const match = /^(\d+),(\d+),(\d+),(\d+)$/.exec(spanRows[i]);
    assert.ok(match, "invalid Calima expression span");
    const [, generatedOffset, origin, first, last] = match.map(Number);
    assert.equal(`${generatedOffset},${origin}`, rows[i]);
    assert.ok(0 <= first && first <= origin && origin < last && last <= text.length,
      `invalid source span ${first}..${last} for anchor ${origin}`);
    snippets.add(text.slice(first, last));
  }
  if (text.includes("a + b * 2")) {
    assert.ok(snippets.has("a + b * 2"));
    assert.ok(snippets.has("b * 2"));
  }
  if (text.includes("(a + b) * 2")) assert.ok(snippets.has("(a + b) * 2"));
  if (text.includes("-(a + 2)")) assert.ok(snippets.has("-(a + 2)"));
  if (text.includes("span_signs")) {
    for (const sign of ["- - -(a + 2)", "- -(a + 2)", "(-(-3))"]) assert.ok(snippets.has(sign));
  }
  if (text.includes("span_fold")) assert.ok(snippets.has("(-(-0.0))"));
  if (text.includes("fsqrt(a + 1.0)")) assert.ok(snippets.has("fsqrt(a + 1.0)"));
  checks += 12;
}
for (const text of ["", "function partial(", expressionProgram("bad", "a").replace("pilot_bad", ""), program("bad", "/"),
  ...["< =", ">  =", "= =", "!  ="].flatMap(op => [
    requirementProgram("split", "a: u64", "a " + op + " 1", [], "a"),
    requirementProgram("split", "a: u64", "a > 0 and (a " + op + " 1)", [], "a")]),
  "function bad_float() -> f64:\n    effects none\n    return 1\n",
  "function bad_float() -> f64:\n    effects none\n    return 01.0\n",
  "function bad_float() -> f64:\n    effects none\n    return 1.0e999\n",
  ...[
    "1.7976931348623159e308", "1.797693134862316e308", "2e-308",
    "2.225073858507201e-308", "2.2250738585072011e-308",
    "1.797693134862315807937289714053034150800e308",
    "2.225073858507201136057409796709131975934e-308",
  ].map(literal => `function bad_float_edge() -> f64:\n    effects none\n    return ${literal}\n`),
  "function bad_float() -> f64:\n    effects output 8\n    return 1.0\n",
  "function bad_float() -> f64:\n    effects none\n    return length(input)\n",
  "function bad_mixed(a: u64, b: f64) -> u64:\n    effects none\n    return b\n",
  "function bad_mixed(a: u64, b: f64) -> u64:\n    effects none\n    return a + b\n",
  "function bad_mixed(a: u64, b: f64) -> u64:\n    effects none\n" +
    "    var x: f64 = a + 1\n    return a\n",
  "function bad_conversion(a: f64) -> f64:\n    effects none\n    return f64(a)\n",
  "function bad_conversion(a: u32) -> u32:\n    effects none\n    return u32(a)\n",
  "function bad_conversion(a: u32, b: f64) -> u32:\n" +
    "    effects none\n    return i32(b)\n",
  "function bad_mixed_output(a: u32) -> f64:\n" +
    "    effects output 8\n    return f64(a)\n",
  "function bad_late_integer(a: f64) -> f64:\n" +
    "    require 256 > 0\n    effects none\n    var i: u8 = 1\n    return a\n",
  "function bad_late_integer(a: f64) -> f64:\n" +
    "    require -1 < 0\n    effects none\n    var i: u32 = 1\n    return a\n",
  "function bad_i32() -> i32:\n    effects none\n    return 2147483648\n",
  "function bad_i32() -> i32:\n    effects none\n    return -2147483649\n",
  "function bad_i32() -> i32:\n    effects none\n    return -(-2147483648)\n",
  "function bad_i64() -> i64:\n    effects none\n    return 9223372036854775808\n",
  expressionProgram("bad", "00"), expressionProgram("bad", "18446744073709551616"),
  expressionProgram("bad", "42x"),
  expressionProgram("bad", "-1"), expressionProgram("bad", "-(1)"),
  expressionProgram("bad", "-".repeat(49) + "a"),
  expressionProgram("bad", "-".repeat(49) + "1"),
  expressionProgram("bad", "-(-(-1))"),
  "function bad_i32() -> i32:\n    effects none\n    return " + "-".repeat(50) + "2147483648\n",
  arityProgram("bad", "", "a"), arityProgram("bad", "a: u64", "b"),
  arityProgram("bad", "", "a + 1"), arityProgram("bad", "a: u64", "a + b"),
  variableProgram("bad", "x + 1", "x"),
  variableProgram("bad", "a", "y"),
  variableProgram("bad", "a", "x", ""),
  variableProgram("bad", "b", "x", "a: u64"),
  twoVariableProgram("bad", "", "y", "x", "y"),
  twoVariableProgram("bad", "", "1", "y + x", "y"),
  twoVariableProgram("bad", "", "1", "x", "z"),
  namedLocalProgram("bad", "a: u64", [["a", "1"]], "a"),
  namedLocalProgram("bad", "first: u64", [["first", "1"]], "first"),
  arityProgram("bad", "first: u64, first: u64", "first"),
  arityProgram("bad", "return: u64", "return"),
  arityProgram("bad", "pilot_bad: u64", "pilot_bad"),
  arityProgram("bad", Array.from({length: 13}, (_, i) => `arg${i}: u64`).join(", "), "arg0"),
  arityProgram("bad", "first: u64", "second"),
  namedLocalProgram("bad", "", [["bad", "1"]], "bad"),
  namedLocalProgram("bad", "", [["total", "1"], ["total", "2"]], "total"),
  namedLocalProgram("bad", "", [["first", "1"], ["second", "first"], ["first", "2"]], "first"),
  namedLocalProgram("bad", "", [["first", "second"], ["second", "1"]], "second"),
  namedLocalProgram("bad", "",
    Array.from({length: 33}, (_, i) => [`value${i}`, "1"]), "value32"),
  assignmentProgram("bad", "", [], [["unknown", "1"]], "1"),
  assignmentProgram("bad", "a: u64", [], [["a", "1"]], "a"),
  assignmentProgram("bad", "", [["counter", "0"]], [["counter", "unknown"]], "counter"),
  namedLocalProgram("bad", "", [["return", "1"]], "return"),
  namedLocalProgram("bad", "", [["n".repeat(49), "1"]], "1"),
  namedLocalProgram("bad", "", [["total", "1"]], "other"),
  namedLocalProgram("bad", "", [["first", "1"], ["second", "second + 1"]], "first"),
  requirementProgram("bad", "a: u64", "a", [], "a"),
  requirementProgram("bad", "a: u64", "x > 0", [], "a"),
  requirementProgram("bad", "a: u64", "a <", [], "a"),
  requirementProgram("bad", "a: u64", ["a > 0", "x < a"], [], "a"),
  requirementProgram("bad", "", Array(17).fill("1 < 2"), [], "42"),
  requirementProgram("bad", "a: u64, b: u64", "a < b and", [], "a"),
  requirementProgram("bad", "a: u64, b: u64", "a < b or x > 0", [], "a"),
  requirementProgram("bad", "a: u64", "not x > 0", [], "a"),
  requirementProgram("bad", "a: u64", Array(49).fill("a > 0").join(" and "), [], "a"),
  requirementProgram("too_many_nots", "a: u64", "not ".repeat(49) + "true", [], "a"),
  requirementProgram("too_deep_mixed", "a: u64", "not ".repeat(47) + "a + 1 > 0", [], "a"),
  requirementProgram("mixed_groups", "a: u64",
    "(".repeat(200) + "(a + 1) > 0" + ")".repeat(200), [], "a"),
  requirementProgram("too_deep_boolean_group", "a: u64, b: u64",
    "(".repeat(201) + "a < b" + ")".repeat(201), [], "a"),
  "function bad_if(a: u64) -> u64:\n    effects none\n    var result: u64 = 0\n" +
    "    if unknown > 0:\n        result = a\n    return result\n",
  "function bad_if(a: u64) -> u64:\n    effects none\n    var result: u64 = 0\n" +
    "    if a > 0:\n        unknown = a\n    return result\n",
  "function bad_if(a: u64) -> u64:\n    effects none\n    var result: u64 = 0\n" +
    "    if a > 0:\n    return result\n",
  "function bad_if(a: u64) -> u64:\n    effects none\n    var result: u64 = 0\n" +
    "    if a > 0:\n        result = a\n    else:\n    return result\n",
  ...["0", "10001", "unknown"].map(limit =>
    "function bad_loop(a: u64) -> u64:\n    effects none\n    var result: u64 = a\n" +
    `    while result < 3 limit ${limit}:\n        result = result + 1\n` +
    "    return result\n"),
  "function bad_loop(a: u64) -> u64:\n    effects none\n    var result: u64 = a\n" +
    "    while unknown < 3 limit 4:\n        result = result + 1\n    return result\n",
  "function bad_loop(a: u64) -> u64:\n    effects none\n    var result: u64 = a\n" +
    "    while result < 3 limit 4:\n        unknown = result + 1\n    return result\n",
  "function bad_loop(a: u64) -> u64:\n    effects none\n    var result: u64 = a\n" +
    "    while result < 3 limit 4:\n    return result\n",
  "function bad_return(a: u64) -> u64:\n    effects none\n    var result: u64 = a\n" +
    "    if a > 0:\n        return result\n        result = result + 1\n" +
    "    return result\n",
  "function bad_return(a: u64) -> u64:\n    effects none\n" +
    "    if a > 0:\n        return a\n    else:\n        return 0\n" +
    "    return a\n",
  "function bad_for(n: u64) -> u64:\n    effects none\n    var i: u64 = 0\n" +
    "    for i from 0 to n limit 10:\n        i = i + 1\n    return i\n",
  "function bad_for(n: u64) -> u64:\n    effects none\n" +
    "    for i from 0 to n limit 10:\n        return n\n    return n\n",
  "function bad_for(n: u64) -> u64:\n    effects none\n    var i: u64 = 0\n" +
    "    for i from 0 to n limit 0:\n        return n\n    return n\n",
  "function bad_for(n: u64) -> u64:\n    effects none\n    var i: u64 = 0\n" +
    "    for i from 0 to n limit 10:\n    return n\n",
  "function bad_nested_for(n: u64) -> u64:\n    effects none\n    var i: u64 = 0\n" +
    "    for i from 0 to n limit 5:\n" +
    "        if i < n:\n            i = i + 1\n    return i\n",
  "function bad_reused_for(n: u64) -> u64:\n    effects none\n    var i: u64 = 0\n" +
    "    for i from 0 to n limit 5:\n" +
    "        for i from 0 to n limit 5:\n            return n\n    return i\n",
  "function bad_many_branches() -> u64:\n    effects none\n    var x: u64 = 0\n" +
    "    if 1 < 2:\n        x = x + 1\n".repeat(250) + "    return x\n",
  "function bad_many_assignments() -> u64:\n    effects none\n    var x: u64 = 0\n" +
    "    x = x + 1\n".repeat(500) + "    return x\n",
  "function bad_many_array_values() -> u64:\n    effects none\n" +
    "    var a: u64[1999] = [" + Array(1999).fill("1").join(", ") + "]\n    return a[0]\n",
  "function bad_for_assignment_spacing() -> u64:\n    effects none\n" +
    "    var i: u64 = 0\n    for i from 0 to 2 limit 2:\n" +
    "        i=1\n    return i\n",
  expressionProgram("bad", "a +"), expressionProgram("bad", "quotient(a,)"),
  expressionProgram("bad", "(".repeat(201) + "a" + ")".repeat(201)),
  expressionProgram("bad", Array(50).fill("a").join(" + ")),
  expressionProgram("bad", "a").replace("pilot_bad", "n".repeat(49)),
  expressionProgram("bad", "a").replace("pilot_bad", "return"),
  expressionProgram("bad", "a").replace("pilot_bad", "mosaic_bad"),
  expressionProgram("bad", "a").replace("pilot_bad", "1bad"),
  expressionProgram("bad", "a").replace("pilot_bad", "_bad"),
  expressionProgram("bad", "a").replace("pilot_bad", "a"),
  expressionProgram("bad", "a").replace("pilot_bad", "b"),
  variableProgram("bad", "a", "x").replace("pilot_bad", "x"),
  twoVariableProgram("bad", "a: u64, b: u64", "a", "x", "y").replace("pilot_bad", "y"),
  program("bad", "+").replace("effects none", "effects system"),
  "function bad_input() -> u64:\n    effects none\n    return input[0]\n",
  "function bad_input(a: u64) -> u64:\n    effects input 8\n    return a\n",
  "function bad_input() -> u64:\n    effects input 0\n    return 1\n",
  "function bad_input() -> u64:\n    effects input 01\n    return 1\n",
  "function bad_input() -> u64:\n    effects input 2097169\n    return 1\n",
  "function bad_output() -> u64:\n    effects none\n    output[0] = 1\n    return 1\n",
  "function bad_output() -> u64:\n    effects output 0\n    return 0\n",
  "function bad_output() -> u64:\n    effects output 2097169\n    return 0\n",
  "function bad_output() -> u64:\n    effects input 8 output 0\n    return 0\n",
  "function bad_array() -> u64:\n    effects none\n    var buf: u64[0] = 1\n    return 0\n",
  "function bad_array() -> u64:\n    effects none\n    var buf: u64[3] = [1, 2]\n    return 0\n",
  "function bad_array() -> u64:\n    effects none\n    var buf: u64[2] = [1, 2, 3]\n    return 0\n",
  "function bad_output(output: u64) -> u64:\n    effects output 8\n    return output\n",
  "function bad_output() -> u64:\n    effects output 8\n    var output: u64 = 1\n    return output\n",
   "function bad_boolean_chain(a: u64, b: u64) -> u64:\n    effects none\n" +
     "    if a < b == a < b:\n        return 1\n    else:\n        return 0\n",
   "function bad_boolean_chain() -> u64:\n    effects none\n" +
     "    if true == false == true:\n        return 1\n    else:\n        return 0\n",
  program("bad", "-") + "# caf\u00e9\n",
  program("bad", "-") + "# tab\tinside\n"]) {
  const native = spawnSync(executable, [], {input: text});
  if (native.error) throw native.error;
  assert.equal(native.status, 13, text.slice(0, 100));
  assert.equal(native.stdout.length, 0);
  const web = W.instantiate(wasm).run(Buffer.from(text));
  assert.equal(web.halt, 13);
  assert.equal(Buffer.from(web.output).length, 0);
  checks += 4;
  const mapped = spawnSync(executable, [], {input: Buffer.concat([Buffer.from([1]), Buffer.from(text)])});
  assert.equal(mapped.status, 13);
  assert.equal(mapped.stdout.length, 0);
  checks += 2;
}
const oversized = expressionProgram("oversized", `a + ${" ".repeat(131072)}b`);
const tooLargeNative = spawnSync(executable, [], {input: oversized});
assert.equal(tooLargeNative.status, 2);
assert.equal(tooLargeNative.stdout.length, 0);
const tooLargeWeb = W.instantiate(wasm).run(Buffer.from(oversized));
assert.equal(tooLargeWeb.halt, 2);
assert.equal(Buffer.from(tooLargeWeb.output).length, 0);
checks += 4;
const text = program("sum", "+");
const lowered = Calima.toTessera(Calima.parse(text));
const built = build(host, Buffer.from(lowered));
assert.equal(built.halt, 0);
const child = path.join(root, "build", process.platform === "win32" ? "calima-pilot-product.exe" : "calima-pilot-product");
fs.writeFileSync(child, built.output);
if (process.platform !== "win32") fs.chmodSync(child, 0o755);
const input = Buffer.alloc(16);
input.writeBigUInt64LE(7n, 0);
input.writeBigUInt64LE(9n, 8);
const ran = spawnSync(child, [], {input});
if (ran.error) throw ran.error;
assert.equal(ran.status, 0);
assert.equal(ran.stdout.readBigUInt64LE(0), 16n);
checks += 3;
for (const [name, params, expression, inputWord, answer] of [
  ["zero_args", "", "42", null, 42n],
  ["one_arg", "a: u64", "a + 1", 7n, 8n],
]) {
  const text = arityProgram(name, params, expression);
  const lowered = spawnSync(executable, [], {input: text});
  assert.equal(lowered.status, 0);
  const result = build(host, lowered.stdout);
  assert.equal(result.halt, 0);
  const file = path.join(root, "build", `calima-pilot-${name}` + (process.platform === "win32" ? ".exe" : ""));
  fs.writeFileSync(file, result.output);
  if (process.platform !== "win32") fs.chmodSync(file, 0o755);
  const bytes = inputWord === null ? Buffer.alloc(0) : Buffer.alloc(8);
  if (inputWord !== null) bytes.writeBigUInt64LE(inputWord);
  const executed = spawnSync(file, [], {input: bytes});
  assert.equal(executed.status, 0);
  assert.equal(executed.stdout.readBigUInt64LE(0), answer);
  checks += 4;
}
for (const [index, literal] of [
  "1.7976931348623158e308", "2.2250738585072012e-308",
  "0.0e1001", "-0.0e-1001",
].entries()) {
  const text = `function pilot_float_product_${index}() -> f64:\n    effects none\n    return ${literal}\n`;
  const lowered = spawnSync(executable, [], {input: text});
  assert.equal(lowered.status, 0);
  const result = build(host, lowered.stdout);
  assert.equal(result.halt, 0);
  const file = path.join(root, "build", `calima-pilot-float-edge-${index}` +
    (process.platform === "win32" ? ".exe" : ""));
  fs.writeFileSync(file, result.output);
  if (process.platform !== "win32") fs.chmodSync(file, 0o755);
  const executed = spawnSync(file, [], {input: Buffer.alloc(0)});
  assert.equal(executed.status, 0);
  assert.equal(executed.stdout.length, 8);
  assert.equal(executed.stdout.readDoubleLE(0), Number(literal));
  checks += 4;
}
const lowerEdgeTemplate = Calima.toTessera(Calima.parse(
  "function pilot_lower_edge() -> f64:\n    effects none\n    return 2.2250738585072012e-308\n"));
for (const [literal, halt] of [
  ["2.2250738585072011e-308", 17],
  ["2.2250738585072012e-308", 0],
  ["2.225073858507201136057409796709131975934e-308", 17],
  ["2.225073858507201136057409796709131975935e-308", 0],
]) {
  const tessera = lowerEdgeTemplate.replace("2.2250738585072012e-308", literal);
  const result = build(host, Buffer.from(tessera));
  assert.equal(result.halt, halt, literal);
  checks++;
}
const literal = expressionProgram("largest", "18446744073709551615");
const literalBuild = build(host, Buffer.from(Calima.toTessera(Calima.parse(literal))));
assert.equal(literalBuild.halt, 0);
const literalChild = path.join(root, "build", process.platform === "win32" ? "calima-pilot-literal.exe" : "calima-pilot-literal");
fs.writeFileSync(literalChild, literalBuild.output);
if (process.platform !== "win32") fs.chmodSync(literalChild, 0o755);
const literalRun = spawnSync(literalChild, [], {input});
assert.equal(literalRun.status, 0);
assert.equal(literalRun.stdout.readBigUInt64LE(0), (1n << 64n) - 1n);
checks += 3;
const orderedText = fs.readFileSync(path.join(root, "calima/examples/evaluation_order.calima"), "utf8");
const orderedAst = Calima.parse(orderedText);
const orderedLowered = spawnSync(executable, [], {input: orderedText});
assert.equal(orderedLowered.status, 0);
const orderedBuild = build(host, orderedLowered.stdout);
assert.equal(orderedBuild.halt, 0);
const orderedFile = path.join(root, "build", process.platform === "win32" ?
  "calima-pilot-ordered.exe" : "calima-pilot-ordered");
fs.writeFileSync(orderedFile, orderedBuild.output);
if (process.platform !== "win32") fs.chmodSync(orderedFile, 0o755);
for (const [a, halt] of [[0n, 6], [1n, 5]]) {
  const words = Buffer.alloc(16);
  words.writeBigInt64LE(a, 0);
  words.writeBigInt64LE(50000n, 8);
  const executed = spawnSync(orderedFile, [], {input: words});
  assert.equal(executed.status, halt);
  assert.equal(Calima.evaluate(orderedAst, [a, 50000n]).halt, halt);
  checks += 2;
}
checks += 2;
console.log(`RESULT PASS ${checks} Calima Native pilot checks on ${process.platform}: exact lowering, refusals and execution`);
