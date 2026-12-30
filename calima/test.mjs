// Calima front end: self-checking test. Needs only Node; run it from the repository root.
//
//   node calima/test.mjs [--programs N] [--seed S]
//
// 1. the examples: for every program in calima/examples and every argument set in EXPECTED.json,
//    the reference evaluator, the compiled module (wasm/sh2-wasm-f64-strict.js) and the
//    expected result agree, and the two runs use the same fuel;
// 2. random differential testing: N random well-typed programs (default 2000), three argument
//    sets each, evaluator against compiled module; then M more (default 1500, --programs9 M)
//    from the generator of the r009 forms (f64, arrays, bytes in and out, for);
// 3. print/parse round trips on all of them, and the parser's reading of operator precedence;
// 4. the r009 forms one by one, each against a value computed here in plain JavaScript;
// 5. refusals: sources that must be refused, with the line the error names.
//
// Prints RESULT PASS n checks (exit code 0) or RESULT FAIL (exit code 1).

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parse, check, print, fromAst, toTessera, evaluate, load, entryOf, CalimaError, HALTS, LIMITS, TYPES } from "./calima.mjs";
import { prng, randomProgram, randomArguments, randomProgram9, randomArguments9, write } from "./generate.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EXAMPLES = path.join(HERE, "examples");
const option = (name, fallback) => {
  const k = process.argv.indexOf(name);
  return k > 0 && process.argv[k + 1] !== undefined ? Number(process.argv[k + 1]) : fallback;
};
const PROGRAMS = option("--programs", 2000);
const PROGRAMS9 = option("--programs9", 1500);
const SEED = option("--seed", 20260101);

let checks = 0;
const failures = [];
function ok(condition, name, detail) {
  checks++;
  if (!condition) {
    failures.push(name);
    if (failures.length <= 20) console.log("FAIL " + name + (detail ? "\n" + detail : ""));
  }
  return !!condition;
}
const show = r => (r.halt ? "halt " + r.halt : r.output ? "output [" + Array.from(r.output).join(" ") + "]" : "value " + (Object.is(r.value, -0) ? "-0" : r.value)) +
  (r.fuel === undefined ? "" : " (fuel " + r.fuel + ")");
// the same halt, or the same value (an f64 bit for bit, but any NaN is NaN) and the same output bytes
const bytesOf = r => r.output ? Array.from(r.output).join(" ") : "none";
const sameResult = (a, b) => a.halt === b.halt && Object.is(a.value, b.value) && bytesOf(a) === bytesOf(b);
const roundTrip = (text, name) => {
  const once = print(parse(text));
  ok(print(parse(once)) === once, "round trip " + name);
  return once;
};

// ---- 1. the examples ---------------------------------------------------------------------------

const expected = JSON.parse(fs.readFileSync(path.join(EXAMPLES, "EXPECTED.json"), "utf8"));
const files = fs.readdirSync(EXAMPLES).filter(f => f.endsWith(".calima")).sort();
ok(files.length >= 25, "at least 25 examples (" + files.length + ")");
ok(JSON.stringify(Object.keys(expected).sort()) === JSON.stringify(files), "EXPECTED.json names every example and nothing else");
const exampleHalts = new Set();
let exampleRuns = 0;
for (const file of files) {
  const text = fs.readFileSync(path.join(EXAMPLES, file), "utf8");
  let ast;
  try { ast = check(parse(text)); } catch (e) { ok(false, file + " is accepted", String(e)); continue; }
  roundTrip(text, file);
  ok(/^[\n\x20-\x7e]*$/.test(toTessera(ast)), file + " lowers to printable ASCII");
  const loaded = new Map();
  for (const c of expected[file] || []) {
    const options = c.fuel === undefined ? {} : { fuel: c.fuel };
    const key = String(c.fuel);
    if (!loaded.has(key)) loaded.set(key, load(ast, options));
    const want = c.halt !== undefined ? { halt: c.halt }
      : c.output ? { value: BigInt(c.output.length), output: Uint8Array.from(c.output) }
      : { value: entryOf(ast).type === "f64" ? Number(c.value) : BigInt(c.value) };
    const a = evaluate(ast, c.args, options), b = loaded.get(key).run(c.args);
    const name = file + " (" + c.args.join(", ") + ")" + (c.fuel === undefined ? "" : " fuel " + c.fuel);
    ok(sameResult(a, want), name + ": evaluator gives the expected result", "evaluator " + show(a) + ", expected " + show(want));
    ok(sameResult(b, want), name + ": compiled module gives the expected result", "compiled " + show(b) + ", expected " + show(want));
    if (b.fuel !== undefined) ok(a.fuel === b.fuel, name + ": same fuel", "evaluator " + a.fuel + ", compiled " + b.fuel);
    if (want.halt) exampleHalts.add(want.halt);
    exampleRuns++;
  }
}
for (const code of Object.keys(HALTS)) ok(exampleHalts.has(Number(code)), "an example halts with code " + code);

// the command line, on one example
{
  const cli = (...args) => spawnSync(process.execPath, [path.join(HERE, "calima.mjs"), ...args], { encoding: "utf8" });
  const gcd = path.join(EXAMPLES, "gcd.calima");
  const r1 = cli("run", gcd, "1071", "462"), r2 = cli("eval", gcd, "1071", "462"), r3 = cli("run", gcd, "0", "0");
  ok(r1.status === 0 && r1.stdout.trim() === "21", "command line: run");
  ok(r2.status === 0 && r2.stdout.trim() === "21", "command line: eval");
  ok(r3.status === 2 && r3.stdout.startsWith("halt 13"), "command line: a halt is printed, exit code 2");
  const r4 = cli("compile", gcd), r5 = cli("print", gcd);
  ok(r4.status === 0 && r4.stdout === toTessera(parse(fs.readFileSync(gcd, "utf8"))), "command line: compile");
  ok(r5.status === 0 && r5.stdout === print(parse(fs.readFileSync(gcd, "utf8"))) + "\n", "command line: print");
  const r6 = cli("run", path.join(EXAMPLES, "halt8_fuel.calima"), "--fuel", "50", "10");
  ok(r6.status === 2 && r6.stdout.startsWith("halt 8"), "command line: --fuel");
  // r009: input bytes as arguments and output bytes as the result; an f64 argument and result
  const reverse = path.join(EXAMPLES, "reverse_bytes.calima"), root = path.join(EXAMPLES, "newton_sqrt.calima");
  const r7 = cli("run", reverse, "1", "2", "3"), r8 = cli("eval", reverse, "1", "2", "3"), r9 = cli("run", reverse, "256");
  ok(r7.status === 0 && r7.stdout.trim() === "3 2 1" && r8.status === 0 && r8.stdout.trim() === "3 2 1", "command line: bytes in and out");
  ok(r9.status === 1 && r9.stderr.includes("0..255"), "command line: an input byte outside 0..255 is a usage error");
  const r10 = cli("run", root, "0.25"), r11 = cli("eval", root, "144"), r12 = cli("run", root, "2");
  ok(r10.status === 0 && r10.stdout.trim() === "0.5" && r11.status === 0 && r11.stdout.trim() === "12.0" && r12.stdout.trim() === "1.414213562373095", "command line: f64");
}

// polynomial.calima against the library: 13 terms of the series are within 2e-10 of exp(x) at these x
{
  const ast = check(parse(fs.readFileSync(path.join(EXAMPLES, "polynomial.calima"), "utf8")));
  const module = load(ast);
  for (const x of [0, 1, -1, 0.5, -0.25]) {
    const a = evaluate(ast, [x]), b = module.run([x]);
    ok(sameResult(a, b) && Math.abs(b.value - Math.exp(x)) < 2e-10, "polynomial.calima (" + x + ") is near exp", show(a) + " " + show(b) + " " + Math.exp(x));
  }
}

// ---- 2 and 3. random programs ------------------------------------------------------------------

