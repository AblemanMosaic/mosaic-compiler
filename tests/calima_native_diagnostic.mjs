// Compiler-owned refusal hints for the admitted Native Calima pilot.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {calimaStage} from "../tools/calima-native-web.mjs";
import {fileURLToPath} from "node:url";
import {compilerEngine, nativeHostTarget} from "../tools/compiler-engine.mjs";
import * as Calima from "../calima/calima.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const host = nativeHostTarget();
if (!host) throw new Error("Native Calima diagnostic needs Windows or Linux");
const source = fs.readFileSync(path.join(root, "native/calima_diagnostic.hlir"), "ascii");
const engine = compilerEngine(root, host, "compare");
let binary;
try {
  const built = engine.run(Buffer.from(source));
  assert.equal(built.halt, 0);
  binary = Buffer.from(built.output);
} finally { engine.dispose(); }
const work = path.join(root, "build", "calima-diagnostic-test");
fs.mkdirSync(work, {recursive: true});
const executable = path.join(work, process.platform === "win32" ? "diagnostic.exe" : "diagnostic");
fs.writeFileSync(executable, binary);
if (process.platform !== "win32") fs.chmodSync(executable, 0o755);
const wasm = calimaStage("calima_diagnostic");
const header = "function pilot_bad(a: u64, b: u64) -> u64:\n    effects none\n    return ";
const mutationBase = ["function f(n: u64) -> u64:", "    require n > 0",
  "    effects none", "    var x: u64 = n", "    if x < 10:",
  "        x = x + 1", "    return x", ""].join("\n");
