// r008: the counted loop and named require codes.
//
//   node tests/r008_kit.mjs <compiler.exe>
//
// (for LIMIT VAR FROM TO BLOCK) is defined as (assign VAR FROM) followed by
// (while LIMIT (lt VAR TO) BLOCK-with (assign VAR (add VAR (u64 1))) at-its-end). So for every
// case here, written once with for and once with that assign and while:
//   - the JavaScript target gives the same module bytes for both;
//   - the compiler with (target wasm) gives those bytes for the for form;
//   - the compiler gives the same native program bytes for both;
//   - the native program run on each input gives the JavaScript target's output and halt.
// A require code given by name must give the bytes of the same source with the number.
// Sources that must be refused are refused by the JavaScript target and by the compiler both ways.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const W = createRequire(import.meta.url)(path.join(ROOT, "wasm", "sh2-wasm-f64-strict.js"));
const EXE = process.argv[2];
if (!EXE) { console.error("usage: node tests/r008_kit.mjs <compiler.exe>"); process.exit(2); }
const work = fs.mkdtempSync(path.join(os.tmpdir(), "r008-kit-"));

const module_ = (fuel, extra, locals, body) => `(module t (profile sh2) (entry main)
 (fuel ${fuel}) (effects bounded_stream) (input 64) (output 64)
 (arena cells 16 (record (v u64)))
${extra} (fn main (params) (locals (i u64) (j u64) (k u64) (n u64) (s u64)${locals}) (returns u64)
  (block
   (assign n (len input))
${body}
   (putword output byte (u64 0) s)
   (putword output byte (u64 8) i)
   (return (u64 16)))))
`;
// A loop as a pair of texts. body is a list of statement texts.
const loop = (limit, v, from, to, body) => ({
  f: `(for ${limit} ${v} ${from} ${to} (block ${body.map(b => b.f ?? b).join(" ")}))`,
  d: `(assign ${v} ${from}) (while ${limit} (lt ${v} ${to}) (block ${body.map(b => b.d ?? b).join(" ")} (assign ${v} (add ${v} (u64 1)))))`,
});
const ADD = "(assign s (add s (add i (u64 1))))";
const cases = [];
const add = (name, fuel, stmt, inputs, extra = "", locals = "") =>
  cases.push({name, f: module_(fuel, extra, locals, "   " + (stmt.f ?? stmt)), d: module_(fuel, extra, locals, "   " + (stmt.d ?? stmt)), inputs});
const INPUTS = ["", "01", "0102030405", "00".repeat(20), "ff".repeat(64)];
add("count to input length", 10000, loop(64, "i", "(u64 0)", "n", [ADD]), INPUTS);
add("sum of the input bytes", 10000, loop(64, "i", "(u64 0)", "(len input)", ["(assign s (add s (cast u64 (get input byte i))))"]), INPUTS);
add("limit reached: halt 9", 10000, loop(8, "i", "(u64 0)", "n", [ADD]), INPUTS);
add("limit exactly met", 10000, loop(20, "i", "(u64 0)", "n", [ADD]), INPUTS);
add("fuel runs out: halt 8", 40, loop(64, "i", "(u64 0)", "n", [ADD]), INPUTS);
add("from above to: no pass", 10000, loop(64, "i", "(u64 100)", "n", [ADD]), INPUTS);
add("from is an expression", 10000, loop(64, "i", "(udiv n (u64 2))", "n", [ADD]), INPUTS);
add("to is read again each pass", 10000, loop(64, "i", "(u64 0)", "(sub n s)", ["(assign s (add s (u64 1)))"]), INPUTS);
add("body changes the variable", 10000, loop(64, "i", "(u64 0)", "n", ["(assign i (add i (u64 2)))", "(assign s (add s (u64 1)))"]), INPUTS);
add("empty body", 10000, loop(64, "i", "(u64 3)", "n", []), INPUTS);
add("return inside", 10000, loop(64, "i", "(u64 0)", "n", ["(if (eq i (u64 3)) (block (return (u64 0))) (block))", ADD]), INPUTS);
add("require inside: halt 12", 10000, loop(64, "i", "(u64 0)", "n", ["(require (lt i (u64 4)) 12)", ADD]), INPUTS);
add("put into an arena", 10000, loop(16, "i", "(u64 0)", "n", ["(put cells v i (mul i i))", "(assign s (add s (get cells v i)))"]), INPUTS);
add("index out of range: halt 4", 10000, loop(64, "i", "(u64 0)", "n", ["(put cells v i i)"]), INPUTS);
add("nested", 100000, loop(64, "i", "(u64 0)", "n", [loop(64, "j", "(u64 0)", "i", ["(assign s (add s (u64 1)))"])]), INPUTS);
add("three deep", 1000000, loop(8, "i", "(u64 0)", "(u64 5)", [loop(8, "j", "i", "(u64 6)", [loop(8, "k", "j", "(u64 7)", ["(assign s (add s (mul i (add j k))))"])])]), [""]);
add("inside a while", 100000, {f: `(while 8 (lt k (u64 3)) (block ${loop(64, "i", "k", "n", [ADD]).f} (assign k (add k (u64 1)))))`,
                              d: `(while 8 (lt k (u64 3)) (block ${loop(64, "i", "k", "n", [ADD]).d} (assign k (add k (u64 1)))))`}, INPUTS);
