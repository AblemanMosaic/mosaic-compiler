// Compare the Native Calima refusal locator with the reference front end, over whole files.
//   node tools/calima-diagnostic-differential.mjs [SEED] [CASES]
// Sources are random programs and the examples with random edits and line ends, and the limits
// of the language, one below, at and one above. Both must accept the same files and give the
// same line and column for every refusal. The front end must accept the same files and give the
// same text, and the same line map for a file that it accepts.
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {calimaStage} from "./calima-native-web.mjs";
import * as Calima from "../calima/calima.mjs";
import {prng, randomProgram, randomProgram9, write} from "../calima/generate.mjs";

const number = (text, fallback) => {
  const value = text === undefined ? fallback : Number(text);
  if (!Number.isSafeInteger(value) || value < 0 || value > 0xffffffff)
    throw new Error("usage: node tools/calima-diagnostic-differential.mjs [SEED] [CASES]");
  return value;
};
const seed = number(process.argv[2], 20261231), cases = number(process.argv[3], 12000);
const locator = calimaStage("calima_diagnostic"), pilot = calimaStage("calima_pilot");
const rng = prng(seed), pick = list => list[rng.below(list.length)];
let accepted = 0, refused = 0, front = 0;

function one(source, label) {
  const input = Buffer.from(source);
  if (input.length > 65536) throw new Error(label + ": the case is too large");
  let expected = null, program;
  try { program = Calima.toTesseraWithMap(Calima.parse(source)); }
  catch (error) {
    if (error.name !== "CalimaError") throw error;
    expected = [error.line, error.column];
  }
  const fail = what => {
    console.error(JSON.stringify({seed, label, what, expected, source: source.slice(0, 4000)}, null, 1));
    throw new Error("the Native locator differs from the reference");
  };
  const result = locator.run(input);
  if (result.halt) fail("locator halt " + result.halt);
  const output = Buffer.from(result.output).toString();
  if (!expected) {
    if (output) fail("refused: " + output);
    accepted++;
  } else {
    if (!output) fail("accepted");
    const {schema, code, line, column} = JSON.parse(output);
    if (schema !== "mosaic.calima-native-diagnostic.v1" || code < 2 || code > 7 ||
        line !== expected[0] || column !== expected[1]) fail(output);
    refused++;
  }
  // A first byte below 31 selects a mode of the front end: the scripts refuse it themselves.
  if (input.length && input[0] < 31 && ![9, 10, 13].includes(input[0])) return;
  // 13 is the general refusal, 15 the cells of a file and 16 the size of its text.
  const lowered = pilot.run(input);
  if (expected ? ![13, 15, 16].includes(lowered.halt) || lowered.output.length :
      lowered.halt || Buffer.from(lowered.output).toString() !== program.tessera)
    fail("front end halt " + lowered.halt);
  if (!expected) {
    const map = pilot.run(Buffer.concat([Buffer.from([1]), input]));
    if (map.halt || JSON.stringify(JSON.parse(Buffer.from(map.output)).lineMap) !== JSON.stringify(program.lineMap))
      fail("line map halt " + map.halt);
  }
  front++;
}