const gcdSource = fs.readFileSync(path.join(root, "calima/examples/gcd.calima"), "utf8");
const cases = [
  ...[["(p + 2) == false", "=="], ["true < -9", "<"], ["p and true", "and"],
    ["not (p + 1)", "not"], ["p == 2 < 3", "<"], ["p(p + 1) > 2", "p(", 6],
    ["(p == true) or (missing < 3)", "=="], ["p < (p + 1", ":\n        return p"],
    ["((p == 1) and (true != (p + 2)))", "!="]].map(([condition, token, code = 5]) => [
    "function branch(p: i32) -> i32:\n    effects none\n    if " + condition +
      ":\n        return p\n    else:\n        return 0", code, token, false, 0, true]),
  ...[["(p + true)", "+"], ["quotient(p, false)", "quotient"], ["-true", "-true"],
    ["(p > 0) and (p < 3)", "and"]].map(([expression, token]) => [
    "function branch(p: i32) -> i32:\n    effects none\n    return " + expression,
    5, token, false, 0, true]),
  // One bad comparison under 47 parents reaches the expression limit.
  // The locator must visit both sides without consuming call depth.
  ...["and", "or", "==", "!="].flatMap(op => [false, true].map(left => {
    let condition = "(p == true)";
    for (let i = 0; i < 47; i++) condition = left ?
      "(" + condition + " " + op + " (p == 9))" : "((p == 9) " + op + " " + condition + ")";
    return ["function deep(p: i32) -> i32:\n    effects none\n    if " + condition +
      ":\n        return p\n    else:\n        return 0", 5, "== true", false, 0, true];
  })),
  ...["p == true", "false != p", "(p) != (true)", "(false) == (123)",
    "((p == 9) and (p != true))", "((p == false) or (p < 3))",
    "(p < 1) and (p != true)", "false == (p)"].map(condition => [
    "function branch(p: i32) -> i32:\n    effects none\n    if " + condition +
      ":\n        return p\n    else:\n        return 0",
    5, condition.includes("!=") ? "!=" : "==", false, 0, true]),
  // A terminal pair of branches has no additional return to scan at EOF.
  ...["", "\n", "\n    # done"].flatMap(suffix => {
    const start = "function branch(n: i32) -> i32:\n    effects none\n    if n < 3:\n";
    const tail = "\n    else:\n        return n" + suffix;
    return [
      [start + "        return true" + tail, 5, "true", false, 0, true],
      [start + "        return n" + tail.replace("return n", "return false"), 5, "false", false, 0, true],
      [start + "        if n < 0:\n            return false\n        else:\n            return n" + tail,
        5, "false", false, 0, true],
      [start + "        return true" + tail.replace("return n", "return missing"), 6, "missing"],
    ];
  }),
  ...["<  =", ">  =", "=  =", "!  ="].map(op => [
    mutationBase.replace("n > 0", "n " + op + " 0"),
    op[0] === "!" ? 2 : 5, op, false, "<>".includes(op[0]) ? 3 : 0, true]),
  ...["true", "false"].map(value => [header + "(" + value + " + missing)\n",
    6, "missing", false, 0, true]),
  ...["true", "false"].flatMap(value => [
    [mutationBase.replace("n > 0", "((" + value + ") == (false))")
      .replace("var x: u64 = n", "var x: u64 = " + value), 5, value, true, 0, true],
    [mutationBase.replace("var x: u64 = n", "var x: u64 = " + value), 5, value, false, 0, true],
    [mutationBase.replace("x = x + 1", "x = " + value), 5, value, false, 0, true],
    [header + value + "\n", 5, value, false, 0, true],
  ]),
  [header + "true_value + missing\n", 6, "true_value", false, 0, true],
  ...[["u8", "256"], ["u32", "4294967296"], ["u64", "-(-(-1))"],
    ["i32", "-".repeat(50) + "2147483648"], ["i64", "- - - 9223372036854775809"],
    ["u64", "-(184467440737095516163)"]].map(([type, literal]) => [
      `function signs() -> ${type}:\n    effects none\n    return ${literal}\n`,
      5, literal, false, 0, true]),
  [header + "a - -(184467440737095516163)\n", 5, "-(", false, 0, true],
  ...["--1", "-0", "-(-3)", "a - 1", "a - (1)", "-(1 + 2)", "-quotient(1, b)"].map(expr =>
    [header + expr + " + missing\n", 6, "missing", false, 0, true]),
  [header + "-".repeat(49) + "a\n", 7, "a\n", false, 0, true],
  [header + "- ".repeat(50) + "a\n", 7, "- a\n", false, 0, true],
  [header + "-(".repeat(49) + "b" + ")".repeat(49) + "\n", 7, "b)", false, 0, true],
  ...[49, 50].map(n => [header.replace("    effects none",
    "    require " + "not ".repeat(n) + "true\n    effects none") + "a\n",
    7, n === 49 ? "true" : "not true", false, 0, true]),
  [header.replace("    effects none", "    require " + "not (".repeat(49) +
    "false" + ")".repeat(49) + "\n    effects none") + "a\n", 7, "false", false, 0, true],
  [header.replace("    effects none", "    require " + "not ".repeat(48) +
    "true\n    effects none") + "missing\n", 6, "missing", false, 0, true],
  [gcdSource.replace("limit 100:", "limit 1 0:"), 5, "0:", false, 0, true],
  [gcdSource.replace("limit 100:", "limit 100 "), 3, " \n", false, 0, true],
  [gcdSource.replace("limit 100:\n        t", "limit 100:        t"),
    3, "t = remainder", false, 0, true],
  [gcdSource.replace("remainder(x, y)", "r mainder(x, y)"),
    5, "mainder(", false, 0, true],
  [gcdSource.replace("remainder(x, y)", "rem inder(x, y)"),
    6, "rem inder", false, 0, true],
  [gcdSource.replace("remainder(x, y)", "remainderr(x, y)"),
    6, "remainderr", false, 0, true],
  [gcdSource.replace("remainder(x, y)", "remainder(, y)"),
    5, "(, y)", false, 1, true],
  [gcdSource.replace("remainder(x, y)", "remainder(x, )"),
    5, ", )", false, 2, true],
  [gcdSource.replace("remainder(x, y)", "remainder(x,, y)"),
    5, ",, y)", false, 1, true],
  [gcdSource.replace("remainder(x, y)", "remainder(x, y,)"),
    5, "y,)", false, 1, true],
  [gcdSource.replace("remainder(x, y)", "remainder(x y)"),
    5, "x y)", false, 2, true],
  [gcdSource.replace("remainder(x, y)", "remainder(x +, y)"),
    5, "+, y)", false, 1, true],
  [gcdSource.replace("remainder(x, y)", "remainder(x, y +)"),
    5, "+)", false, 1, true],
  [gcdSource.replace("remainder(x, y)", "quotient(, y)"),
    5, "(, y)", false, 1, true],
  [gcdSource.replace("remainder(x, y)", "quotient(x, )"),
    5, ", )", false, 2, true],
  [gcdSource.replace("remainder(x, y)", "quotient(x y)"),
    5, "x y)", false, 2, true],
  [gcdSource.replace("a > 0 or", "a >  or"), 5, "or b > 0", false, 0, true],
  [gcdSource.replace("while y != 0 limit", "while y !=  limit"),
    5, "limit 100", false, 0, true],
  [gcdSource.replace("while y != 0 limit", "while y != 0 imit"),
    5, "imit 100", false, 0, true],
  [mutationBase.replace("x = x + 1", "x == x + 1"), 3, "x == x", false, 0, true],
  [mutationBase.replace("x = x + 1", "x =  + 1"), 5, "+ 1", false, 0, true],
  [mutationBase.replace("x = x + 1", "x = x  1"), 5, "1\n", false, 0, true],
  [mutationBase.replace("x = x + 1", "x = x + "), 5, " \n", false, 0, true],
  [mutationBase.replace("\n    return x", "\n     return x"),
    3, "return x", false, 0, true],
  [mutationBase.replace("x = x + 1", "x = x ++ 1"), 5, "++", false, 1, true],
  [mutationBase.replace("require n > 0", "require n  0"), 5, "0\n", false, 0, true],
  [mutationBase.replace("require n > 0", "require n > 00"), 5, "00", false, 0, true],
  [mutationBase.replace("    var x", "     var x"), 3, "var x", false, 0, true],
  [mutationBase.replace("    var x", "    ar x"), 3, "ar x", false, 0, true],
  [mutationBase.replace("    var x:", "    varx:"), 3, "varx:", false, 0, true],
  [mutationBase.replace("u64 = n", "u64 == n"), 3, "== n", false, 0, true],
  [mutationBase.replace("u64 = n", "u64 = "), 5, " \n", false, 0, true],
  [mutationBase.replace("if x < 10:", "if x < 10 "), 3, " \n", false, 0, true],
  [mutationBase.replace("if x < 10:", "if x < 10::"), 3, "::", false, 1, true],
  [mutationBase.replace("if x < 10:\n        x", "if x < 10:        x"),
    3, "x = x", false, 0, true],
  [mutationBase.replace("\n        x = x + 1", "\n       x = x + 1"),
    3, "if x", false, 0, true],
  [mutationBase.replace("\n        x = x + 1", "\n         x = x + 1"),
    3, "x = x", false, 0, true],
  ["functon f(n: u64) -> u64:\n    effects none\n    return n\n",
    3, "functon", false, 0, true],
  [" function f(n: u64) -> u64:\n    effects none\n    return n\n",
    3, "function f", false, 0, true],
  ["f!nction f(n: u64) -> u64:\n    effects none\n    return n\n",
    2, "!", false, 0, true],
  ["function fn: u64) -> u64:\n    effects none\n    return 1\n",
    4, "fn:", false, 0, true],
  ["function f(n: u644) -> u64:\n    effects none\n    return n\n",
    3, "u644", false, 0, true],
  ["function f(n: u64) -> u64 \n    effects none\n    return n\n",
    3, " \n", false, 0, true],
  ["function f(n: u64) -> u64:    require n > 0\n" +
    "    effects none\n    return n\n",
    3, "require", false, 0, true],
  ["function f(n: u64) -> u64:\n    effectss none\n    return n\n",
    3, "effectss", false, 0, true],
  ["function f(n: u64) -> u64:\n    effects nonee\n    return n\n",
    3, "nonee", false, 0, true],
  ["function partial(", 3, "(", false, 1],
  [header + "a / b\n", 5, "/"],
  ["function return(a: u64) -> u64:\n    effects none\n    return a\n", 4, "return("],
  ["function mosaic_bad(a: u64) -> u64:\n    effects none\n    return a\n", 4, "mosaic_bad"],
  ["function 1bad(a: u64) -> u64:\n    effects none\n    return a\n", 4, "1bad"],
  [header + "z\n", 6, "z\n"],
  ["function   calc ( a :u64 , b: u64 ) -> u64 :\n    effects none\n" +
    "    return unknown\n", 6, "unknown"],
  ["function calc() -> u64:\n    require(missing>0)\n    effects none\n    return 1\n",
    6, "missing"],
  ["function calc(a: u64) -> u64:\n    effects none\n    if(a>0):\n" +
    "        return unknown\n    return a\n", 6, "unknown"],
  ["function calc(x: i32) -> i32:\n    effects none\n" +
    "    if (x == 0):\n        return 0\n    else:\n        return missing",
    6, "missing", false, 0, true],
  ["function calc() -> u64:\n    effects none\n    if missing:\n" +
    "        return 1\n    return 0\n", 6, "missing", false, 0, true],
  ["function calc() -> u64:\n    effects none\n    while missing limit 2:\n" +
    "        return 1\n    return 0\n", 6, "missing", false, 0, true],
  ["function calc(x: u64) -> u64:\n    effects none\n    if x:\n" +
    "        return 1\n    return 0\n", 5, "if x:", false, 3, true],
  ["function calc(x: u64) -> u64:\n    effects none\n    while x limit 2:\n" +
    "        return 1\n    return 0\n", 5, "while x limit", false, 6, true],
  ["function calc() -> u64:\n    effects none\n    if-1.0 < 0.0:\n" +
    "        return missing\n    return 0\n", 6, "missing", false, 0, true],
  ["function calc() -> u64:\n    effects none\n    while-1.0 < 0.0 limit 1:\n" +
    "        return missing\n    return 0\n", 6, "missing", false, 0, true],
  ["function calc() -> i64:\n    effects none\n    if true and(unknown < 1):\n" +
    "        return 1\n    return 0\n", 6, "unknown", false, 0, true],
  ["function calc() -> i64:\n    effects none\n    if true and-1 < unknown:\n" +
    "        return 1\n    return 0\n", 6, "unknown", false, 0, true],
  ["function calc() -> i64:\n    effects none\n    if not(unknown < 1):\n" +
    "        return 1\n    return 0\n", 6, "unknown", false, 0, true],
  ["function calc() -> f64:\n    effects none\n" +
    "    var x: f64 = 1.0\n    if -x != ffloor(-1.0):\n" +
    "        return x\n    return missing\n", 6, "missing", false, 0, true],
  ["function calc() -> u64:\n    effects none\n    return(missing)\n", 6, "missing"],
  ["function calc() -> u64:\n    effects none\n" +
    "    var x: u64 = 0\n    var total: u64 = 0\n" +
    "    for  x  from  0  to  3  limit  3 :\n" +
    "        total = total + x\n    return missing\n", 6, "missing"],
  ["function calc() -> u64:\n    effects none\n" +
    "    var x: u64 = 0\n    var total: u64 = 0\n" +
    "    for x from(0)to(3)limit 3:\n" +
    "        total = total + x\n    return missing\n", 6, "missing"],
  ["function calc() -> u64:\n    effects none\n" +
    "    var x: u64 = 0\n    var from: u64 = 0\n" +
    "    var to: u64 = 3\n    var total: u64 = 0\n" +
    "    for x from from to to limit 3:\n" +
    "        total = total + x\n    return missing\n", 6, "missing"],
  ["function calc() -> u64:\n    effects none\n" +
    "    var x: u64 = 0\n    var total: u64 = 0\n" +
    "    for x from(0)to(3)limit 0 :\n" +
    "        total = total + x\n    return total\n", 7, "0 :"],
  ["function calc ( a : u64 ) -> u64 =\n    effects none\n    return a\n", 3, "=\n"],
  [header.replace("effects none", "effects system") + "a\n", 3, "system"],
  ["function calc() -> u64:\n    effects   none\n    return unknown\n", 6, "unknown"],
  ["function calc() -> u64:\n    effects  input   8\n    return unknown\n", 6, "unknown"],
  ["function calc() -> u64:\n    effects  output   4 # declaration\n    return unknown\n", 6, "unknown"],
  ["function calc() -> u64:\n    effects  input   0\n    return 1\n", 7, "0\n"],
  ["function calc() -> u64:\n    effects input8\n    return 1\n", 3, "8\n"],
  ["function calc() -> u64:\n    effects output4\n    return 1\n", 3, "4\n"],
  ["function calc() -> u64:\n    effects input 8output 4\n    return unknown\n", 6, "unknown"],
  [header + "a +\n", 5, "\n", true],
  [header + "(".repeat(201) + "a" + ")".repeat(201) + "\n", 7, "(", true, 0, true],
  ...[21, 200].map(n => [header + "(".repeat(n) + "missing" + ")".repeat(n) + "\n",
    6, "missing", false, 0, true]),
  [header + "quotient(" + "(".repeat(200) + "missing" + ")".repeat(200) + ", b)\n",
    6, "missing", false, 0, true],
  [header.replace("    effects none", "    require " + "(".repeat(200) + "a > 0" +
    ")".repeat(200) + "\n    effects none") + "missing\n", 6, "missing", false, 0, true],
  ["function pilot_bad() -> u64:\n    effects none\n    var x: u64 = a\n    return x\n", 6, "a\n"],
  ["function pilot_bad() -> u64:\n    effects none\n    var y: u64 = 1\n    var y: u64 = 2\n    return y\n", 6, "y: u64", true],
  ["function calc(a: u64) -> u64:\n    effects none\n    var total: u64 = a + 1\n    return total / 2\n", 5, "/"],
  ["function calc() -> u64:\n    effects none\n    var left: u64 = 1\n    var right: u64 = left + 1\n    return z\n", 6, "z\n"],
  ["function calc() -> u64:\n    effects none\n    var Total: u64 = 1\n    return 1\n", 6, "Total"],
  [header + "é\n", 2, "é"],
  ["function pilot_bad(a: u64) -> u64:\n    require x > 0\n    effects none\n    return a\n", 6, "x >"],
  ["function pilot_bad(a: u64) -> u64:\n    require a / 2 > 0\n    effects none\n    return a\n", 5, "/"],
  ["function pilot_bad(a: u64) -> u64:\n    require a <\n    effects none\n    return a\n", 5, "a <\n", false, 3],
  ["function pilot_bad(a: u64, b: u64) -> u64:\n    require a > 0 and z < b\n    effects none\n    return a\n", 6, "z <"],
  ["function pilot_bad(a: u64, b: u64) -> u64:\n    require a > 0 or b / 2 < a\n    effects none\n    return a\n", 5, "/"],
  ["function pilot_bad(a: u64) -> u64:\n    require not x > 0\n    effects none\n    return a\n", 6, "x >"],
  ["function pilot_bad(a: u64) -> u64:\n    require a > 0\n    require x < a\n    effects none\n    return a\n", 6, "x <"],
  ["function pilot_bad() -> u64:\n" + "    require 1 < 2\n".repeat(17) +
    "    effects none\n    return 42\n", 7, "require", true],
  ["function calc(first: u64, second: u64) -> u64:\n    effects none\n    return unknown\n", 6, "unknown"],
  ["function calc(first: u64, second: u64) -> u64:\n    require first < unknown\n    effects none\n    return first\n", 6, "unknown"],
  ["function calc(first: u64, first: u64) -> u64:\n    effects none\n    return first\n", 6, "first:", true],
  ["function calc(first: u64) -> u64:\n    effects none\n    var first: u64 = 1\n    return first\n", 6, "first:", true],
  ["function calc() -> u64:\n    effects none\n    var first: u64 = 1\n    var second: u64 = first + 1\n    var third: u64 = unknown\n    return third\n", 6, "unknown"],
  ["function calc() -> u64:\n    effects none\n    var first: u64 = second\n    var second: u64 = 1\n    return first\n", 6, "second"],
  ["function calc() -> u64:\n    effects none\n    var first: u64 = 1\n    var second: u64 = 2\n    var first: u64 = 3\n    return first\n", 6, "first:", true],
  ["function calc() -> u64:\n    effects none\n" +
    Array.from({length: 33}, (_, i) => `    var value${i}: u64 = 1\n`).join("") +
    "    return value32\n", 7, "value32:", true],
  ["function calc(a: u64) -> u64:\n    effects none\n    a = 1\n    return a\n", 6, "a ="],
  ["function calc() -> u64:\n    effects none\n    unknown = 1\n    return 1\n", 6, "unknown ="],
  ["function calc() -> u64:\n    effects none\n    var counter: u64 = 0\n    counter = unknown\n    return counter\n", 6, "unknown"],
  ["function calc() -> u64:\n    effects none\n    var counter: u64 = 0\n" +
    "    counter = counter + 1\n".repeat(65) + "    counter = unknown\n    return counter\n", 6, "unknown"],
  ["function calc() -> u64:\n    effects none\n    var counter: u64 = 0\n" +
    "    if 1 < 2:\n" + "        counter = counter + 1\n".repeat(65) +
    "        counter = unknown\n    return counter\n", 6, "unknown"],
  ["function calc() -> u64:\n    effects none\n    var counter: u64 = 0\n" +
    "    counter=1\n    counter  =  unknown\n    return counter\n", 6, "unknown"],
  ["function calc() -> u64:\n    effects none\n" +
    "    var   counter :u64=0\n    return unknown\n", 6, "unknown"],
  ["function calc() -> u64:\n    effects none\n" +
    "    var values : u64 [ 2 ]= [1, 2]\n    return unknown\n", 6, "unknown"],
  ["function calc() -> u64:\n    effects none\n" +
    "    var values : u64 [ 2 ]= [1, unknown]\n    return values[0]\n", 6, "unknown"],
  ["function calc() -> u64:\n    effects none\n" +
    "    var values: u64[2] = [1, 2]\n    values [ 0 ] = 3\n" +
    "    return missing\n", 6, "missing"],
  ["function calc() -> u64:\n    effects none\n" +
    "    var values: u64[2] = [1, 2]\n    values [ missing ] = 3\n" +
    "    return values[0]\n", 6, "missing"],
  ["function calc() -> u64:\n    effects output 2\n" +
    "    output [ 0 ] = 7\n    return missing\n", 6, "missing"],
  ["function calc() -> u64:\n    effects output 2\n" +
    "    output [ missing ] = 7\n    return 1\n", 6, "missing"],
  ["function calc() -> u64:\n    effects none\n" +
    "    output [ 0 ] = 7\n    return missing\n", 6, "output ["],
  ["function calc() -> u64:\n    effects none\n    var i: u64 = 0\n" +
    "    for i from 0 to 2 limit 2:\n        i=1\n    return i\n", 6, "i=1"],
  ["function calc(a: u64) -> u64:\n    effects none\n    var result: u64 = 0\n" +
    "    if unknown > 0:\n        result = a\n    return result\n", 6, "unknown >"],
  ["function calc(a: u64) -> u64:\n    effects none\n    var result: u64 = 0\n" +
    "    if a > 0:\n        unknown = a\n    return result\n", 6, "unknown ="],
  ["function calc(a: u64) -> u64:\n    effects none\n    var result: u64 = 0\n" +
    "    if a > 0:\n        result = a / 2\n    return result\n", 5, "/"],
  ["function calc(a: u64) -> u64:\n    effects none\n    var result: u64 = 0\n" +
    "    if a > 0:\n    return result\n", 3, "if a > 0:", false, 0, true],
  ["function calc(a: u64) -> u64:\n    effects none\n    var result: u64 = 0\n" +
    "    if a > 0:\n        result = a\n    else:\n    return result\n", 3, "else:", false, 0, true],
  ["function calc(a: u64) -> u64:\n    effects none\n    var result: u64 = 0\n" +
    "    if a > 0:\n        result = a\n    else :\n        result = unknown\n    return result\n", 6, "unknown"],
  ["function calc(a: u64) -> u64:\n    effects none\n    var result: u64 = a\n" +
    "    while unknown < 3 limit 4:\n        result = result + 1\n    return result\n", 6, "unknown <"],
  ["function calc(a: u64) -> u64:\n    effects none\n    var result: u64 = a\n" +
    "    while result < 3 limit 4:\n        unknown = result + 1\n    return result\n", 6, "unknown ="],
  ["function calc(a: u64) -> u64:\n    effects none\n    var result: u64 = a\n" +
    "    while  result<3  limit 4 :\n        result = unknown\n    return result\n", 6, "unknown"],
  ["function calc(a: u64) -> u64:\n    effects none\n    var result: u64 = a\n" +
    "    while  result<3  limit 0 :\n        result = result + 1\n    return result\n", 7, "0 :"],
  ["function calc(a: u64) -> u64:\n    effects none\n    var result: u64 = a\n" +
    "    while(result<3)limit 4:\n        result = unknown\n    return result\n", 6, "unknown"],
  ["function calc(a: u64) -> u64:\n    effects none\n    var result: u64 = a\n" +
    "    while result<3limit 4:\n        result = unknown\n    return result\n", 6, "unknown"],
  ["function calc(a: u64) -> u64:\n    effects none\n    var result: u64 = a\n" +
    "    while result < 3 limit 0:\n        result = result + 1\n    return result\n", 7, "0:\n"],
  ["function calc(a: u64) -> u64:\n    effects none\n    var result: u64 = a\n" +
    "    while result < 3 limit 10001:\n        result = result + 1\n    return result\n", 7, "10001:"],
  ["function calc(a: u64) -> u64:\n    effects none\n    var result: u64 = a\n" +
    "    while result < 3 limit x:\n        result = result + 1\n    return result\n", 5, "x:\n"],
  ["function calc(a: u64) -> u64:\n    effects none\n    var result: u64 = a\n" +
    "    while result < 3 limit 4:\n    return result\n", 3,
    "while result < 3", false, 0, true],
  ["function calc(a: u64) -> u64:\n    effects none\n    if a > 0:\n" +
    "        return a / 2\n    return a\n", 5, "/"],
  ["function calc(a: u64) -> u64:\n    effects none\n    var result: u64 = a\n" +
    "    if a > 0:\n        return result\n        result = result + 1\n" +
    "    return result\n", 3, "        result ="],
  ["function calc(a: u64) -> u64:\n    require true\n    effects none\n" +
    "    return unknown\n", 6, "unknown"],
  ["function calc(false_value: u64) -> u64:\n" +
    "    require false_value < unknown\n    effects none\n" +
    "    return false_value\n", 6, "unknown"],
  ["function calc(a: u64) -> u64:\n    effects none\n    var result: u64 = a\n" +
    "    if false:\n        result = unknown\n    return result\n", 6, "unknown"],
  ["function calc(a: u64, b: u64) -> u64:\n    require (a < b)\n    effects none\n" +
    "    return unknown\n", 6, "unknown"],
  ["function calc(a: u64, b: u64) -> u64:\n    effects none\n    var result: u64 = a\n" +
    "    if (a < b) and (b > 0):\n        result = unknown\n    return result\n", 6, "unknown"],
  ["function calc(a: u64, b: u64) -> u64:\n    effects none\n" +
    "    if (a < b) == not b < a:\n        return a\n" +
    "    else:\n        return unknown\n", 6, "unknown"],
  ["function calc(a: u64, b: u64) -> u64:\n    effects none\n" +
    `    if ${"(".repeat(15)}(a < b) == not b < a${")".repeat(15)}:\n` +
    "        return a\n    else:\n        return unknown\n", 6, "unknown"],
  ["function calc(a: u64, b: u64) -> u64:\n    effects none\n" +
    "    if (a + 1) * b > 3:\n        return a\n" +
    "    else:\n        return unknown\n", 6, "unknown"],
  ["function calc(a: u64, b: u64) -> u64:\n    require (a < b and b > 0)\n" +
    "    effects none\n    return unknown\n", 6, "unknown"],
  ["function calc(n: u64) -> u64:\n    effects none\n" +
    "    for i from 0 to n limit 5:\n        return n\n    return n\n", 6, "i from"],
  ["function calc(n: u64) -> u64:\n    effects none\n    var i: u64 = 0\n" +
    "    for i from unknown to n limit 5:\n        return n\n    return n\n", 6, "unknown to"],
  ["function calc(n: u64) -> u64:\n    effects none\n    var i: u64 = 0\n" +
    "    for i from 0 to n limit 0:\n        return n\n    return n\n", 7, "0:\n"],
  ["function calc(n: u64) -> u64:\n    effects none\n    var i: u64 = 0\n" +
    "    for i from 0 to n limit 5:\n        i = i + 1\n    return i\n", 6, "        i =" , false, 8],
  ["function calc(n: u64) -> u64:\n    effects none\n    var i: u64 = 0\n" +
    "    for i from 0 to n limit 5:\n    return i\n", 3,
    "for i from 0", false, 0, true],
  ...["i32", "i64", "u8", "u32", "f64"].map(type => [
    `function calc(a: ${type}) -> ${type}:\n    effects none\n    return missing\n`,
    6, "missing"
  ]),
  ["function calc(a: i32) -> i32:\n    effects none\n    var total: i32 = a\n    return missing\n",
    6, "missing"],
  ...["input 8", "output 8", "input 8 output 12"].map(effect => [
    `function calc() -> u64:\n    effects ${effect}\n    return missing\n`,
    6, "missing"
  ]),
  ["function calc() -> u64:\n    effects input 0\n    return 1\n", 7, "0\n"],
  ["function calc() -> u64:\n    effects input 08\n    return 1\n", 3, "08"],
  ["function calc() -> u64:\n    effects output 2097169\n    return 1\n", 7, "2097169", false, 0, true],
  ["function calc() -> u64:\n    effects input " + "9".repeat(1000) + "\n    return 1\n",
    7, "999", false, 0, true],
  ["function calc() -> u64:\n    effects none\n    var xs: u64[10001] = 0\n    return 0\n",
    7, "10001", false, 0, true],
  ["function calc() -> u64:\n    effects none\n    while true limit 000010001:\n        return 1\n    return 0\n",
    7, "000010001", false, 0, true],
  ["function calc() -> u64:\n    effects input abc\n    return 1\n", 3, "abc"],
  ...["1.5e-3", "1e3", "0.0", "1.234567890123456789"].map(literal => [
    `function calc(a: f64) -> f64:\n    effects none\n    var factor: f64 = ${literal}\n    return missing\n`,
    6, "missing"
  ]),
  ["function calc() -> f64:\n    effects none\n" +
    "    var factor: f64 = 4294967296.0 / 2.0e-300 # note\n    return missing\n",
    6, "missing"],
  ["function calc() -> f64:\n    effects none\n" +
    "    var factor: f64 = 1.0 / 2.0 / 4.0\n    return missing\n",
    6, "missing"],
  ["function calc() -> u64:\n    effects none\n" +
    "    var factor: u64 = 1 / 2 + missing\n    return factor\n",
    5, "/"],
  ["function calc() -> f64:\n    effects none\n" +
    "    var factor: f64 = 1.0 / 2 + missing\n    return factor\n",
    5, "/"],
  ["function calc(a: i64) -> i64:\n    effects none\n" +
    "    var count: i64 = a\n    if count > 0:\n\n" +
    "        count = count + 1\n\n    return missing\n",
    6, "missing"],
  ["function calc(a: i64) -> i64:\n    effects input 7 output 12\n" +
    "    var count: i64 = a\n    var factor: f64 = 1.0\n" +
    "    if count > 0:  \n        if count > 1:\n" +
    "            for count from 1 to length(input) limit 3:\n" +
    "                factor = 2.5\n            factor = factor / factor\n" +
    "        else:\n            count = count + input[2]\n" +
    "    return missing\n", 6, "missing"],
  ["function calc(a: i64) -> i64:\n    effects none\n" +
    "    var count: i64[4] = 0\n    var index: i64 = a\n" +
    "    if a > 0:\n        for index from 1 to length(count) limit 3:\n" +
    "            count[0] = index\n    return missing\n", 6, "missing"],
  ["function calc(a: u64) -> u64:\n    effects none\n" +
    Array.from({length: 14}, (_, depth) =>
      `${" ".repeat(4 + depth * 4)}if a > 0:\n`).join("") +
    `${" ".repeat(60)}return a\n    return missing\n`, 6, "missing"],
  ["function calc(a: u64) -> u64:\n    effects none\n" +
    Array.from({length: 14}, (_, depth) => `    var i${depth}: u64 = 0\n`).join("") +
    Array.from({length: 14}, (_, depth) =>
      `${" ".repeat(4 + depth * 4)}for i${depth} from 0 to 1 limit 1:\n`).join("") +
    `${" ".repeat(60)}return a\n    return missing\n`, 6, "missing"],
  ["function calc() -> f64:\n    effects none\n    return 1.\n", 5, ".\n", false, 1],
  ["function calc() -> f64:\n    effects none\n    return 1e\n", 5, "e\n", true, 1],
  ["function calc() -> f64:\n    effects none\n    return 01.5\n", 5, "01.5"],
  ["function calc() -> u64:\n    effects none\n    return missing", 6, "missing"],
  ["function calc() -> u64:\n\n# header comment\n    require true\n\n" +
    "# requirement comment\n    effects none\n\n# effects comment\n" +
    "    var x: u64 = 1\n\n# local comment\n" +
    "    var y: u64 = x\n    return missing\n", 6, "missing"],
  ["function calc(a: i32) -> i32:\n    effects none\n    return missing", 6, "missing"],
  ["#" + "x".repeat(60000) + "\nfunction calc() -> u64:\n    effects none\n    return missing",
    6, "missing"],
  ...["fsqrt(4.0)", "ffma(1.0, 2.0, 3.0)", "f64(4)"].map(expression => [
    `function calc() -> f64:\n    effects none\n    var factor: f64 = ${expression}\n    return missing\n`,
    6, "missing"
  ]),
  ["function calc(x: f64) -> f64:\n    effects none\n" +
    "    var y: f64 = x / (x + 1.0)\n    return missing\n", 6, "missing"],
  ["function calc(x: f64) -> f64:\n    effects none\n" +
    "    var y: f64 = x / f64(2)\n    return missing\n", 6, "missing"],
  ["function calc(x: f64) -> f64:\n    effects none\n" +
    "    var y: f64 = x / -2.0\n    return missing\n", 6, "missing"],
  ["function calc(a: f64) -> f64:\n    effects none\n" +
    "    var index: u64 = 0\n    var y: f64 = f64(2) / a\n" +
    "    return missing\n", 6, "missing", false, 0, true],
  ["function calc(a: f64) -> f64:\n    effects none\n" +
    "    var index: u64 = 0\n    var values: f64[2] = 1.0\n" +
    "    var y: f64 = a / values[0]\n    return missing\n",
    6, "missing", false, 0, true],
  ["function calc(a: f64) -> f64:\n    effects none\n" +
    "    var index: u64 = 0\n    var values: f64[2] = 1.0\n" +
    "    var y: f64 = values[0] / a\n    return missing\n",
    6, "missing", false, 0, true],
  ["function calc() -> i32:\n    effects none\n" +
    "    return i32(1.0) / 2.0\n", 5, "/", false, 0, true],
];
let checks = 1;
for (const [text, code, marker, last = false, shift = 0, checkReference = false] of cases) {
  const input = Buffer.from(text);
  const position = (last ? text.lastIndexOf(marker) : text.indexOf(marker)) + shift;
  assert.ok(position >= 0);
  const before = Buffer.from(text.slice(0, position)).toString("utf8");
  const line = before.split("\n").length;
  const column = before.length - before.lastIndexOf("\n");
  const expected = {schema: "mosaic.calima-native-diagnostic.v1", code, line, column};
  if (checkReference || text.includes("for count from 1 to length(input)") ||
      text.includes("for index from 1 to length(count)") ||
      text.includes(`${" ".repeat(60)}return a`)) {
    let reference;
    try { Calima.toTessera(Calima.parse(text)); }
    catch (error) { reference = error; }
    assert.equal(reference?.name, "CalimaError", text);
    assert.deepEqual({line: reference.line, column: reference.column},
      {line, column}, text);
    checks += 2;
  }
  const native = spawnSync(executable, [], {input, windowsHide: true});
  assert.equal(native.status, 0, native.stderr.toString());
  assert.deepEqual(JSON.parse(native.stdout.toString()), expected, text);
  const web = wasm.run(input);
  assert.equal(web.halt, 0);
  assert.deepEqual(JSON.parse(Buffer.from(web.output).toString()), expected, text);
  checks += 4;
}
// Numeric widths belong to the primary type checker. The fallback alone
// must still provide a record if no Boolean or binding hint is available.
const unlocated = Buffer.from("function f(p: i32) -> i32:\n    effects none\n" +
  "    if p < 2:\n        return p\n    else:\n        return 0.5");