add("a while inside", 100000, loop(64, "i", "(u64 0)", "n", ["(assign j (u64 0))", "(while 4 (lt j (u64 3)) (block (assign s (add s j)) (assign j (add j (u64 1)))))"]), INPUTS);
add("inside an if, both branches", 100000, {f: `(if (lt n (u64 3)) (block ${loop(64, "i", "(u64 0)", "(u64 9)", [ADD]).f}) (block ${loop(64, "j", "(u64 1)", "n", ["(assign s (add s j))"]).f}))`,
                                            d: `(if (lt n (u64 3)) (block ${loop(64, "i", "(u64 0)", "(u64 9)", [ADD]).d}) (block ${loop(64, "j", "(u64 1)", "n", ["(assign s (add s j))"]).d}))`}, INPUTS);
add("two in a row, one variable", 100000, {f: loop(64, "i", "(u64 0)", "n", [ADD]).f + " " + loop(64, "i", "(u64 2)", "(u64 5)", [ADD]).f,
                                          d: loop(64, "i", "(u64 0)", "n", [ADD]).d + " " + loop(64, "i", "(u64 2)", "(u64 5)", [ADD]).d}, INPUTS);
add("wraps at the top of u64", 10000, loop(4, "i", "(u64 18446744073709551614)", "(u64 18446744073709551615)", [ADD]), [""]);
add("the body sets the top value: the increment wraps, halt 9", 10000, loop(5, "i", "(u64 0)", "(u64 3)", ["(assign i (u64 18446744073709551615))", "(assign s (add s (u64 1)))"]), [""]);
add("largest limit", 10000, loop(150000000, "i", "(u64 0)", "n", [ADD]), ["", "0102"]);
add("define as a bound", 10000, loop(64, "i", "(u64 0)", "top", [ADD]), [""], " (define top (u64 7))\n");
// a parameter as the variable
cases.push((() => {
  const fn = body => `(module t (profile sh2) (entry main)
 (fuel 10000) (effects bounded_stream) (input 64) (output 64)
 (fn sum (params (i u64) (n u64)) (locals (s u64)) (returns u64)
  (block ${body} (return s)))
 (fn main (params) (locals) (returns u64)
  (block (putword output byte (u64 0) (call sum (u64 99) (len input))) (return (u64 8)))))
`;
  const l = loop(64, "i", "(u64 1)", "n", ["(assign s (add s i))"]);
  return {name: "a parameter as the variable", f: fn(l.f), d: fn(l.d), inputs: INPUTS};
})());
// named require codes: f with the names, d with the numbers
const named = (name, body, numbered) => cases.push({name, inputs: INPUTS,
  f: module_(1000, " (define too_long (u64 12))\n (define empty (u64 31))\n (define other (u64 20))\n", "", body),
  d: module_(1000, " (define too_long (u64 12))\n (define empty (u64 31))\n (define other (u64 20))\n", "", numbered)});
