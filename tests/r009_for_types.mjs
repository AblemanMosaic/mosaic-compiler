// r009: the counted loop over every integer type.
//
//   node tests/r009_for_types.mjs <compiler.exe>
//
// (for LIMIT VAR FROM TO BLOCK), VAR of type T (u8, u32, u64, i32 or i64), is defined as
// (assign VAR FROM) followed by
// (while LIMIT (lt VAR TO) BLOCK-with (assign VAR (add VAR (T 1))) at-its-end). For every case
// here, written once with for and once with that assign and while:
//   - the JavaScript target gives the same module bytes for both;
//   - the compiler with (target wasm) gives those bytes for the for form;
//   - the compiler gives the same native program bytes for both;
//   - the native program run on each input gives the JavaScript target's output and halt.
// Cases with an expected value also check that value (the last value of the variable, as u64).
// Sources that must be refused are refused by the JavaScript target and by the compiler both
// ways, with category 15 (type error) from the compiler.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const W = createRequire(import.meta.url)(path.join(ROOT, "wasm", "sh2-wasm-f64-strict.js"));
const EXE = process.argv[2];
if (!EXE) { console.error("usage: node tests/r009_for_types.mjs <compiler.exe>"); process.exit(2); }
const work = fs.mkdtempSync(path.join(os.tmpdir(), "r009-for-"));