const fallback = spawnSync(executable, [], {input: unlocated, windowsHide: true});
assert.equal(fallback.status, 0);
assert.deepEqual(JSON.parse(fallback.stdout), {
  schema: "mosaic.calima-native-diagnostic.v1", code: 8, line: 0, column: 0
});
const webFallback = wasm.run(unlocated);
assert.equal(webFallback.halt, 0);
assert.deepEqual(Buffer.from(webFallback.output), fallback.stdout);
checks += 4;
const calleeMetadata = Buffer.concat([
  Buffer.from([4, 1, 6]), Buffer.from("helper"), Buffer.from([1, 1, 1, 1])
]);
const postCall = "function main(y: u64) -> u64:\n    effects none\n" +
  "    return helper(y) + missing\n";
const postCallInput = Buffer.concat([calleeMetadata, Buffer.from(postCall)]);
const postCallColumn = postCall.split("\n")[2].indexOf("missing") + 1;
const postCallExpected = {schema: "mosaic.calima-native-diagnostic.v1",
  code: 6, line: 3, column: postCallColumn};
const postCallNative = spawnSync(executable, [], {input: postCallInput, windowsHide: true});
assert.equal(postCallNative.status, 0);
assert.deepEqual(JSON.parse(postCallNative.stdout.toString()), postCallExpected);
const postCallWeb = wasm.run(postCallInput);
assert.equal(postCallWeb.halt, 0);
assert.deepEqual(JSON.parse(Buffer.from(postCallWeb.output).toString()), postCallExpected);
checks += 4;
const manyMetadata = Buffer.concat([
  Buffer.from([4, 20]),
  ...Array.from({length: 20}, (_, i) => {
    const name = Buffer.from(`leaf${i}`);
    return Buffer.concat([Buffer.from([name.length]), name, Buffer.from([1, 1, 0])]);
  }),
]);
const manySource = "function main() -> u64:\n    effects none\n" +
  "    return leaf19(1)\n";