// ---- the limits ----
const H = (params = "a: u64", type = "u64") => `function f(${params}) -> ${type}:\n`;
const N = "    effects none\n";
const R = (count, item) => Array.from({length: count}, (_, i) => item(i)).join("");
const block = (head, tail = "") => H() + N + head + "    return a\n" + tail;
for (const d of [-1, 0, 1]) {
  one(`function ${"a".repeat(48 + d)}(a: u64) -> u64:\n${N}    return a\n`, "name length");
  one(H(R(12 + d, i => (i ? ", " : "") + `p${i}: u64`)) + N + "    return p0\n", "parameters");
  one(block(R(32 + d, i => `    var v${i}: u64 = a\n`)), "variables");
  one(H() + R(16 + d, () => "    require a < 9\n") + N + "    return a\n", "requires");
  for (const limit of [10000 + d, 1 + d]) {
    one(block(`    var i: u64 = 0\n    while a < 1 limit ${limit}:\n        i = 1\n`), "while limit");
    one(block(`    var i: u64 = 0\n    for i from 0 to a limit ${limit}:\n` +
      "        if a < 1:\n            return 1\n"), "for limit");
  }
  for (const depth of [14 + d, 15 + d, 16 + d])
    one(block(R(depth, i => " ".repeat(4 * i + 4) + "if a < 1:\n") +
      " ".repeat(4 * depth + 4) + "return 1\n"), "nesting of blocks");
  for (const op of ["+", "-", "*"])
    one(H() + N + "    return a" + R(48 + d, () => ` ${op} a`) + "\n", "depth on the left");
  one(H() + N + "    return " + "a + (".repeat(47 + d) + "a + a" + ")".repeat(47 + d) + "\n", "depth on the right");
  one(H() + N + "    return " + "(".repeat(200 + d) + "a" + ")".repeat(200 + d) + "\n", "parentheses");
  one(H("a: i64", "i64") + N + "    return " + "-".repeat(48 + d) + "a\n", "minus signs");
  one(H() + "    require " + "not ".repeat(47 + d) + "a < 1\n" + N + "    return a\n", "nots");
  for (const count of [996, 997, 998, 999, 1000, 1001])
    one(block("    var x: u64 = 0\n" + R(count, () => "    x = a\n") +
      R(d + 1, () => "    x = a + 1\n")), "size of a function");
  for (const size of [1 + d, 10000 + d]) one(block(`    var x: u64[${size}] = 0\n`), "array size");
  for (const stream of ["input", "output"]) for (const bound of [1 + d, 2097168 + d])
    one(H("") + `    effects ${stream} ${bound}\n    return 0\n`, stream + " bound");
  one(H("", "u8") + `    effects input ${255 + d}\n    return 0\n`, "input bound and u8");
  one(H("x: f64", "f64") + N + "    return 1." + "3".repeat(39 + d) + "\n", "digits of a literal");
  const arrays = R(32, i => `    var v${i}: u64[10000] = 0\n`);
  one(block(arrays) + R(11, k => `function g${k}(a: u64) -> u64:\n${N}${arrays}    return a\n`) +
    `function main(a: u64) -> u64:\n${N}` + R(15, i => `    var v${i}: u64[10000] = 0\n`) +
    `    var w: u64[${9984 + d}] = 0\n    return a\n`, "cells of a file");
}
for (const value of ["2.2250738585072014e-308", "2.2250738585072013e-308", "2.2250738585072011e-308",
  "1.7976931348623157e308", "1.7976931348623158e308", "1.7976931348623159e308", "1e309", "5e-324",
  "0e999", "0.0e-9999", "0e99999999999999999999", "1e0000000001", "1e-0000000000308", "1.0e+5",
  "1e+", "1e", "1.e5", ".5", "00.5", "0.1e1e1"])
  for (const text of [value, "-" + value, "-(-" + value + ")"])
    one(H("x: f64", "f64") + N + `    return ${text}\n`, "f64 literal");
for (const type of ["i32", "i64", "u8", "u32", "u64"])
  for (const value of ["0", "-0", "--1", "2147483647", "2147483648", "-2147483648", "-2147483649",
    "-(2147483648)", "9223372036854775807", "9223372036854775808", "-9223372036854775808", "255", "256",
    "4294967295", "4294967296", "18446744073709551615", "18446744073709551616", "007"])
    one(H("a: " + type, type) + N + `    return ${value}\n`, "integer literal");
for (const text of ["", "\n", "#x", "function", "\ufeff" + block(""), block("").slice(0, -1) + " # \u00e9\n",
  block("\tx = a\n"), block("").slice(0, -1) + "\r", block("").replaceAll("\n", "\r"), " " + block(""),
  "\t" + block(""), block("\f"), "#" + "x".repeat(65000) + "\n" + block("")])
  one(text, "characters and line ends");
const sign = H() + N + "    return " + "-".repeat(65000) + "a\n";
if (JSON.parse(Buffer.from(locator.run(Buffer.from(sign)).output)).code !== 7)
  throw new Error("a deep expression must be refused as a limit");