const TYPES = {
  u8: {min: 0n, max: 255n}, u32: {min: 0n, max: 4294967295n}, u64: {min: 0n, max: 18446744073709551615n},
  i32: {min: -2147483648n, max: 2147483647n}, i64: {min: -9223372036854775808n, max: 9223372036854775807n},
};
// x, y, z: locals of type T; n: the input length as T; s: a u64 sum. Output: s, then x as u64.
const module_ = (T, fuel, extra, body) => `(module t (profile sh2) (entry main)
 (fuel ${fuel}) (effects bounded_stream) (input 64) (output 64)
 (arena cells 16 (record (v u64)))
${extra} (fn main (params) (locals (x ${T}) (y ${T}) (z ${T}) (n ${T}) (s u64) (q bool) (r f64) (w u64)) (returns u64)
  (block
   (assign n (cast ${T} (len input)))
${body}
   (putword output byte (u64 0) s)
   (putword output byte (u64 8) (cast u64 x))
   (return (u64 16)))))
`;
const loop = (T, limit, v, from, to, body) => ({
  f: `(for ${limit} ${v} ${from} ${to} (block ${body.map(b => b.f ?? b).join(" ")}))`,
  d: `(assign ${v} ${from}) (while ${limit} (lt ${v} ${to}) (block ${body.map(b => b.d ?? b).join(" ")} (assign ${v} (add ${v} (${T} 1)))))`,
});
const INPUTS = ["", "01", "0102030405", "00".repeat(20), "ff".repeat(64)];
const cases = [];
for (const [T, {min, max}] of Object.entries(TYPES)) {
  const L = v => `(${T} ${v})`, signed = min < 0n;
  const u64 = v => BigInt.asUintN(64, BigInt(v));
  const ONE = "(assign s (add s (u64 1)))", SUM = "(assign s (add s (cast u64 x)))";
  // expect: [s, x] for the empty input, or a halt code
  const add = (name, fuel, stmt, inputs, expect, extra = "") =>
    cases.push({name: `${T}: ${name}`, f: module_(T, fuel, extra, "   " + stmt.f), d: module_(T, fuel, extra, "   " + stmt.d), inputs, expect});
  const lp = (...a) => loop(T, ...a);
  add("count to the input length", 10000, lp(64, "x", L(0), "n", [SUM]), INPUTS, [0n, 0n]);
  add("limit reached: halt 9", 10000, lp(8, "x", L(0), "n", [ONE]), INPUTS);
  add("limit exactly met", 10000, lp(20, "x", L(0), "n", [ONE]), INPUTS);
  add("fuel runs out: halt 8", 40, lp(64, "x", L(0), "n", [ONE]), INPUTS);
  add("from above to: no pass, the variable is assigned", 10000, lp(64, "x", L(100), "n", [ONE]), INPUTS, [0n, 100n]);
  add("from equal to to: no pass", 10000, lp(64, "x", L(7), L(7), [ONE]), [""], [0n, 7n]);
  add("from is an expression", 10000, lp(64, "x", `(add n ${L(1)})`, L(40), [ONE]), INPUTS, [39n, 40n]);
  add("to is read again each pass", 10000, lp(64, "x", L(0), `(sub ${L(20)} (cast ${T} s))`, [ONE]), [""], [10n, 10n]);
  add("the body changes the variable", 10000, lp(64, "x", L(0), L(9), [`(assign x (add x ${L(2)}))`, ONE]), [""], [3n, 9n]);
  add("empty body", 10000, lp(64, "x", L(3), L(30), []), [""], [0n, 30n]);
  add("return inside", 10000, lp(64, "x", L(0), "n", [`(if (eq x ${L(3)}) (block (return (u64 0))) (block))`, ONE]), INPUTS);
  add("require inside: halt 12", 10000, lp(64, "x", L(0), "n", [`(require (lt x ${L(4)}) 12)`, ONE]), INPUTS);
  add("index from the variable: halt 4 past the arena", 10000, lp(64, "x", L(0), "n", ["(put cells v (cast u64 x) s)", ONE]), INPUTS);
  add("nested", 100000, lp(64, "x", L(0), "n", [lp(64, "y", L(0), "x", [ONE])]), INPUTS, [0n, 0n]);
  add("three deep", 1000000, lp(8, "x", L(0), L(5), [lp(8, "y", "x", L(6), [lp(8, "z", "y", L(7), ["(assign s (add s (cast u64 (add x (add y z)))))"])])]), [""]);
  add("a define as a bound", 10000, lp(64, "x", L(0), "top", [ONE]), [""], [7n, 7n], ` (define top (${T} 7))\n`);
  // edge values
  add("up to the greatest value: ends there, no wrap", 10000, lp(8, "x", L(max - 3n), L(max), [ONE]), [""], [3n, u64(max)]);
  add("from the greatest value: no pass", 10000, lp(8, "x", L(max), L(max), [ONE]), [""], [0n, u64(max)]);
  add("the body sets the greatest value: the increment wraps to the least, halt 9", 10000, lp(5, "x", L(0), L(3), [`(assign x ${L(max)})`, ONE]), [""], 9);
  add("the body sets the greatest value once: the increment wraps, then counts on", 10000,
      lp(600, "x", L(min), L(min + 3n), [`(if (eq s (u64 0)) (block (assign x ${L(max)})) (block))`, ONE]), [""], [4n, u64(min + 3n)]);
  add("from the least value", 10000, lp(8, "x", L(min), L(min + 5n), [ONE]), [""], [5n, u64(min + 5n)]);
  if (signed) {
    add("from below zero to above", 10000, lp(16, "x", L(-4), L(5), [SUM]), [""], [u64(0n - 4n - 3n - 2n - 1n + 1n + 2n + 3n + 4n), 5n]);
    add("to below zero, from above: no pass (lt is signed)", 10000, lp(16, "x", L(3), L(-3), [ONE]), [""], [0n, 3n]);
    add("below zero only", 10000, lp(16, "x", L(-9), L(-2), [ONE]), [""], [7n, u64(-2n)]);
  } else {
    add("above half the range (lt is unsigned)", 10000, lp(16, "x", L(max / 2n - 2n), L(max / 2n + 4n), [ONE]), [""], [6n, max / 2n + 4n]);
  }
  // a parameter as the variable
  const fn = body => `(module t (profile sh2) (entry main)
 (fuel 10000) (effects bounded_stream) (input 64) (output 64)
 (fn sum (params (x ${T}) (n ${T})) (locals (s u64)) (returns u64)
  (block ${body} (return s)))
 (fn main (params) (locals) (returns u64)
  (block (putword output byte (u64 0) (call sum ${L(99)} (cast ${T} (len input)))) (return (u64 8)))))
`;
  const l = lp(64, "x", L(1), "n", ["(assign s (add s (cast u64 x)))"]);
  cases.push({name: `${T}: a parameter as the variable`, f: fn(l.f), d: fn(l.d), inputs: INPUTS});
}
// several types in one function
cases.push((() => {
  const body = k => `(module t (profile sh2) (entry main)
 (fuel 100000) (effects bounded_stream) (input 64) (output 64)
 (fn main (params) (locals (a u8) (b u32) (c i32) (d i64) (e u64) (s u64)) (returns u64)
  (block
   ${loop("u8", 8, "a", "(u8 250)", "(u8 255)", [loop("i32", 8, "c", "(i32 -2)", "(i32 2)", [loop("u64", 8, "e", "(u64 0)", "(u64 2)", ["(assign s (add s (u64 1)))"])])])[k]}
   ${loop("u32", 8, "b", "(u32 4294967290)", "(u32 4294967295)", [loop("i64", 8, "d", "(i64 -9223372036854775808)", "(i64 -9223372036854775805)", ["(assign s (add s (u64 100)))"])])[k]}
   (putword output byte (u64 0) s)
   (return (u64 8)))))
`;
  return {name: "five types in one function", f: body("f"), d: body("d"), inputs: [""], expect: [5n * 4n * 2n + 5n * 3n * 100n]};
})());