named("require by name: 12", "   (require (lt n (u64 5)) too_long)", "   (require (lt n (u64 5)) 12)");
named("require by name: 31", "   (require (lt (u64 0) n) empty)", "   (require (lt (u64 0) n) 31)");
named("names and numbers together", "   (require (lt n (u64 20)) too_long)\n   (require (lt (u64 0) n) empty)\n   (require (lt n (u64 5)) 13)\n   (require (eq n (u64 1)) other)",
      "   (require (lt n (u64 20)) 12)\n   (require (lt (u64 0) n) 31)\n   (require (lt n (u64 5)) 13)\n   (require (eq n (u64 1)) 20)");

const refused = [
  ["for: 5 parts", module_(100, "", "", "   (for 8 i (u64 0) (block))")],
  ["for: 7 parts", module_(100, "", "", "   (for 8 i (u64 0) n (block) (block))")],
  ["for: limit 0", module_(100, "", "", "   (for 0 i (u64 0) n (block))")],
  ["for: limit too large", module_(100, "", "", "   (for 150000001 i (u64 0) n (block))")],
  ["for: limit not a number", module_(100, "", "", "   (for n i (u64 0) n (block))")],
  ["for: unknown variable", module_(100, "", "", "   (for 8 q (u64 0) n (block))")],
  ["for: variable is an expression", module_(100, "", "", "   (for 8 (u64 0) (u64 0) n (block))")],
  // r009 accepts a variable of any integer type (tests/r009_for_types.mjs); bool and f64 stay refused
  ["for: bool variable", module_(100, "", " (x bool)", "   (for 8 x false true (block))")],
  ["for: f64 variable", module_(100, "", " (x f64)", "   (for 8 x (f64 0) (f64 3) (block))")],
  ["for: a define as the variable", module_(100, " (define top (u64 7))\n", "", "   (for 8 top (u64 0) n (block))")],
  ["for: from is not u64", module_(100, "", "", "   (for 8 i (u8 0) n (block))")],
  ["for: to is not u64", module_(100, "", "", "   (for 8 i (u64 0) true (block))")],
  ["for: body is not a block", module_(100, "", "", "   (for 8 i (u64 0) n (assign s i))")],
  ["for as a value", module_(100, "", "", "   (assign s (for 8 i (u64 0) n (block)))")],
  ["for is reserved: a local", module_(100, "", " (for u64)", "   (assign s n)")],
  ["require name: unknown", module_(100, "", "", "   (require true nope)")],
  ["require name: a local", module_(100, "", "", "   (require true n)")],
  ["require name: value 11", module_(100, " (define low (u64 11))\n", "", "   (require true low)")],
  ["require name: value 32", module_(100, " (define high (u64 32))\n", "", "   (require true high)")],
  ["require name: a u8 define", module_(100, " (define small (u8 12))\n", "", "   (require true small)")],
  ["require name: an f64 define", module_(100, " (define real (f64 12))\n", "", "   (require true real)")],
  ["require name: a list", module_(100, "", "", "   (require true (u64 12))")],
];