// Every edit of one character of a file with two functions and nested blocks.
const nested = `function f(a: u64) -> u64:
    effects none
    var x: u64[2] = 0
    if a < 1:
        if a < 2:
            x[0] = 1
        else:
            x[0] = 2
    else:
        for a1 from 0 to 3 limit 4:
            x[1] = a
    return x[0]
function main(a: u64) -> u64:
    effects none
    return f(a) + 1
`.replace("    if a < 1:", "    var a1: u64 = 0\n    if a < 1:");
for (let i = 0; i <= nested.length; i++) for (const ch of ["", ..." a0(:#-\n"]) for (const skip of [0, 1])
  one(nested.slice(0, i) + ch + nested.slice(i + skip), "one character");
const limits = accepted + refused;

// ---- random edits ----
const directory = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), "calima/examples");
const examples = fs.readdirSync(directory).filter(name => name.endsWith(".calima")).sort()
  .map(name => fs.readFileSync(path.join(directory, name), "utf8").replaceAll("\r\n", "\n"))
  .filter(text => text.length < 2500);
const words = ("function return require effects none input output var while limit if else for from to true " +
  "false and or not quotient remainder i32 i64 u8 u32 u64 f64 length fsqrt ffma fabs ( ) [ ] : , = == != " +
  "< <= > >= + - * / -> 0 1 2 13 00 01 256 4294967296 18446744073709551616 1.0 1e3 1e400 0.0 x zz main A " +
  ". % ! # @").split(" ");
const tokens = text => text.match(
  /\n *|[A-Za-z_][A-Za-z0-9_]*|[0-9]+(?:\.[0-9]+)?(?:e[+-]?[0-9]+)?|->|[=!<>]=|#[^\n]*| +|[^]/g) || [];
const program = () => write(rng.chance(.5) ? randomProgram(rng) :
  randomProgram9(rng, rng.chance(.5) ? undefined : 1 + rng.below(4)), rng, pick(["canonical", "loose", "plain"]));
function editTokens(text) {
  const list = tokens(text);
  for (let count = rng.chance(.8) ? 1 : 2; count--;) {
    const i = rng.below(list.length), j = rng.below(list.length);
    switch (rng.below(6)) {
      case 0: list.splice(i, 1); break;
      case 1: list.splice(i, 0, list[i]); break;
      case 2: [list[i], list[j]] = [list[j], list[i]]; break;
      case 3: list[i] = pick(words); break;
      case 4: list.splice(i, 0, pick(words) + (rng.chance(.5) ? " " : "")); break;
      default: list[i] = list[j];
    }
    if (!list.length) list.push(" ");
  }
  return list.join("");
}
function editLines(text) {
  const list = text.split("\n"), i = rng.below(list.length), j = rng.below(list.length);
  switch (rng.below(5)) {
    case 0: list.splice(i, 1); break;
    case 1: list.splice(i, 0, list[j]); break;
    case 2: [list[i], list[j]] = [list[j], list[i]]; break;
    case 3: list[i] = " ".repeat(4 * rng.below(5)) + list[i].trim(); break;
    default: list[i] = pick([" ", "    ", "\t"]) + list[i];
  }
  return list.join("\n");
}
// LF, CRLF and CR, also mixed in one file.
function lineEnds(text) {
  const kind = rng.below(8);
  if (kind === 0) return text.replaceAll("\n", "\r");
  if (kind === 1) return text.replaceAll("\n", "\r\n");
  if (kind === 2) return text.replace(/\n/g, () => pick(["\n", "\r", "\r\n"]));
  return text;
}
for (let i = 0; i < cases; i++) {
  const source = (rng.chance(.4) ? pick(examples) : program()).replaceAll("\r\n", "\n");
  if (source.length > 6000) continue;
  const kind = rng.below(10);
  one(lineEnds(kind === 0 ? source : kind < 8 ? editTokens(source) : editLines(source)), "edit " + i);
}
console.log(`Calima refusals, seed ${seed}: ${limits} limits and one-character edits, ` +
  `${accepted + refused - limits} random files, ${front} also through the front end`);
console.log(`RESULT PASS ${accepted} accepted files and ${refused} refusal locations equal the reference on ${process.platform}`);