const rng = prng(SEED);
const mix = {};
let runs = 0, agreed = 0, bnot = 0, unreachable = 0, calls = 0;
for (let k = 0; k < PROGRAMS; k++) {
  const made = randomProgram(rng);
  const canonical = print(made);
  const text = write(made, rng, rng.chance(0.7) ? "loose" : "canonical");
  let ast;
  try { ast = check(parse(text)); } catch (e) { ok(false, "random program " + k + " is accepted", String(e) + "\n" + text); continue; }
  // the parser reads the loose text as the tree it was written from
  ok(print(ast) === canonical, "random program " + k + " parses to its tree", text + "\n--- canonical\n" + canonical + "\n--- parsed\n" + print(ast));
  ok(print(parse(canonical)) === canonical && fromAst(ast) === canonical, "random program " + k + " round trip");
  const options = rng.chance(0.1) ? { fuel: rng.range(3, 90) } : {};
  let module;
  try { module = load(ast, options); } catch (e) { ok(false, "random program " + k + " compiles", String(e) + "\n" + canonical); continue; }
  if (module.tessera.includes("(bnot ")) bnot++;
  if (/\(return \([a-z0-9]+ 0\)\)\)\)\n  \(fn /.test(module.tessera) && made.functions.some(f => f.body.at(-1).kind === "if")) unreachable++;
  if (module.tessera.includes("(call c_") && made.functions.length > 1) calls++;
  for (let j = 0; j < 3; j++) {
    const args = randomArguments(rng, entryOf(ast));
    const a = evaluate(ast, args, options), b = module.run(args);
    runs++;
    const key = a.halt ? "halt " + a.halt : "value";
    mix[key] = (mix[key] || 0) + 1;
    const same = sameResult(a, b) && (b.fuel === undefined || a.fuel === b.fuel);
    if (same) agreed++;
    ok(same, "random program " + k + " run " + j, "arguments " + args.join(", ") + (options.fuel ? ", fuel " + options.fuel : "") +
      "\nevaluator " + show(a) + "\ncompiled  " + show(b) + "\n" + canonical);
  }
}
const share = key => (mix[key] || 0) / Math.max(1, runs);
const percent = key => (100 * share(key)).toFixed(1) + "%";
ok(PROGRAMS < 2000 || runs >= 6000, "at least 2000 programs x 3 argument sets");
ok(share("value") >= 0.15, "at least 15% of random runs give a value (" + percent("value") + ")");
ok(share("halt 5") >= 0.15, "at least 15% of random runs halt with 5 (" + percent("halt 5") + ")");
if (PROGRAMS >= 2000) {
  // 14 belongs to effects output: the r009 generator below reaches it
  for (const code of Object.keys(HALTS)) if (code !== "14") ok((mix["halt " + code] || 0) > 0, "a random run halts with code " + code);
  ok(bnot > 0 && unreachable > 0 && calls > 0, "random programs reach the order-keeping comparison, the added return and calls");
}