let checks = 0;
const bad = [];
const check = (ok, label) => { checks++; if (!ok) bad.push(label); };
const compiler = text => spawnSync(EXE, [], {input: text, maxBuffer: 1 << 28});
const same = (a, b) => a.length === b.length && Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;
const tally = {results: 0, halts: {}};
for (const {name, f, d, inputs} of cases) {
  let jf, jd;
  try { jf = W.compile(f); jd = W.compile(d); } catch (error) { check(false, `${name}: the JavaScript target refuses: ${error.message}`); continue; }
  check(same(jf.bytes, jd.bytes), `${name}: the JavaScript target's bytes differ between the two forms`);
  const wf = compiler("(target wasm)\n" + f), nf = compiler(f), nd = compiler(d);
  check(wf.status === 0 && same(wf.stdout, jf.bytes), `${name}: (target wasm) differs from the JavaScript target (exit ${wf.status & 255})`);
  check(nf.status === 0 && nd.status === 0 && same(nf.stdout, nd.stdout), `${name}: native bytes differ between the two forms (exits ${nf.status & 255}, ${nd.status & 255})`);
  if (nf.status !== 0) continue;
  const program = path.join(work, process.platform === "win32" ? "p.exe" : "p");
  fs.writeFileSync(program, nf.stdout);
  if (process.platform !== "win32") fs.chmodSync(program, 0o700);
  for (const hex of inputs) {
    const input = Buffer.from(hex, "hex");
    const js = W.instantiate(jf).run(new Uint8Array(input)), ran = spawnSync(program, [], {input});
    if (js.halt) tally.halts[js.halt] = (tally.halts[js.halt] || 0) + 1; else tally.results++;
    check(js.halt ? ran.status === js.halt && ran.stdout.length === 0 : ran.status === 0 && same(ran.stdout, js.output),
          `${name}, input ${hex || "(none)"}: native exit ${ran.status} ${ran.stdout.toString("hex")}, JavaScript target halt ${js.halt} ${Buffer.from(js.output).toString("hex")}`);
  }
}
for (const [name, text] of refused) {
  let js = "accepted";
  try { W.compile(text); } catch { js = "refused"; }
  const w = compiler("(target wasm)\n" + text), n = compiler(text);
  check(js === "refused" && w.status !== 0 && n.status !== 0 && (w.status & 255) === (n.status & 255),
        `${name}: JavaScript target ${js}, (target wasm) exit ${w.status & 255}, native exit ${n.status & 255}`);
}
// f64 literal spellings: read alike by all three (1. and .5 are numbers; 40 digits at most), in
// an expression and in a define that is never used
const SPELLINGS = ["1.", ".5", "-.5", "1.e5", ".", "-", "1e5", "5.e-1", "-1.", "00.5", "1..2", "." + "1".repeat(41), "1".repeat(41), "1".repeat(40),
  "0." + "0".repeat(50) + "1", "1e", "1e+", "1.5e3", "-.", "e5", ".e5", "1e999", "1e-999", "-0.", "0.", "4.9e-324", "2.2250738585072014e-308",
  "1.7976931348623157e308", "1.7976931348623159e308", "123456789012345678901234567890.1234567890", "0." + "9".repeat(40), "0." + "9".repeat(41),
  "1." + "0".repeat(60), "1x", "1.5.", "+1", "1e5.", "0x10",
  "0e1001", "0.0e-1001", "-0.0e-1001", "0.000e+999999999999999999999999",
  "1e00000000000000000000000000000000001"];
let spelled = 0;
for (const literal of SPELLINGS) for (const unused of [false, true]) {
  const text = `(module t (profile sh2) (entry main)\n (fuel 100) (effects bounded_stream) (input 8) (output 8)\n${unused ? " (define unused (f64 " + literal + "))\n" : ""} (fn main (params) (locals (x f64)) (returns u64)\n  (block\n   (assign x (f64 ${unused ? "1" : literal}))\n   (putword output byte (u64 0) (cast u64 x))\n   (return (u64 8)))))\n`;
  const label = (unused ? "unused define " : "literal ") + literal.slice(0, 30);
  let js = null;
  try { js = W.compile(text); } catch { /* refused */ }
  const w = compiler("(target wasm)\n" + text), n = compiler(text);
  spelled++;
  if (!js) { check(w.status !== 0 && n.status !== 0, `${label}: the JavaScript target refuses, (target wasm) exit ${w.status & 255}, native exit ${n.status & 255}`); continue; }
  check(w.status === 0 && n.status === 0 && same(w.stdout, js.bytes), `${label}: the JavaScript target accepts, (target wasm) exit ${w.status & 255}, native exit ${n.status & 255}`);
  if (n.status !== 0) continue;
  const program = path.join(work, process.platform === "win32" ? "s.exe" : "s");
  fs.writeFileSync(program, n.stdout);
  if (process.platform !== "win32") fs.chmodSync(program, 0o700);
  const ran = spawnSync(program, [], {input: ""}), run = W.instantiate(js).run(new Uint8Array(0));
  check(ran.status === run.halt && same(ran.stdout, run.output), `${label}: runs differ`);
}
// the names reach the tools
const names = W.compile(cases.find(c => c.name === "names and numbers together").f).haltNames;
check(JSON.stringify(names) === JSON.stringify({12: ["too_long"], 20: ["other"], 31: ["empty"]}), "haltNames: " + JSON.stringify(names));
for (const line of bad.slice(0, 25)) console.log("FAIL " + line);
console.log((bad.length ? `RESULT FAIL ${bad.length} of ` : "RESULT PASS ") + `${checks} checks: ${cases.length} pairs, ${refused.length} refusals, ${spelled} literal sources, runs: ${tally.results} results, halts ${JSON.stringify(tally.halts)}`);
process.exit(bad.length ? 1 : 0);