const manyExpected = {schema: "mosaic.calima-native-diagnostic.v1",
  code: 5, line: 3, column: manySource.split("\n")[2].indexOf("leaf19") + 1};
const manyInput = Buffer.concat([manyMetadata, Buffer.from(manySource)]);
const manyNative = spawnSync(executable, [], {input: manyInput, windowsHide: true});
assert.equal(manyNative.status, 0);
assert.deepEqual(JSON.parse(manyNative.stdout.toString()), manyExpected);
const manyWeb = wasm.run(manyInput);
assert.equal(manyWeb.halt, 0);
assert.deepEqual(JSON.parse(Buffer.from(manyWeb.output).toString()), manyExpected);
checks += 4;
const signatureOnly = "function main(y: u64) -> u64:\n    effects none\n" +
  "    return helper(y, y)\n";
const signatureInput = Buffer.concat([calleeMetadata, Buffer.from(signatureOnly)]);
const signatureExpected = {schema: "mosaic.calima-native-diagnostic.v1",
  code: 5, line: 3, column: 12};
const signatureNative = spawnSync(executable, [], {input: signatureInput, windowsHide: true});
assert.equal(signatureNative.status, 0);
assert.deepEqual(JSON.parse(signatureNative.stdout.toString()), signatureExpected);
const signatureWeb = wasm.run(signatureInput);
assert.equal(signatureWeb.halt, 0);
assert.deepEqual(JSON.parse(Buffer.from(signatureWeb.output).toString()), signatureExpected);
checks += 4;
const groupedInput = Buffer.concat([calleeMetadata, Buffer.from(
  "function main(y: u64) -> u64:\n    effects none\n    return helper((y))\n")]);