// the r009 generator: f64, arrays, bytes in and out, for
const rng9 = prng(SEED + 9);
const mix9 = {};
const seen9 = { f64: 0, array: 0, input: 0, output: 0, for: 0, conversion: 0, maths: 0, reversed: 0 };
let runs9 = 0, agreed9 = 0;
for (let k = 0; k < PROGRAMS9; k++) {
  const made = randomProgram9(rng9);
  const canonical = print(made);
  const text = write(made, rng9, rng9.chance(0.7) ? "loose" : "canonical");
  let ast;
  try { ast = check(parse(text)); } catch (e) { ok(false, "r009 random program " + k + " is accepted", String(e) + "\n" + text); continue; }
  ok(print(ast) === canonical, "r009 random program " + k + " parses to its tree", text + "\n--- canonical\n" + canonical + "\n--- parsed\n" + print(ast));
  ok(print(parse(canonical)) === canonical && fromAst(ast) === canonical, "r009 random program " + k + " round trip");
  const options = rng9.chance(0.1) ? { fuel: rng9.range(3, 200) } : {};
  let module;
  try { module = load(ast, options); } catch (e) { ok(false, "r009 random program " + k + " compiles", String(e) + "\n" + canonical); continue; }
  const t = module.tessera;
  if (t.includes("(f64 ")) seen9.f64++;
  if (t.includes("(arena ")) seen9.array++;
  if (t.includes("(get input byte ") || t.includes("(len input)")) seen9.input++;
  if (t.includes("(put output byte ")) seen9.output++;
  if (/\n +\((for|while) [0-9]+ v_[a-z0-9_]+ /.test(t) || /\(add v_[a-z0-9_]+ \([a-z0-9]+ 1\)\)/.test(t)) seen9.for++;
  if (t.includes("(ftoi ") || t.includes("(itof ") || t.includes("(utof ")) seen9.conversion++;
  if (/\((fsqrt|ffloor|fceil|ftrunc|fround|fabs|fsin|fcos|ffma) /.test(t)) seen9.maths++;
  if (t.includes("(lt (fnegate ")) seen9.reversed++;
  for (let j = 0; j < 3; j++) {
    const args = randomArguments9(rng9, entryOf(ast));
    const a = evaluate(ast, args, options), b = module.run(args);
    runs9++;
    const key = a.halt ? "halt " + a.halt : "value";
    mix9[key] = (mix9[key] || 0) + 1;
    const same = sameResult(a, b) && (b.fuel === undefined || a.fuel === b.fuel);
    if (same) agreed9++;
    ok(same, "r009 random program " + k + " run " + j, "arguments " + args.join(", ") + (options.fuel ? ", fuel " + options.fuel : "") +
      "\nevaluator " + show(a) + "\ncompiled  " + show(b) + "\n" + canonical);
  }
}
if (PROGRAMS9 >= 1500) {
  ok((mix9.value || 0) / runs9 >= 0.3, "at least 30% of the r009 random runs give a value");
  for (const code of [4, 5, 6, 8, 9, 12, 13, 14]) ok((mix9["halt " + code] || 0) > 0, "an r009 random run halts with code " + code);
  for (const [what, n] of Object.entries(seen9)) ok(n >= 20, "at least 20 r009 random programs use: " + what + " (" + n + ")");
}

// ---- 3. how expressions are read ---------------------------------------------------------------

const reads = [
  ["a + b * c - d", "((a + (b * c)) - d)"],
  ["a - b - c", "((a - b) - c)"],
  ["a * (b + c)", "(a * (b + c))"],
  ["-a * b", "((-a) * b)"],
  ["- 5", "-5"],
  ["--5", "5"],
  ["-(5)", "-5"],
  ["a - -5", "(a - -5)"],
  ["-(a + b)", "(-(a + b))"],
  ["-2147483648", "-2147483648"],
  ["quotient(a, b) + remainder(c, d)", "(quotient(a, b) + remainder(c, d))"],
  ["quotient (a,b)", "quotient(a, b)"],
];
for (const [source, canonical] of reads) {
  const text = "function f(a: i32, b: i32, c: i32, d: i32) -> i32:\n    effects none\n    return " + source;
  let got;
  try { got = print(check(parse(text))).split("\n").at(-1).trim(); } catch (e) { got = String(e); }
  ok(got === "return " + canonical, "reads " + source + " as " + canonical, "got " + got);
}
const readsBoolean = [
  ["a < b or c < d and a == d", "((a < b) or ((c < d) and (a == d)))"],
  ["not a < b", "(not (a < b))"],
  ["not a < b and c < d", "((not (a < b)) and (c < d))"],
  ["not not a < b", "(not (not (a < b)))"],
  ["(a < b) == (c < d)", "((a < b) == (c < d))"],
  ["true != not false", "(true != (not false))"],
  ["a + 1 >= b * 2", "((a + 1) >= (b * 2))"],
  ["a<=b", "(a <= b)"],
];
for (const [source, canonical] of readsBoolean) {
  const text = "function f(a: u64, b: u64, c: u64, d: u64) -> u64:\n    effects none\n    if " + source + ":\n        return 1\n    return 0";
  let got;
  try { got = print(check(parse(text))).split("\n")[2].trim(); } catch (e) { got = String(e); }
  ok(got === "if " + canonical + ":", "reads " + source + " as " + canonical, "got " + got);
}

// free layout: comments, blank lines, CRLF line ends, spaces inside a line
{
  const loose = "# leading comment\r\n\r\nfunction  f ( a : i32 )->i32 :   # header\r\n    require a>0# no space needed\r\n    effects   none\r\n" +
    "    var x:i32=a\r\n\r\n      # a comment at any indentation\r\n    while x<10 limit 20 :\r\n        x=x+1\r\n    return x\r\n";
  const tidy = "function f(a: i32) -> i32:\n    require (a > 0)\n    effects none\n    var x: i32 = a\n    while (x < 10) limit 20:\n        x = (x + 1)\n    return x";
  let got;
  try { got = print(check(parse(loose))); } catch (e) { got = String(e); }
  ok(got === tidy, "comments, blank lines, CRLF and spacing do not change the program", got);
}

// names that are Tessera words (or names of the generated main) are safe in Calima
{
  const text = [
    "function put(get: u64, len: u64) -> u64:", "    effects none", "    var cast: u64 = get", "    var output: u64 = len", "    return cast * output + 1",
    "", "function main(r: u64, w0: u64, module: u64) -> u64:", "    effects none", "    var fuel: u64 = put(r, w0)", "    var arena: u64 = module", "    return fuel + arena"].join("\n");
  let a, b;
  try { const ast = check(parse(text)); a = evaluate(ast, [6n, 7n, 100n]); b = load(ast).run([6n, 7n, 100n]); } catch (e) { a = { error: String(e) }; b = {}; }
  ok(a.value === 143n && b.value === 143n, "Tessera reserved words as Calima names", JSON.stringify(a.error || "") + " " + String(a.value) + " " + String(b.value));
}

// the largest shapes that are admitted
{
  const names = Array.from({ length: 12 }, (_, k) => "p" + k);
  const text = "function wide(" + names.map(n => n + ": i64").join(", ") + ") -> i64:\n    effects none\n    return " + names.join(" + ");
  const ast = check(parse(text));
  const args = names.map((_, k) => BigInt(k) - 3n);
  ok(evaluate(ast, args).value === 30n && load(ast).run(args).value === 30n, "12 parameters");
  let deep = "function deep(n: i32) -> i32:\n    effects none\n    var x: i32 = 0\n";
  for (let d = 1; d <= 15; d++) deep += " ".repeat(4 * d) + "if n > " + d + ":\n";
  deep += " ".repeat(64) + "x = 7\n    return x";
  const nested = check(parse(deep));
  ok(evaluate(nested, [16n]).value === 7n && load(nested).run([16n]).value === 7n && evaluate(nested, [15n]).value === 0n, "indentation of " + LIMITS.indent + " spaces");
  const loop = check(parse("function f(n: u64) -> u64:\n    effects none\n    var i: u64 = 0\n    while i < n limit 10000:\n        i = i + 1\n    return i"));
  ok(evaluate(loop, [10000n]).value === 10000n && load(loop).run([10000n]).value === 10000n && load(loop).run([10001n]).halt === 9, "loop limit 10000");
}

// ---- 4. the r009 forms, each against a value computed here -------------------------------------

// form(name, source lines, [[arguments, expected], ...]): expected is a BigInt or a number (the
// value), an array (the output bytes) or {halt}. Both the evaluator and the compiled module
// must give it, with the same fuel. The module is loaded once and run for every case.
let forms = 0;
function form(name, lines, cases) {
  const source = lines.join("\n");
  let ast, module;
  try { ast = check(parse(source)); module = load(ast); } catch (e) { ok(false, "form " + name + " is accepted", String(e) + "\n" + source); return; }
  roundTrip(source, "form " + name);
  forms++;
  for (const [args, expected] of cases) {
    const want = Array.isArray(expected) ? { value: BigInt(expected.length), output: Uint8Array.from(expected) }
      : expected !== null && typeof expected === "object" ? expected : { value: expected };
    const a = evaluate(ast, args), b = module.run(args);
    const label = "form " + name + " (" + args.join(", ") + ")";
    ok(sameResult(a, want), label + ": evaluator", "evaluator " + show(a) + ", expected " + show(want));
    ok(sameResult(b, want), label + ": compiled module", "compiled " + show(b) + ", expected " + show(want));
    ok(b.fuel === undefined || a.fuel === b.fuel, label + ": same fuel", "evaluator " + a.fuel + ", compiled " + b.fuel);
  }
}
const H = code => ({ halt: code });
const N = "    effects none";
const INTEGERS = Object.keys(TYPES);

// f64 literals
for (const [text, value] of [["1.5", 1.5], ["-0.0", -0], ["0.0", 0], ["1.0e3", 1000], ["2.5e-3", 0.0025], ["0.1", 0.1], ["1e5", 100000], ["-1e+2", -100],
  ["1.7976931348623157e308", Number.MAX_VALUE], ["2.2250738585072014e-308", 2 ** -1022], ["3.141592653589793238462643383279", Math.PI], ["- 2.5", -2.5], ["--2.5", 2.5]])
  form("f64 literal " + text, ["function f() -> f64:", N, "    return " + text], [[[], value]]);

// f64 arithmetic and maths: + - * / and unary minus are the IEEE operations JavaScript has
const PAIRS = [[1.5, 2.25], [0.1, 0.2], [-7, 2], [1e308, 1e308], [0, 0], [1, 0], [-1, 0], [0, -0], [Infinity, Infinity], [NaN, 1], [1, NaN], [5e-324, 2], [-0, 0], [3, -Infinity]];
for (const [text, js] of [["a + b", (a, b) => a + b], ["a - b", (a, b) => a - b], ["a * b", (a, b) => a * b], ["a / b", (a, b) => a / b], ["-a", a => -a],
  ["-(a + b)", (a, b) => -(a + b)], ["a * b + a / b - 1.5", (a, b) => a * b + a / b - 1.5], ["a - b - b", (a, b) => a - b - b], ["a / b / b", (a, b) => a / b / b],
  ["a / (b * b)", (a, b) => a / (b * b)], ["fsqrt(a)", a => Math.sqrt(a)], ["ffloor(a)", a => Math.floor(a)], ["fceil(a)", a => Math.ceil(a)],
  ["ftrunc(a)", a => Math.trunc(a)], ["fabs(a - b)", (a, b) => Math.abs(a - b)], ["fsqrt(a * a + b * b)", (a, b) => Math.sqrt(a * a + b * b)]])
  form("f64 " + text, ["function f(a: f64, b: f64) -> f64:", N, "    return " + text], PAIRS.map(p => [p, js(...p)]));
form("f64 floor, ceil, trunc", ["function f(a: f64) -> f64:", N, "    return ffloor(a) * 100.0 + fceil(a) * 10.0 + ftrunc(a)"],
  [[[1.5], 121], [[-1.5], -211], [[2], 222], [[-0.5], -100]]);
form("fround: the nearest integer, ties to even", ["function f(a: f64) -> f64:", N, "    return fround(a)"],
  [[[2.5], 2], [[3.5], 4], [[-2.5], -2], [[0.5], 0], [[-0.5], -0], [[-0.4], -0], [[1.4], 1], [[-1.6], -2], [[1e300], 1e300], [[4503599627370497], 4503599627370497], [[NaN], NaN], [[-Infinity], -Infinity]]);
// ffma rounds once: (1 + e)(1 - e) - 1 is -e*e exactly, where the two-step a * b - 1 gives 0
{
  const e = 2 ** -30;
  form("ffma", ["function f(a: f64, b: f64, c: f64) -> f64:", N, "    return ffma(a, b, c)"],
    [[[1 + e, 1 - e, -1], -(e * e)], [[2, 3, 4], 10], [[1e200, 1e200, -Infinity], -Infinity], [[0.1, 10, -1], 2 ** -54], [[3, 0, -0], 0], [[-3, 0, -0], -0], [[Infinity, 0, 1], NaN],
     [[2 ** -600, 2 ** -600, 0], 0], [[-(2 ** -600), 2 ** -600, 0], -0], [[2 ** 600, 2 ** 600, -(2 ** 1000)], Infinity], [[1 + e, 1 + e, -(1 + 2 * e)], e * e]]);
  form("a * b + c rounds twice", ["function f(a: f64, b: f64, c: f64) -> f64:", N, "    return a * b + c"], [[[1 + e, 1 - e, -1], 0], [[2, 3, 4], 10]]);
}
// fsin and fcos are Mosaic's own: exact at 0, within 1e-15 of the library elsewhere, halt 5 outside the domain
{
  form("fsin and fcos at 0", ["function f(a: f64) -> f64:", N, "    return fsin(a) + fcos(a)"], [[[0], 1], [[1647100], H(5)], [[-1647100], H(5)], [[Infinity], H(5)], [[NaN], H(5)]]);
  for (const [name, js] of [["fsin", Math.sin], ["fcos", Math.cos]]) {
    const ast = check(parse(["function f(a: f64) -> f64:", N, "    return " + name + "(a)"].join("\n")));
    const module = load(ast);
    for (const x of [0.5, 1, -1, 2, 3, 4, 5, 6, 10, 100, 1000.5, 1e5, 1647099, -1647099.5, 1e-10, 0.7853981633974483]) {
      const a = evaluate(ast, [x]), b = module.run([x]);
      ok(sameResult(a, b) && a.fuel === b.fuel, name + "(" + x + "): evaluator and compiled module agree", show(a) + " " + show(b));
      ok(Math.abs(b.value - js(x)) <= 1e-15, name + "(" + x + ") is within 1e-15 of the library", b.value + " " + js(x));
    }
  }
}
// f64 comparisons. < > == are IEEE (false against a NaN); >= <= != are their negations (true against a NaN)
for (const [text, js] of [["a < b", (a, b) => a < b], ["a > b", (a, b) => a > b], ["a == b", (a, b) => a === b],
  ["a >= b", (a, b) => !(a < b)], ["a <= b", (a, b) => !(a > b)], ["a != b", (a, b) => !(a === b)],
  ["a * 1.0 > b + 0.0", (a, b) => a > b], ["a * 1.0 <= b + 0.0", (a, b) => !(a > b)], ["not a < b and not a > b", (a, b) => !(a < b) && !(a > b)]])
  form("f64 " + text, ["function f(a: f64, b: f64) -> u8:", N, "    if " + text + ":", "        return 1", "    return 0"], PAIRS.map(p => [p, js(...p) ? 1n : 0n]));
// the order of evaluation is kept in a > b: the left side halts first
form("f64 > keeps the order of evaluation", ["function f(a: f64, n: u64) -> u64:", N, "    if fsin(a) > f64(quotient(1, n)):", "        return 1", "    return 0"],
  [[[1e7, 0n], H(5)], [[1, 0n], H(6)], [[1, 2n], 1n], [[-1, 2n], 0n]]);

// integer to f64: the nearest f64, ties to even
form("f64(u64)", ["function f(n: u64) -> f64:", N, "    return f64(n)"],
  [[[0n], 0], [[7n], 7], [[2n ** 53n + 1n], 9007199254740992], [[2n ** 53n + 3n], 9007199254740996], [[2n ** 64n - 1n], 18446744073709551616], [[2n ** 63n], 9223372036854775808]]);
form("f64(i64)", ["function f(n: i64) -> f64:", N, "    return f64(n)"], [[[-1n], -1], [[-(2n ** 63n)], -9223372036854775808], [[2n ** 63n - 1n], 9223372036854775808], [[0n], 0]]);
form("f64(i32)", ["function f(n: i32) -> f64:", N, "    return f64(n) / 2.0"], [[[-5n], -2.5], [[2147483647n], 1073741823.5], [[-2147483648n], -1073741824]]);
form("f64(u32)", ["function f(n: u32) -> f64:", N, "    return f64(n)"], [[[4294967295n], 4294967295], [[0n], 0]]);
form("f64(u8)", ["function f(n: u8) -> f64:", N, "    return f64(n) + 0.5"], [[[255n], 255.5], [[0n], 0.5]]);
// f64 to integer: toward zero; halt 5 when the result is outside the type, or for a NaN
const below = x => { const f = new Float64Array([x]), u = new BigUint64Array(f.buffer); u[0] -= 1n; return f[0]; };   // the next f64 toward zero
const fromFloat = {
  u8: [[[0], 0n], [[255], 255n], [[255.9], 255n], [[256], H(5)], [[-0.9], 0n], [[-0], 0n], [[-1], H(5)], [[NaN], H(5)], [[1e30], H(5)], [[Infinity], H(5)]],
  u32: [[[4294967295.5], 4294967295n], [[4294967296], H(5)], [[-0.5], 0n], [[-1], H(5)], [[3.99], 3n], [[2 ** 63], H(5)]],
  i32: [[[2147483647.9], 2147483647n], [[2147483648], H(5)], [[-2147483648.9], -2147483648n], [[-2147483649], H(5)], [[-1.9], -1n], [[1.9], 1n], [[NaN], H(5)], [[-1e300], H(5)]],
  i64: [[[below(2 ** 63)], 9223372036854774784n], [[2 ** 63], H(5)], [[-(2 ** 63)], -(2n ** 63n)], [[-(2 ** 63) - 2048], H(5)], [[-7.5], -7n], [[-Infinity], H(5)]],
  u64: [[[below(2 ** 63)], 9223372036854774784n], [[2 ** 63], H(5)], [[2 ** 64], H(5)], [[-0.99], 0n], [[-1], H(5)], [[1e15 + 0.5], 1000000000000000n], [[NaN], H(5)]],
};
for (const t of INTEGERS) form(t + "(f64)", ["function f(x: f64) -> " + t + ":", N, "    return " + t + "(x)"], fromFloat[t]);
// f64 beside the integer type: parameters, var lines, calls
form("f64 and an integer type in one function", ["function scale(x: f64, n: i32) -> f64:", N, "    var half: f64 = 0.5", "    var m: i32 = n + 1", "    return x * f64(m) * half"],
  [[[3, 3n], 6], [[1.5, -1n], 0], [[2, 2147483647n], H(5)], [[2, 2147483648n], H(12)], [[2], H(4)], [[], H(4)]]);
form("calls between an f64 function and an integer one", ["function half(x: f64) -> f64:", N, "    return x / 2.0", "function g(n: u64) -> u64:", N, "    return u64(half(f64(n))) + 1"],
  [[[7n], 4n], [[0n], 1n]]);
form("a function with no integer type", ["function mid(a: f64, b: f64) -> f64:", "    require a <= b", N, "    var m: f64 = (a + b) / 2.0", "    return m"],
  [[[1, 2], 1.5], [[2, 1], H(13)], [[NaN, 1], NaN]]);

// bytes in
form("length(input)", ["function f() -> u64:", "    effects input 8", "    return length(input)"], [[[], 0n], [[1n, 2n, 3n], 3n], [[9n, 9n, 9n, 9n, 9n, 9n, 9n, 9n], 8n]]);
for (const t of INTEGERS)
  form("input[i] in " + t, ["function f() -> " + t + ":", "    effects input 4", "    var s: " + t + " = 0", "    var i: " + t + " = 0", "    for i from 0 to length(input) limit 4:",
    "        s = s + input[i]", "    return s"], [[[], 0n], [[200n], 200n], [[1n, 2n, 3n, 4n], 10n], [[100n, 27n], 127n], [[200n, 56n], t === "u8" ? H(5) : 256n]]);
form("input[i] beyond the bytes given halts 4, even below the bound", ["function f() -> i32:", "    effects input 8", "    return input[2]"], [[[1n, 2n], H(4)], [[1n, 2n, 3n], 3n], [[], H(4)]]);
form("input[-1] halts 4", ["function f() -> i64:", "    effects input 8", "    return input[length(input) - 2]"], [[[1n], H(4)], [[5n, 6n, 7n], 6n]]);
// bytes out
for (const t of INTEGERS)
  form("output[i] = v in " + t, ["function f(n: " + t + ", v: " + t + ") -> " + t + ":", "    effects output 4", "    output[1] = v", "    return n"],
    [[[2n, 65n], [0, 65]], [[2n, 255n], [0, 255]], [[0n, 1n], []], [[4n, 9n], [0, 9, 0, 0]], [[5n, 9n], H(14)], [[2n, 256n], H(t === "u8" ? 12 : 5)],
     [[2n, -1n], H(TYPES[t].signed ? 5 : 12)], [[-1n, 9n], H(TYPES[t].signed ? 14 : 12)]]);
form("output index outside the bound halts 4, before the value is evaluated", ["function f(i: u64, d: u64) -> u64:", "    effects output 4", "    output[i] = quotient(8, d)", "    return 1"],
  [[[4n, 0n], H(4)], [[0n, 0n], H(6)], [[0n, 2n], [4]], [[3n, 1n], [0]], [[2n ** 64n - 1n, 1n], H(4)]]);
// a byte counted as output but never written is 0, also after an earlier run of the same module wrote it
form("an unwritten output byte is 0", ["function f(w: u64) -> u64:", "    effects output 2", "    if w == 1:", "        output[1] = 9", "    return 2"], [[[1n], [0, 9]], [[0n], [0, 0]], [[1n], [0, 9]]]);
form("bytes through a called function", ["function copy(i: u32) -> u32:", "    effects input 16 output 16", "    output[i] = input[i] + 1", "    return i + 1",
  "function main() -> u32:", "    effects input 16 output 16", "    var i: u32 = 0", "    var n: u32 = 0", "    for i from 0 to length(input) limit 16:", "        n = copy(i)", "    return n"],
  [[[1n, 2n, 3n], [2, 3, 4]], [[], []], [[255n], H(5)]]);
form("input only: a value comes back as a word", ["function first() -> i64:", "    effects input 3", "    return 0 - input[0]"], [[[7n], -7n], [[], H(4)]]);

// arrays
form("array initializer reads input bytes in order", ["function f() -> u64:",
  "    effects input 2 output 2", "    var pair: u64[2] = [input[0], input[1]]",
  "    output[0] = pair[1]", "    output[1] = pair[0]", "    return 2"],
  [[[7n, 9n], [9, 7]], [[255n, 0n], [0, 255]], [[], H(4)]]);
for (const t of INTEGERS)
  form("an array of " + t, ["function f(i: " + t + ", v: " + t + ") -> " + t + ":", N, "    var a: " + t + "[5] = 7", "    a[i] = v", "    return a[0] + a[4]"],
    [[[0n, 1n], 8n], [[4n, 20n], 27n], [[2n, 9n], 14n], [[5n, 1n], H(4)], [[-1n, 1n], H(TYPES[t].signed ? 4 : 12)], [[100n, 1n], H(4)]]);
form("an array of f64", ["function f(i: u64, v: f64) -> f64:", N, "    var a: f64[3] = -1.5", "    a[i] = v", "    return a[0] + a[1] * 10.0 + a[2] * 100.0"],
  [[[0n, 2], 2 - 15 - 150], [[2n, 0.5], -1.5 - 15 + 50], [[3n, 1], H(4)]]);
form("reading outside an array halts 4", ["function f(i: i32) -> i32:", N, "    var a: i32[3] = 4", "    return a[i]"], [[[0n], 4n], [[2n], 4n], [[3n], H(4)], [[-1n], H(4)], [[2147483647n], H(4)]]);
form("the index is tested before the stored value is evaluated", ["function f(i: u64, d: u64) -> u64:", N, "    var a: u64[3] = 0", "    a[i] = quotient(8, d)", "    return a[i]"],
  [[[3n, 0n], H(4)], [[1n, 0n], H(6)], [[1n, 4n], 2n]]);
form("an array is filled again at every call", ["function bump(i: u64) -> u64:", N, "    var a: u64[4] = 1", "    a[i] = a[i] + 10", "    return a[0] + a[1] + a[2] + a[3]",
  "function twice(i: u64, j: u64) -> u64:", N, "    return bump(i) * 100 + bump(j)"], [[[0n, 0n], 1414n], [[1n, 3n], 1414n], [[1n, 4n], H(4)]]);
form("length(a), and two arrays", ["function f(n: u32) -> u32:", N, "    var a: u32[6] = 2", "    var b: u32[9] = 3", "    var i: u32 = 0", "    var s: u32 = 0",
  "    for i from 0 to length(b) limit 9:", "        if i < length(a):", "            a[i] = a[i] * n", "        s = s + b[i]", "    return s * 1000 + a[0] + a[5] + length(a)"],
  [[[5n], 27000n + 26n], [[0n], 27006n]]);
form("arrays of two functions are apart", ["function g(v: i64) -> i64:", N, "    var a: i64[2] = 5", "    a[1] = v", "    return a[0] + a[1]",
  "function f(v: i64) -> i64:", N, "    var a: i64[2] = -5", "    a[0] = g(v)", "    return a[0] + a[1]"], [[[10n], 10n], [[-10n], -10n]]);
// what the var line of an array costs: the for that fills it, 3N + 3; here N = 10 and the rest is 4
{
  const ast = check(parse(["function f() -> u64:", N, "    var a: u64[10] = 0", "    return a[9]"].join("\n")));
  const a = evaluate(ast, []), b = load(ast).run([]);
  ok(a.fuel === 37 && b.fuel === 37 && a.value === 0n && b.value === 0n, "an array of 10 costs 33 fuel to fill", a.fuel + " " + b.fuel);
  ok(evaluate(ast, [], { fuel: 36 }).halt === 8 && load(ast, { fuel: 36 }).run([]).halt === 8 && load(ast, { fuel: 37 }).run([]).value === 0n, "one unit less halts with 8");
}

// for
for (const t of INTEGERS) {
  form("for in " + t, ["function f(n: " + t + ") -> " + t + ":", N, "    var s: " + t + " = 0", "    var i: " + t + " = 0", "    for i from 0 to n limit 10:", "        s = s + i", "    return s"],
    [[[0n], 0n], [[1n], 0n], [[5n], 10n], [[10n], 45n], [[11n], H(9)]]);
  // the fuel of a for with n passes of one statement: 2, n + 1 tests, 2n; the rest of this run costs 7
  const ast = check(parse(["function f(n: " + t + ") -> " + t + ":", N, "    var s: " + t + " = 0", "    var i: " + t + " = 0", "    for i from 0 to n limit 10:", "        s = s + i", "    return s"].join("\n")));
  const extra = t === "i64" || t === "u64" ? 0 : 1;      // the test of the argument's range
  ok(evaluate(ast, [5n]).fuel === 18 + 7 + extra && load(ast).run([5n]).fuel === 18 + 7 + extra, "for in " + t + ": 5 passes cost 3 * 5 + 3", String(evaluate(ast, [5n]).fuel));
}
form("after a for the variable holds the end value, or the first when there was no pass", ["function f(n: i32) -> i32:", N, "    var i: i32 = 99", "    var s: i32 = 0", "    for i from 3 to n limit 10:", "        s = s + 1", "    return i * 100 + s"],
  [[[7n], 704n], [[3n], 300n], [[1n], 300n], [[-5n], 300n], [[13n], 1310n], [[14n], H(9)]]);
form("the end value of a for is evaluated before every pass", ["function f(n: u64) -> u64:", N, "    var i: u64 = 0", "    var m: u64 = n", "    for i from 0 to m limit 10:", "        m = m - 1", "    return i"],
  [[[6n], 3n], [[7n], 4n], [[0n], 0n]]);
form("return inside a for", ["function find(x: u8) -> u8:", N, "    var a: u8[4] = 0", "    var i: u8 = 0", "    a[2] = 9", "    for i from 0 to length(a) limit 4:", "        if a[i] == x:", "            return i", "    return 255"],
  [[[9n], 2n], [[0n], 0n], [[5n], 255n]]);
form("for inside for: the inner limit counts again on every outer pass", ["function f(n: i64) -> i64:", N, "    var i: i64 = 0", "    var j: i64 = 0", "    var s: i64 = 0",
  "    for i from 0 to n limit 5:", "        for j from i to n limit 5:", "            s = s + 1", "    return s"], [[[5n], 15n], [[0n], 0n], [[6n], H(9)]]);
form("from and to as names", ["function f(from: u64, to: u64) -> u64:", N, "    var i: u64 = 0", "    var s: u64 = 0", "    for i from from to to limit 9:", "        s = s + i", "    return s"], [[[2n, 5n], 9n]]);
ok(forms >= 80, "at least 80 forms were run (" + forms + ")");

// the lowering of the r009 forms, as the README states it
{
  const lowered = lines => toTessera(parse(lines.join("\n")));
  const has = (name, lines, ...fragments) => { const t = lowered(lines); for (const x of fragments) ok(t.includes(x), "lowering: " + name, "expected " + x + "\n" + t); };
  has("f64 arithmetic", ["function f(a: f64, b: f64) -> f64:", N, "    return -(a + b) * 2.5 / (a - 1e3)"], "(return (fdiv (mul (fnegate (add v_a v_b)) (f64 2.5)) (sub v_a (f64 1e3))))");
  has("f64 comparisons", ["function f(a: f64, b: f64) -> u64:", N, "    if a > 0.0 and a + b <= b * b:", "        return 1", "    return 0"], "(if (andthen (lt (f64 0.0) v_a) (not (lt (fnegate (add v_a v_b)) (fnegate (mul v_b v_b)))))");
  has("maths", ["function f(a: f64) -> f64:", N, "    return ffma(fsqrt(a), fabs(a), fround(ftrunc(fceil(ffloor(fsin(fcos(a)))))))"], "(return (ffma (fsqrt v_a) (fabs v_a) (fround (ftrunc (fceil (ffloor (fsin (fcos v_a))))))))");
  has("f64(i32)", ["function f(n: i32) -> f64:", N, "    return f64(n)"], "(return (itof v_n))", "(assign r (call c_f (cast i32 w0)))", "(putword output byte (u64 0) (cast u64 r))");
  has("f64(u64)", ["function f(n: u64) -> f64:", N, "    return f64(n)"], "(return (utof v_n))");
  has("f64(u8)", ["function f(n: u8) -> f64:", N, "    return f64(n)"], "(return (utof (cast u64 v_n)))");
  has("i64(f64)", ["function f(x: f64) -> i64:", N, "    return i64(x)"], "(return (cast i64 (ftoi v_x)))", "(assign r (call c_f (cast f64 w0)))");
  has("i32(f64)", ["function f(x: f64) -> i32:", N, "    return i32(x)"], "(return (cast i32 (ashr (cmul (cast i64 (ftoi v_x)) (i64 4294967296)) (i64 32))))");
  has("u64(f64)", ["function f(x: f64) -> u64:", N, "    return u64(x)"], "(return (lshr (cmul (ftoi v_x) (u64 2)) (u64 1)))");
  has("u32(f64)", ["function f(x: f64) -> u32:", N, "    return u32(x)"], "(return (cast u32 (lshr (cmul (ftoi v_x) (u64 4294967296)) (u64 32))))");
  has("u8(f64)", ["function f(x: f64) -> u8:", N, "    return u8(x)"], "(return (cast u8 (lshr (cmul (ftoi v_x) (u64 72057594037927936)) (u64 56))))");
  has("bytes in u64", ["function f() -> u64:", "    effects input 9 output 7", "    output[1] = input[length(input) - 1]", "    return 2"],
    "(input 9) (output 7)", "(put output byte (u64 1) (cast u8 (lshr (cmul (cast u64 (get input byte (csub (len input) (u64 1)))) (u64 72057594037927936)) (u64 56))))",
    "(require (not (lt (u64 7) r)) 14)", "(return r))))");
  has("bytes in u8", ["function f() -> u8:", "    effects input 9 output 7", "    output[1] = input[length(input) - 1]", "    return 2"],
    "(put output byte (cast u64 (u8 1)) (get input byte (cast u64 (csub (cast u8 (len input)) (u8 1)))))", "(require (not (lt (u64 7) (cast u64 r))) 14)", "(return (cast u64 r)))))");
  has("an array", ["function f(i: i32) -> i32:", N, "    var a: i32[8] = -1", "    a[i] = a[i + 1] + length(a)", "    return a[0]"],
    "  (arena a1_a 8 (record (item i32)))\n", "(locals (k0 u64))", "(for 8 k0 (u64 0) (u64 8)\n        (block\n          (put a1_a item k0 (i32 -1))))",
    "(put a1_a item (cast u64 v_i) (cadd (get a1_a item (cast u64 (cadd v_i (i32 1)))) (i32 8)))");
  has("for in u64", ["function f(n: u64) -> u64:", N, "    var i: u64 = 0", "    var s: u64 = 0", "    for i from 1 to n limit 7:", "        s = i", "    return s"],
    "(for 7 v_i (u64 1) v_n\n        (block\n          (assign v_s v_i)))");
  has("for in i32", ["function f(n: i32) -> i32:", N, "    var i: i32 = 0", "    var s: i32 = 0", "    for i from 1 to n limit 7:", "        s = i", "    return s"],
    "(assign v_i (i32 1))\n      (while 7 (lt v_i v_n)\n        (block\n          (assign v_s v_i)\n          (assign v_i (add v_i (i32 1)))))");
}

// ---- 5. refusals -------------------------------------------------------------------------------

const F = "function f(a: i32, b: i32) -> i32:";
const E = "    effects none";
const X = "function f(x: f64, n: i32) -> f64:";
const refusals = [
  // syntax
  ["empty source", [""], 1, "Expected a function"],
  ["only a comment", ["# nothing here"], 1, "Expected a function"],
  ["a tab", [F, E, "\treturn a"], 3, "tabs"],
  ["a character outside ASCII", [F, E, "    return a # caf" + String.fromCharCode(233)], 3, "ASCII"],
  ["no header", ["return 1"], 1, "function"],
  ["indented header", ["  " + F, E, "    return a"], 1, "function header"],
  ["header without arrow", ["function f(a: i32) i32:", E, "    return a"], 1, "Expected ->"],
  ["header without colon", ["function f(a: i32) -> i32", E, "    return a"], 1, "Expected :"],
  ["upper-case function name", ["function Fine() -> i32:", E, "    return 1"], 1, "lower-case"],
  ["unknown type", ["function f(a: f16) -> f16:", E, "    return a"], 1, "Expected a type"],
  ["parameter without type", ["function f(a) -> i32:", E, "    return 1"], 1, "Expected :"],
  ["reserved word as function name", ["function while() -> i32:", E, "    return 1"], 1, "Reserved word"],
  ["no effects line", [F, "    return a"], 2, "effects none"],
  ["no effects line, no body", [F], 1, "effects none"],
  ["effects other than none", [F, "    effects io", "    return a"], 2, "Only effects none"],
  ["two effects lines", [F, E, E, "    return a"], 3, "Duplicate effects"],
  ["require after effects", [F, E, "    require a > 0", "    return a"], 3, "precede"],
  ["var before effects", [F, "    var x: i32 = 0", E, "    return a"], 2, "effects none before"],
  ["var after a statement", [F, E, "    var x: i32 = 0", "    x = 1", "    var y: i32 = 0", "    return x"], 5, "Unsupported statement"],
  ["var without initial value", [F, E, "    var x: i32", "    return a"], 3, "Expected ="],
  ["five spaces", [F, E, "     return a"], 3, "indentation"],
  ["body not indented", [F, E, "return a"], 3, "function"],
  ["unexpected deeper line", [F, E, "    return a", "        return b"], 4, "indentation"],
  ["else without if", [F, E, "    else:", "        return a", "    return b"], 3, "else without"],
  ["else after a loop", [F, E, "    var x: i32 = 0", "    while x < a limit 5:", "        x = x + 1", "    else:", "        x = 2", "    return x"], 6, "else without"],
  ["empty if body", [F, E, "    if a < b:", "    return a"], 3, "Empty if body"],
  ["empty else body", [F, E, "    if a < b:", "        return a", "    else:", "    return b"], 5, "Empty else body"],
  ["empty loop body", [F, E, "    while a < b limit 3:", "    return a"], 3, "Empty loop body"],
  ["while without limit", [F, E, "    var x: i32 = 0", "    while x < a:", "        x = x + 1", "    return x"], 4, "Expected limit"],
  ["limit that is not a number", [F, E, "    var x: i32 = 0", "    while x < a limit b:", "        x = x + 1", "    return x"], 4, "loop limit"],
  ["if without colon", [F, E, "    if a < b", "        return a", "    return b"], 3, "Expected :"],
  ["slash", [F, E, "    return a / b"], 3, "quotient"],
  ["percent", [F, E, "    return a % b"], 3, "remainder"],
  ["chained comparison", [F, E, "    if a < b < 3:", "        return a", "    return b"], 3, "Chained"],
  ["open parenthesis", [F, E, "    return (a + b"], 3, "Expected )"],
  ["stray parenthesis", [F, E, "    return a + b)"], 3, "Unexpected )"],
  ["incomplete expression", [F, E, "    return a +"], 3, "Incomplete"],
  ["leading zero", [F, E, "    return 007"], 3, "leading zeros"],
  ["two expressions", [F, E, "    return a b"], 3, "Unexpected b"],
  ["quotient with one operand", [F, E, "    return quotient(a)"], 3, "Expected ,"],
  ["remainder with three operands", [F, E, "    return remainder(a, b, 1)"], 3, "Expected )"],
  ["a bare expression", [F, E, "    a + 1", "    return a"], 3, "Unsupported statement"],
  ["reserved word as variable", [F, E, "    var step: i32 = 0", "    return a"], 3, "Reserved word"],
  ["mosaic_ prefix", [F, E, "    var mosaic_x: i32 = 0", "    return a"], 3, "Reserved word"],
  ["upper-case variable", [F, E, "    return A"], 3, "lower-case"],
  ["nesting too deep", [F, E, ...Array.from({ length: 16 }, (_, d) => " ".repeat(4 * (d + 1)) + "if a < " + d + ":"), " ".repeat(68) + "return a", "    return b"], 18, "Nesting too deep"],
  // types and names
  ["unknown variable", [F, E, "    return c"], 3, "Unknown variable c"],
  ["assignment to a parameter", [F, E, "    a = 1", "    return a"], 3, "parameter cannot be assigned"],
  ["assignment to an undeclared variable", [F, E, "    x = 1", "    return a"], 3, "undeclared"],
  ["var that reads itself", [F, E, "    var x: i32 = x", "    return a"], 3, "Unknown variable x"],
  ["require that reads a var", [F, "    require x > 0", E, "    var x: i32 = 1", "    return a"], 2, "Unknown variable x"],
  ["literal outside i32", [F, E, "    return 2147483648"], 3, "Literal outside i32"],
  ["literal outside u8", ["function f(a: u8) -> u8:", E, "    return a + 256"], 3, "Literal outside u8"],
  ["negative literal in u64", ["function f(a: u64) -> u64:", E, "    return a + -1"], 3, "Literal outside u64"],
  ["parameter of another width", ["function f(a: i32, b: u64) -> i32:", E, "    return a"], 1, "Mixed integer widths"],
  ["var of another width", [F, E, "    var x: i64 = 0", "    return a"], 3, "Mixed integer widths"],
  ["boolean returned", [F, E, "    return a < b"], 3, "Returned value must be i32"],
  ["boolean assigned", [F, E, "    var x: i32 = 0", "    x = true", "    return x"], 4, "Assigned value must be i32"],
  ["boolean initial value", [F, E, "    var x: i32 = a == b", "    return x"], 3, "Initial value"],
  ["integer if condition", [F, E, "    if a:", "        return a", "    return b"], 3, "If condition must be boolean"],
  ["integer loop condition", [F, E, "    var x: i32 = 0", "    while a limit 3:", "        x = x + 1", "    return x"], 4, "Loop condition must be boolean"],
  ["integer require", [F, "    require a + b", E, "    return a"], 2, "Requirement must be boolean"],
  ["not on an integer", [F, E, "    if not a:", "        return a", "    return b"], 3, "Logic requires booleans"],
  ["and on integers", [F, E, "    if a and b:", "        return a", "    return b"], 3, "Logic requires booleans"],
  ["arithmetic on a boolean", [F, E, "    return true + 1"], 3, "Arithmetic requires integers"],
  ["minus on a boolean", [F, E, "    return -(a < b)"], 3, "Arithmetic requires integers"],
  ["order of booleans", [F, E, "    if true < false:", "        return a", "    return b"], 3, "Comparison requires integers"],
  ["integer equal to boolean", [F, E, "    if a == true:", "        return a", "    return b"], 3, "Equality types must match"],
  ["no return", [F, E, "    var x: i32 = 0", "    x = a"], 1, "must end in a return"],
  ["return on one path only", [F, E, "    if a < b:", "        return a"], 1, "must end in a return"],
  ["return only inside a loop", [F, E, "    while a < b limit 3:", "        return a"], 1, "must end in a return"],
  ["statement after return", [F, E, "    return a", "    return b"], 4, "Unreachable"],
  ["statement after an if that always returns", [F, E, "    if a < b:", "        return a", "    else:", "        return b", "    return 0"], 7, "Unreachable"],
  ["loop limit 0", [F, E, "    var x: i32 = 0", "    while x < a limit 0:", "        x = x + 1", "    return x"], 4, "Loop limit must be"],
  ["loop limit 10001", [F, E, "    var x: i32 = 0", "    while x < a limit 10001:", "        x = x + 1", "    return x"], 4, "Loop limit must be"],
  ["duplicate parameter", ["function f(a: i32, a: i32) -> i32:", E, "    return a"], 1, "Duplicate name"],
  ["var named as a parameter", [F, E, "    var a: i32 = 0", "    return a"], 3, "Duplicate name"],
  ["var named as its function", [F, E, "    var f: i32 = 0", "    return a"], 3, "used by a function"],
  ["13 parameters", ["function f(" + Array.from({ length: 13 }, (_, k) => "p" + k + ": i32").join(", ") + ") -> i32:", E, "    return p0"], 1, "More than 12 parameters"],
  // several functions (extension)
  ["duplicate function", [F, E, "    return a", "", F, E, "    return b"], 5, "Duplicate function"],
  ["unknown function", [F, E, "    return g(a)"], 3, "Unknown function g"],
  ["call of a later function", [F, E, "    return g(a)", "function g(a: i32) -> i32:", E, "    return a"], 3, "defined before"],
  ["recursion", [F, E, "    return f(a, b)"], 3, "defined before"],
  ["wrong number of arguments", ["function g(a: i32) -> i32:", E, "    return a", F, E, "    return g(a, b)"], 6, "takes 1 argument"],
  ["call across widths", ["function g(a: u64) -> u64:", E, "    return a", F, E, "    return g(a)"], 6, "Mixed integer widths"],
  ["boolean argument", ["function g(a: i32) -> i32:", E, "    return a", F, E, "    return g(a < b)"], 6, "Argument of g must be i32"],
  ["second function indented", [F, E, "    return a", "  function g() -> i32:", E, "    return 1"], 4, "indentation"],
  ["second function without effects", [F, E, "    return a", "function g() -> i32:", "    return 1"], 5, "effects none"],
  // r009: f64
  ["integer plus f64", [X, E, "    return x + n"], 3, "one type"],
  ["f64 literal in integer arithmetic", [F, E, "    return a + 1.5"], 3, "one type"],
  ["integer literal for an f64 var", [X, E, "    var y: f64 = 1", "    return y"], 3, "Initial value of y must be f64"],
  ["f64 returned from an integer function", [F, E, "    return 1.5"], 3, "Returned value must be i32"],
  ["integer returned from an f64 function", [X, E, "    return n"], 3, "Returned value must be f64"],
  ["f64 assigned to an integer var", [X, E, "    var m: i32 = 0", "    m = x", "    return x"], 4, "Assigned value must be i32"],
  ["f64 argument for an integer parameter", ["function g(a: i32) -> i32:", E, "    return a", X, E, "    return f64(g(x))"], 6, "Argument of g must be i32"],
  ["quotient of f64 values", [X, E, "    return quotient(x, x)"], 3, "divided with /"],
  ["f64 compared with an integer", [X, E, "    if x < n:", "        return x", "    return x"], 3, "one type"],
  ["f64 equal to an integer", [X, E, "    if x == n:", "        return x", "    return x"], 3, "Equality types must match"],
  ["f64 if condition", [X, E, "    if x:", "        return x", "    return x"], 3, "If condition must be boolean"],
  ["not on an f64", [X, E, "    if not x:", "        return x", "    return x"], 3, "Logic requires booleans"],
  ["f64 of an f64", [X, E, "    return f64(x)"], 3, "converts an integer"],
  ["f64 of a boolean", [X, E, "    return f64(x < x)"], 3, "converts an integer"],
  ["i32 of an i32", [X, E, "    return f64(i32(n))"], 3, "converts an f64"],
  ["conversion to another width", [X, E, "    return f64(u64(x))"], 3, "Mixed integer widths"],
  ["conversion without parentheses", [X, E, "    return f64 n"], 3, "Expected ("],
  ["maths form on an integer", [X, E, "    return fsqrt(n)"], 3, "Operand of fsqrt must be f64"],
  ["ffma with two operands", [X, E, "    return ffma(x, x)"], 3, "Expected ,"],
  ["fabs with two operands", [X, E, "    return fabs(x, x)"], 3, "Expected )"],
  ["integer literal where no integer type is named", ["function f(x: f64) -> f64:", E, "    return x + f64(2)"], 3, "names no integer type"],
  ["integer function called where no integer type is named", ["function g() -> i32:", E, "    return 1", "function f(x: f64) -> f64:", E, "    return f64(g())"], 6, "Mixed integer widths"],
  ["two integer widths beside f64", ["function f(x: f64, a: i32, b: u64) -> f64:", E, "    return x"], 1, "Mixed integer widths"],
  ["f64 literal with a leading zero", [X, E, "    return 01.5"], 3, "leading zeros"],
  ["f64 literal too large", [X, E, "    return 1.0e400"], 3, "outside the normal numbers"],
  ["f64 literal below the normal numbers", [X, E, "    return 1.0e-320"], 3, "outside the normal numbers"],
  ["f64 literal of 41 digits", [X, E, "    return 1.2345678901234567890123456789012345678901"], 3, "more than 40 digits"],
  ["f64 literal that ends in a point", [X, E, "    return 1."], 3, "Unknown symbol ."],
  ["f64 literal that starts with a point", [X, E, "    return .5"], 3, "Unknown symbol ."],
  ["f64 literal with a capital E", [X, E, "    return 1.5E3"], 3, "Unexpected E3"],
  ["f64 loop limit", [F, E, "    var x: i32 = 0", "    while x < a limit 3.0:", "        x = x + 1", "    return x"], 4, "loop limit"],
  ["a new reserved word as a name", [F, E, "    var length: i32 = 0", "    return a"], 3, "Reserved word"],
  ["a maths form as a function name", ["function fsqrt() -> i32:", E, "    return 1"], 1, "Reserved word"],
  // r009: bytes in and out
  ["effects input without a bound", ["function f() -> i32:", "    effects input", "    return 1"], 2, "input bound"],
  ["effects input 0", ["function f() -> i32:", "    effects input 0", "    return 1"], 2, "must be 1.."],
  ["effects output too large", ["function f() -> i32:", "    effects output 2097169", "    return 1"], 2, "must be 1.."],
  ["effects output before input", ["function f() -> i32:", "    effects output 4 input 4", "    return 1"], 2, "Unexpected input"],
  ["effects none with a bound", ["function f() -> i32:", "    effects none input 4", "    return 1"], 2, "Unexpected input"],
  ["input read without effects input", [F, E, "    return input[0]"], 3, "needs effects input"],
  ["length(input) without effects input", [F, "    effects output 4", "    return length(input)"], 3, "needs effects input"],
  ["output written without effects output", ["function f() -> i32:", "    effects input 4", "    output[0] = 1", "    return 1"], 3, "needs effects output"],
  ["output read", ["function f() -> i32:", "    effects output 4", "    return output[0]"], 3, "written, not read"],
  ["length(output)", ["function f() -> i32:", "    effects output 4", "    return length(output)"], 3, "no length"],
  ["input written", ["function f() -> i32:", "    effects input 4", "    input[0] = 1", "    return 1"], 3, "cannot be written"],
  ["input without an index", ["function f() -> i32:", "    effects input 4", "    return input"], 3, "Expected ["],
  ["f64 byte written", ["function f() -> i32:", "    effects output 4", "    output[0] = 1.0", "    return 1"], 3, "byte written to the output must be i32"],
  ["f64 index", ["function f() -> i32:", "    effects input 4", "    return input[0.0]"], 3, "An index must be i32"],
  ["entry with effects input and parameters", ["function f(a: i32) -> i32:", "    effects input 4", "    return a"], 1, "takes no parameters"],
  ["entry with effects output that returns f64", ["function f() -> f64:", "    effects output 4", "    return 1.0"], 1, "returns an integer"],
  ["bound that does not fit the integer type", ["function f() -> u8:", "    effects input 256", "    return 0"], 2, "does not fit u8"],
  ["two input bounds in a file", ["function g() -> i32:", "    effects input 4", "    return 1", "function f() -> i32:", "    effects input 8", "    return 1"], 5, "the same bound"],
  ["effects the entry does not declare", ["function g() -> i32:", "    effects input 4", "    return input[0]", "function f() -> i32:", E, "    return 1"], 2, "entry function f does not declare"],
  ["call of a function with more effects", ["function g() -> i32:", "    effects output 4", "    return 1", "function h() -> i32:", E, "    return g()", "function f() -> i32:", "    effects output 4", "    return h()"], 6, "does not declare"],
  ["var named output beside effects output", ["function f() -> i32:", "    effects output 4", "    var output: i32 = 0", "    return 1"], 3, "Duplicate name: output"],
  // r009: arrays
  ["array of no elements", [F, E, "    var x: i32[0] = 0", "    return a"], 3, "must be 1..10000"],
  ["array of 10001 elements", [F, E, "    var x: i32[10001] = 0", "    return a"], 3, "must be 1..10000"],
  ["array size that is not a number", [F, E, "    var x: i32[a] = 0", "    return a"], 3, "number of elements"],
  ["array without its closing bracket", [F, E, "    var x: i32[4 = 0", "    return a"], 3, "Expected ]"],
  ["array filled with an expression", [F, E, "    var x: i32[4] = a", "    return a"], 3, "one literal"],
  ["array initializer needs every element", [F, E, "    var x: i32[3] = [1, 2]", "    return a"], 3, "exactly 3"],
  ["array initializer checks every type", [F, E, "    var x: i32[2] = [1, true]", "    return a"], 3, "must be i32"],
  ["array initializer cannot use a later local", [F, E, "    var x: i32[2] = [1, y]", "    var y: i32 = 2", "    return a"], 3, "Unknown variable y"],
  ["array filled with a literal of another type", [F, E, "    var x: i32[4] = 0.0", "    return a"], 3, "Initial value of x must be i32"],
  ["array filled with a literal outside the type", ["function f() -> u8:", E, "    var x: u8[4] = 256", "    return 0"], 3, "Literal outside u8"],
  ["array of another width", [F, E, "    var x: u8[4] = 0", "    return a"], 3, "Mixed integer widths"],
  ["array read without an index", [F, E, "    var x: i32[4] = 0", "    return x"], 4, "read by element"],
  ["array assigned whole", [F, E, "    var x: i32[4] = 0", "    x = 1", "    return a"], 4, "assigned by element"],
  ["index on a variable", [F, E, "    return a[0]"], 3, "a is not an array"],
  ["element of a variable assigned", [F, E, "    var x: i32 = 0", "    x[0] = 1", "    return a"], 4, "x is not an array"],
  ["unknown array read", [F, E, "    return z[0]"], 3, "Unknown array z"],
  ["unknown array written", [F, E, "    z[0] = 1", "    return a"], 3, "Unknown array z"],
  ["boolean index", [F, E, "    var x: i32[4] = 0", "    return x[a < b]"], 4, "An index must be i32"],
  ["f64 stored in an integer array", [F, E, "    var x: i32[4] = 0", "    x[0] = 1.5", "    return a"], 4, "Stored value must be i32"],
  ["integer stored in an f64 array", [F, E, "    var x: f64[4] = 0.0", "    x[0] = a", "    return a"], 4, "Stored value must be f64"],
  ["length of a variable", [F, E, "    return length(a)"], 3, "a is not an array"],
  ["length of an expression", [F, E, "    var x: i32[4] = 0", "    return length(x[0])"], 4, "Expected )"],
  ["length outside the integer type", ["function f() -> u8:", E, "    var x: u8[300] = 0", "    return length(x)"], 4, "outside u8"],
  ["index left open", [F, E, "    var x: i32[4] = 0", "    return x[0"], 4, "Expected ]"],
  ["element assignment without =", [F, E, "    var x: i32[4] = 0", "    x[0] + 1", "    return a"], 4, "Expected ="],
  ["array in a require", [F, "    require x[0] == 0", E, "    var x: i32[4] = 0", "    return a"], 2, "Unknown array x"],
  // r009: for
  ["for over an undeclared variable", [F, E, "    for i from 0 to a limit 5:", "        b = b", "    return a"], 3, "declared by a var line"],
  ["for over a parameter", [F, E, "    var x: i32 = 0", "    for a from 0 to b limit 5:", "        x = x + 1", "    return x"], 4, "loop variable of a for is a var"],
  ["for over an f64 var", [F, E, "    var x: f64 = 0.0", "    for x from 0 to b limit 5:", "        x = x + 1.0", "    return a"], 4, "loop variable of a for is a var"],
  ["for over an array", [F, E, "    var x: i32[4] = 0", "    for x from 0 to b limit 5:", "        x[0] = 1", "    return a"], 4, "loop variable of a for is a var"],
  ["loop variable assigned in its for", [F, E, "    var i: i32 = 0", "    for i from 0 to a limit 5:", "        i = i + 1", "    return i"], 5, "cannot be assigned inside its for"],
  ["loop variable assigned deeper in its for", [F, E, "    var i: i32 = 0", "    for i from 0 to a limit 5:", "        if a < b:", "            i = 0", "    return i"], 6, "cannot be assigned inside its for"],
  ["two nested for over one variable", [F, E, "    var i: i32 = 0", "    for i from 0 to a limit 5:", "        for i from 0 to b limit 5:", "            a = a", "    return i"], 5, "cannot be assigned inside its for"],
  ["for without from", [F, E, "    var i: i32 = 0", "    for i = 0 to a limit 5:", "        b = b", "    return i"], 4, "Expected from"],
  ["for without to", [F, E, "    var i: i32 = 0", "    for i from 0 limit 5:", "        b = b", "    return i"], 4, "Expected to"],
  ["for without limit", [F, E, "    var i: i32 = 0", "    for i from 0 to a:", "        b = b", "    return i"], 4, "Expected limit"],
  ["for limit 0", [F, E, "    var i: i32 = 0", "    var x: i32 = 0", "    for i from 0 to a limit 0:", "        x = 1", "    return i"], 5, "Loop limit must be"],
  ["for limit 10001", [F, E, "    var i: i32 = 0", "    var x: i32 = 0", "    for i from 0 to a limit 10001:", "        x = 1", "    return i"], 5, "Loop limit must be"],
  ["empty for body", [F, E, "    var i: i32 = 0", "    for i from 0 to a limit 5:", "    return i"], 4, "Empty loop body"],
  ["f64 end value of a for", [F, E, "    var i: i32 = 0", "    var x: i32 = 0", "    for i from 0 to 5.0 limit 5:", "        x = 1", "    return i"], 5, "end value of a for must be i32"],
  ["boolean first value of a for", [F, E, "    var i: i32 = 0", "    var x: i32 = 0", "    for i from a < b to 5 limit 5:", "        x = 1", "    return i"], 5, "first value of a for must be i32"],
  ["return only inside a for", [F, E, "    var i: i32 = 0", "    for i from 0 to a limit 5:", "        return i"], 1, "must end in a return"],
];
ok(refusals.length >= 170, "at least 170 refusal cases (" + refusals.length + ")");
for (const [name, lines, line, fragment] of refusals) {
  let error = null;
  try { check(parse(lines.join("\n"))); } catch (e) { error = e; }
  const good = error instanceof CalimaError && error.line === line && error.message.includes(fragment) && Number.isInteger(error.column) && error.column >= 1;
  ok(good, "refuses: " + name, error ? "line " + error.line + ", column " + error.column + ": " + error.message + " (expected line " + line + ", \"" + fragment + "\")" : "it was accepted");
}

// ---- result ------------------------------------------------------------------------------------

const order = ["value", ...Object.keys(HALTS).map(code => "halt " + code)];
const percent9 = key => (100 * (mix9[key] || 0) / Math.max(1, runs9)).toFixed(1) + "%";
console.log("examples: " + files.length + " programs, " + exampleRuns + " runs");
console.log("random: " + PROGRAMS + " programs (seed " + SEED + "), " + runs + " runs, " + agreed + " agree; " +
  order.filter(key => mix[key]).map(key => key + " " + mix[key] + " (" + percent(key) + ")").join(", "));
console.log("r009 random: " + PROGRAMS9 + " programs (seed " + (SEED + 9) + "), " + runs9 + " runs, " + agreed9 + " agree; " +
  order.filter(key => mix9[key]).map(key => key + " " + mix9[key] + " (" + percent9(key) + ")").join(", "));
console.log("r009 forms: " + forms + " programs, each against values computed in the test");
console.log("refusals: " + refusals.length + " cases");
if (failures.length) {
  console.log("RESULT FAIL " + failures.length + " of " + checks + " checks");
  process.exitCode = 1;
} else console.log("RESULT PASS " + checks + " checks");