const refused = [];
for (const T of Object.keys(TYPES)) {
  const L = v => `(${T} ${v})`;
  for (const U of Object.keys(TYPES)) if (U !== T) {
    refused.push([`${T} variable, from is ${U}`, module_(T, 100, "", `   (for 8 x (${U} 0) ${L(3)} (block))`)]);
    refused.push([`${T} variable, to is ${U}`, module_(T, 100, "", `   (for 8 x ${L(0)} (${U} 3) (block))`)]);
  }
  refused.push([`${T} variable, from is bool`, module_(T, 100, "", `   (for 8 x false ${L(3)} (block))`)]);
  refused.push([`${T} variable, to is bool`, module_(T, 100, "", `   (for 8 x ${L(0)} true (block))`)]);
  refused.push([`${T} variable, from is f64`, module_(T, 100, "", `   (for 8 x (f64 0) ${L(3)} (block))`)]);
  refused.push([`${T} variable, to is f64`, module_(T, 100, "", `   (for 8 x ${L(0)} (f64 3) (block))`)]);
  refused.push([`${T} variable, to is a define of another type`, module_(T, 100, ` (define top (${T === "u8" ? "u32" : "u8"} 7))\n`, `   (for 8 x ${L(0)} top (block))`)]);
}
refused.push(["bool variable", module_("u64", 100, "", "   (for 8 q false true (block))")]);
refused.push(["bool variable, integer bounds", module_("u64", 100, "", "   (for 8 q (u64 0) (u64 1) (block))")]);
refused.push(["f64 variable", module_("u64", 100, "", "   (for 8 r (f64 0) (f64 3) (block))")]);
refused.push(["f64 variable, integer bounds", module_("u64", 100, "", "   (for 8 r (u64 0) (u64 3) (block))")]);

let checks = 0;
const bad = [];
const check = (ok, label) => { checks++; if (!ok) bad.push(label); };
const compiler = text => spawnSync(EXE, [], {input: text, maxBuffer: 1 << 28});
const same = (a, b) => a.length === b.length && Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;
const tally = {results: 0, halts: {}, expected: 0};
for (const {name, f, d, inputs, expect} of cases) {
  let jf, jd;
  try { jf = W.compile(f); jd = W.compile(d); } catch (error) { check(false, `${name}: the JavaScript target refuses: ${error.message}`); continue; }
  check(same(jf.bytes, jd.bytes), `${name}: the JavaScript target's bytes differ between the two forms`);
  const wf = compiler("(target wasm)\n" + f), nf = compiler(f), nd = compiler(d);
  check(wf.status === 0 && same(wf.stdout, jf.bytes), `${name}: (target wasm) differs from the JavaScript target (exit ${wf.status & 255})`);
  check(nf.status === 0 && nd.status === 0 && same(nf.stdout, nd.stdout), `${name}: native bytes differ between the two forms (exits ${nf.status & 255}, ${nd.status & 255})`);
  if (nf.status !== 0) continue;
  const program = path.join(work, "p.exe");
  fs.writeFileSync(program, nf.stdout);
  for (const hex of inputs) {
    const input = Buffer.from(hex, "hex");
    const js = W.instantiate(jf).run(new Uint8Array(input)), ran = spawnSync(program, [], {input});
    if (js.halt) tally.halts[js.halt] = (tally.halts[js.halt] || 0) + 1; else tally.results++;
    check(js.halt ? ran.status === js.halt && ran.stdout.length === 0 : ran.status === 0 && same(ran.stdout, js.output),
          `${name}, input ${hex || "(none)"}: native exit ${ran.status} ${ran.stdout.toString("hex")}, JavaScript target halt ${js.halt} ${Buffer.from(js.output).toString("hex")}`);
    if (hex === "" && expect !== undefined) {
      tally.expected++;
      if (typeof expect === "number") check(js.halt === expect, `${name}: halt ${js.halt}, expected ${expect}`);
      else {
        const out = Buffer.from(js.output), got = expect.map((_, k) => out.length >= 8 * k + 8 ? out.readBigUInt64LE(8 * k) : -1n);
        check(!js.halt && got.every((g, k) => g === expect[k]), `${name}: got ${js.halt ? "halt " + js.halt : got.join(" ")}, expected ${expect.join(" ")}`);
      }
    }
  }
}
for (const [name, text] of refused) {
  let js = "accepted";
  try { W.compile(text); } catch { js = "refused"; }
  const w = compiler("(target wasm)\n" + text), n = compiler(text);
  check(js === "refused" && (w.status & 255) === 15 && (n.status & 255) === 15,
        `${name}: JavaScript target ${js}, (target wasm) exit ${w.status & 255}, native exit ${n.status & 255}`);
}
for (const line of bad.slice(0, 25)) console.log("FAIL " + line);
console.log((bad.length ? `RESULT FAIL ${bad.length} of ` : "RESULT PASS ") + `${checks} checks: ${cases.length} pairs over ${Object.keys(TYPES).length} types, ${refused.length} refusals, ${tally.expected} expected values, runs: ${tally.results} results, halts ${JSON.stringify(tally.halts)}`);
process.exit(bad.length ? 1 : 0);