const groupedNative = spawnSync(executable, [], {input: groupedInput, windowsHide: true});
assert.equal(groupedNative.status, 0);
assert.equal(groupedNative.stdout.length, 0);
const groupedWeb = wasm.run(groupedInput);
assert.equal(groupedWeb.halt, 0);
assert.equal(Buffer.from(groupedWeb.output).length, 0);
checks += 4;
// Every single deletion and selected insertion, including cases that remain valid.
const callEdits = new Set();
for (const call of ["remainder(x, y)", "quotient(x, y)"]) {
  for (let i = 0; i <= call.length; i++) {
    const left = call.slice(0, i), right = call.slice(i);
    if (right) callEdits.add(left + right.slice(1));
    for (const char of " ,()+x0") callEdits.add(left + char + right);
  }
}
const frontend = calimaStage("calima_pilot");
let accepted = 0, refused = 0;
for (const expression of callEdits) {
  const text = gcdSource.replace("remainder(x, y)", expression);
  const input = Buffer.from(text);
  let expected, error;
  try { expected = Calima.toTessera(Calima.parse(text)); }
  catch (e) { if (e.name !== "CalimaError") throw e; error = e; }
  const result = frontend.run(input);
  if (!error) {
    assert.equal(result.halt, 0, expression);
    assert.equal(Buffer.from(result.output).toString(), expected, expression);
    accepted++;
    continue;
  }
  assert.notEqual(result.halt, 0, expression);
  const web = wasm.run(input);
  assert.equal(web.halt, 0, expression);
  const location = JSON.parse(Buffer.from(web.output).toString());
  assert.deepEqual([location.line, location.column], [error.line, error.column], expression);
  const native = spawnSync(executable, [], {input, windowsHide: true});
  assert.equal(native.status, 0, expression);
  assert.deepEqual(JSON.parse(native.stdout.toString()), location, expression);
  refused++;
}
console.log(`Calima call edits: ${accepted} exact lowerings, ${refused} refusal locations`);
// Reuse both Mosaic-built WebAssembly instances for the larger edit set.
// The host cases above cover representative syntax and type failures.
const conditions = new Set();
for (const text of ["p < 9", "(p == 9) or (p == 0)", "((p > 1) and (p != 2))",
  "((p + 3) == (p - 4))", "((p < 5) == (p != 0))", "(not (p == 1)) or (p > 2)",
  "((p == true) or (p < 3))", "(p != 0) and (p < 9) or (p > 10)"]) {
  for (let i = 0; i <= text.length; i++) {
    for (const token of ["", "p", "<", "(", ")", "9", "true", "missing", "!=", "==", "_",
      "-", " + ", "not ", " and ", " or ", " "]) {
      for (const remove of [0, 1])
        conditions.add(text.slice(0, i) + token + text.slice(i + remove));
    }
  }
}
let valid = 0, rejected = 0;
for (const condition of conditions) {
  const text = "function demo(p: i32) -> i32:\n    effects none\n    if " + condition +
    ":\n        return p\n    else:\n        return p";
  const input = Buffer.from(text);
  const result = frontend.run(input);
  let expected;
  try { expected = Calima.toTessera(Calima.parse(text)); }
  catch (error) {
    assert.equal(error.name, "CalimaError");
    assert.equal(result.halt, 13, condition);
    assert.equal(result.output.length, 0);
    const hint = wasm.run(input);
    assert.equal(hint.halt, 0, condition);
    const {line, column} = JSON.parse(Buffer.from(hint.output));
    assert.deepEqual([line, column], [error.line, error.column], condition);
    rejected++;
    continue;
  }
  assert.equal(result.halt, 0, condition);
  assert.equal(Buffer.from(result.output).toString(), expected, condition);
  valid++;
}
console.log(`Calima condition edits: ${valid} exact lowerings, ${rejected} refusal locations`);
console.log(`RESULT PASS ${checks} Native Calima diagnostic checks on ${process.platform}`);
