// r009: the call-depth bound, (depth N).
//
//   node tests/r009_depth.mjs <compiler.exe>
//
// (depth N) is an optional header form directly after (output N), N 1..500. With it at most N
// calls made with (call F ...) may be active at once (the entry is not counted); a call that
// would be one more halts 32. For every program here, in the three implementations:
//   - the JavaScript target and the compiler with (target wasm) give the same module bytes;
//   - the native program run on each input gives the JavaScript target's output and halt;
//   - the exact boundary: N - 1 and N calls deep complete, N + 1 halts 32;
//   - an unbounded recursive program without the form is refused (18);
//   - one WebAssembly instance run again after a halt behaves as a fresh one (the count of
//     active calls does not leak);
//   - sources that must be refused are refused by all three, natively and with (target wasm)
//     in the same category.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { mapOf, faults } from "../tools/sourcemap.mjs";
import {win64Before} from "./win64_before.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const W = createRequire(import.meta.url)(path.join(ROOT, "wasm", "sh2-wasm-f64-strict.js"));
const PLAIN = createRequire(import.meta.url)(path.join(ROOT, "wasm", "sh2-wasm-f64.js"));
const pinMode = process.argv[2] === "--pins";
const EXE = pinMode ? process.argv[3] : process.argv[2];
if (!EXE) { console.error("usage: node tests/r009_depth.mjs <compiler.exe>"); process.exit(2); }
const MAX = 500, HALT = 32;
const work = fs.mkdtempSync(path.join(os.tmpdir(), "r009-depth-"));

const PINS = {"direct":{"native":"d5d0daceca27717492204e265532f8e64e954e4c74ba2bb0be3e262128b690ac","wasm":"9424741c8c88809930b59816a459505f880607ffc1ea8ce79ec09209a7301e52"},"mutual":{"native":"c6a1ce25c4d17577ef3db9e0ad27b19acbd9143d7ca67ddca08e5b9008c68e04","wasm":"f6ac2d70a5dd2d22963e0be37cf062b3fe81045af8fdc7e63514148c4b9efc8a"},"ring":{"native":"c9360b5fc3cde2babab0393f76766e3ec97f4cc0a659b5524f144987887f9c70","wasm":"dcacfca342988775ecff096dbc8b596365e0f01712ce8b5c74441aa3f447990a"},"entry":{"native":"8f0b6ed9513499a6eac1455afbd8295a4dfd80c05b1588b77da50574989038d4","wasm":"9b0d9e8bfb8b8f9927fb74de57448876c6516c2e7baf44fafee120fb42d88254"},"bottom":{"native":"18a1689432682c7e542c26842daa7e84aa38f8fb52575dc148de05b8e4e940a3","wasm":"1f0136fd2f469f2959d556395283e505caa71d8b9d2601fbd3800cfe6e9f12e6"},"args":{"native":"6cfb371d076e56e228de1da51a4c76e3552b047e0a886b6cc7db1c6adf1b5738","wasm":"813390c7cecc52c01839d6d88d1d31ab2e892d5ba47780b767bbe29314eeca2a"},"arity":{"native":"4712e498894a37efe27bbd764bc691d1a659a9dfa08bc53c77a357bd308c5644","wasm":"1f49f078b1f569412dfb3d2e225ccab6d2c3cccdffed27476daaaef0970a217a"},"library":{"native":"2e4f51cd0154640b93b16fbfe223111f024a19f14d5b0c13e760d8c1cc2ab76c","wasm":"5c029140360322b4d61792f7888fba117866cd394db4d17574c0f070ace6f359"},"names":{"native":"d3e349a8519834af9ef3ea191e805b0fdf2ccb9a419b4318000346c2274534c9","wasm":"11e72d217591336418920cbde530120c3596c6b6c844cc699db53e34a5703816"},"data":{"native":"2b38af01087e975be41e577232f3017261d063f8ff76be0b359a7da3d9d6f7dd","wasm":"70db597db03b8095d10b7769b5e1ff20d7e14116f5de0a426e318859c8cdd9dd"}};

// ---- sources -----------------------------------------------------------------------------------
// Every program reads two u64 from its input: n (how far to recurse) and mode. D is the text of
// the depth form, or nothing.
const head = (fuel, D, extra = "") => `(module t (profile sh2) (entry main)
 (fuel ${fuel}) (effects bounded_stream) (input 16) (output 16)${D ? "\n " + D : ""}
${extra}`;
const N_ = "(getword input byte (u64 0))", MODE = "(getword input byte (u64 8))";
const tail = call => ` (fn main (params) (locals (r u64)) (returns u64)
  (block (assign r ${call}) (putword output byte (u64 0) r) (return (u64 8)))))
`;
const P12 = Array.from({length: 12}, (_, k) => `(p${k} u64)`).join(" ");
const A12 = first => [first, ...Array.from({length: 11}, (_, k) => `p${k + 1}`)].join(" ");
const programs = {
  // f(n): n + 1 calls active at the deepest point
  direct: (D, fuel = 1000000) => head(fuel, D) + ` (fn f (params (n u64)) (locals) (returns u64)
  (block (if (eq n (u64 0)) (block (return (u64 0))) (block)) (return (add (u64 1) (call f (sub n (u64 1)))))))
` + tail(`(call f ${N_})`),
  mutual: D => head(1000000, D) + ` (fn a (params (n u64)) (locals) (returns u64)
  (block (if (eq n (u64 0)) (block (return (u64 0))) (block)) (return (add (u64 1) (call b (sub n (u64 1)))))))
 (fn b (params (n u64)) (locals (r u64)) (returns u64)
  (block (if (eq n (u64 0)) (block (return (u64 100))) (block)) (assign r (call a (sub n (u64 1)))) (return (add r (u64 2)))))
` + tail(`(call a ${N_})`),
  // three functions in a ring, one defined after its caller
  ring: D => head(1000000, D) + ` (fn x (params (n u64) (s u64)) (locals) (returns u64)
  (block (if (eq n (u64 0)) (block (return s)) (block)) (return (call y (sub n (u64 1)) (add s (u64 1))))))
 (fn y (params (n u64) (s u64)) (locals) (returns u64)
  (block (if (eq n (u64 0)) (block (return s)) (block)) (return (call z (sub n (u64 1)) (add s (u64 10))))))
 (fn z (params (n u64) (s u64)) (locals) (returns u64)
  (block (if (eq n (u64 0)) (block (return s)) (block)) (return (call x (sub n (u64 1)) (add s (u64 100))))))
` + tail(`(call x ${N_} (u64 0))`),
  // the entry calls itself: n calls of main active below the first. The arena says how far to go.
  entry: D => head(1000000, D, " (arena c 1 (record (left u64) (deep u64)))\n") + ` (fn main (params) (locals (d u64) (r u64)) (returns u64)
  (block
   (assign d (get c deep (u64 0)))
   (if (eq d (u64 0)) (block (put c left (u64 0) ${N_})) (block))
   (if (lt (u64 0) (get c left (u64 0))) (block
    (put c left (u64 0) (sub (get c left (u64 0)) (u64 1)))
    (put c deep (u64 0) (add d (u64 1)))
    (assign r (call main))
    (put c deep (u64 0) d)) (block))
   (putword output byte (u64 0) (add (getword output byte (u64 0)) (u64 1)))
   (return (u64 8)))))
`,
  // a halt, a loop or many calls at the bottom of the recursion, by mode
  bottom: D => head(1000000, D, " (arena cells 4 (record (v u64)))\n") + ` (fn leaf (params (k u64)) (locals) (returns u64)
  (block (return (add k (u64 1)))))
 (fn g (params (n u64) (mode u64)) (locals (i u64) (s u64)) (returns u64)
  (block
   (if (lt (u64 0) n) (block
    (while 3 (lt i (u64 2)) (block (assign s (add s (call leaf i))) (assign i (add i (u64 1)))))
    (return (add s (call g (sub n (u64 1)) mode)))) (block))
   (if (eq mode (u64 1)) (block (require false 12)) (block))
   (if (eq mode (u64 2)) (block (assign s (get cells v (u64 4)))) (block))
   (if (eq mode (u64 3)) (block (while 2 true (block (assign s (add s (u64 1)))))) (block))
   (if (eq mode (u64 4)) (block (assign s (udiv (u64 1) s))) (block))
   (if (eq mode (u64 5)) (block (assign s (cadd (u64 18446744073709551615) (u64 1)))) (block))
   (if (eq mode (u64 6)) (block (require false)) (block))
   (if (eq mode (u64 7)) (block (assign s (shl (u64 1) (u64 64)))) (block))
   (if (eq mode (u64 8)) (block (for 300 i (u64 0) (u64 300) (block (assign s (add s (call leaf i)))))) (block))
   (if (eq mode (u64 9)) (block (assign s (call g (u64 1) (u64 0)))) (block))
   (return s)))
` + tail(`(call g ${N_} ${MODE})`),
  // calls as arguments of calls and of operators: one after another, never nested
  args: D => head(100000, D) + ` (fn leaf (params (k u64)) (locals) (returns u64)
  (block (return (add k (u64 1)))))
 (fn two (params (a u64) (b u64)) (locals) (returns u64)
  (block (return (add (mul a (u64 3)) b))))
 (fn wrap (params (k u64)) (locals) (returns u64)
  (block (return (call leaf (call leaf k)))))
` + ` (fn main (params) (locals (r u64) (i u64)) (returns u64)
  (block
   (assign r (add (call leaf (u64 1)) (call leaf (u64 2))))
   (assign r (call two (call leaf r) (call two (call leaf (u64 4)) (call leaf (u64 5)))))
   (for 200 i (u64 0) (u64 200) (block (assign r (add r (call leaf i)))))
   (if (eq ${MODE} (u64 1)) (block (assign r (call wrap r))) (block))
   (putword output byte (u64 0) r)
   (return (u64 8)))))
`,
  // 0, 1, 6, 7 and 12 parameters, of every type: more than six go on the native stack
  arity: D => head(1000000, D) + ` (fn f0 (params) (locals) (returns u64)
  (block (return (u64 7))))
 (fn f6 (params (n u64) (a u8) (b u32) (c i32) (d i64) (e bool)) (locals) (returns u64)
  (block (if (eq n (u64 0)) (block (return (cast u64 a))) (block)) (return (add (u64 1) (call f7 (sub n (u64 1)) a b c d e (f64 1.5))))))
 (fn f7 (params (n u64) (a u8) (b u32) (c i32) (d i64) (e bool) (x f64)) (locals) (returns u64)
  (block (if (eq n (u64 0)) (block (return (ftoi (add x (itof d))))) (block)) (return (add (u64 2) (call f12 (sub n (u64 1)) a b c d e x x (u64 1) (u64 2) (u64 3) (u64 4))))))
 (fn f12 (params (n u64) (a u8) (b u32) (c i32) (d i64) (e bool) (x f64) (y f64) (q u64) (r u64) (s u64) (t u64)) (locals) (returns u64)
  (block (if (eq n (u64 0)) (block (return (add (add q r) (add s t)))) (block)) (return (add (u64 3) (call f6 (sub n (u64 1)) a b c d e)))))
` + tail(`(add (call f0) (call f6 ${N_} (u8 200) (u32 4000000000) (i32 -5) (i64 -9) true))`),
  // the library's functions (fsin, ffma) are not calls of the module: they do not count
  library: D => head(1000000, D) + ` (fn f (params (n u64) (x f64)) (locals) (returns f64)
  (block (if (eq n (u64 0)) (block (return (fsin x))) (block)) (return (ffma (call f (sub n (u64 1)) x) (f64 2) (fcos x)))))
` + tail(`(cast u64 (call f ${N_} (f64 0.5)))`),
  // depth as a name of everything a module can name: the word is not reserved
  names: D => head(100000, D, " (arena depth 2 (record (depth u64)))\n (define limit (u64 3))\n") + ` (fn depth (params (depth u64)) (locals) (returns u64)
  (block (put depth depth (u64 0) depth) (if (eq depth (u64 0)) (block (return limit)) (block)) (return (add (get depth depth (u64 0)) (call depth (sub depth (u64 1)))))))
` + tail(`(call depth ${N_})`),
  // a data form before the depth form and after the functions
  data: D => `(module t (profile sh2) (entry main)
 (fuel 100000) (effects bounded_stream) (input 16) (data hello (bytes "hello")) (output 16)
 ${D}
 (fn f (params (n u64)) (locals) (returns u64)
  (block (if (eq n (u64 0)) (block (return (cast u64 (get tail byte (u64 1))))) (block)) (return (add (cast u64 (get hello byte (u64 0))) (call f (sub n (u64 1)))))))
${tail(`(call f ${N_})`).slice(0, -2)}
 (data tail (hex 0a0b)))
`,
};
// frame shapes for N at its maximum
const big = {
  "12 parameters": D => head(1000000, D) + ` (fn f (params ${P12}) (locals) (returns u64)
  (block (if (eq p0 (u64 0)) (block (return (u64 0))) (block)) (return (add (u64 1) (call f ${A12("(sub p0 (u64 1))")})))))
` + tail(`(call f ${N_} ${"(u64 7) ".repeat(11)})`),
  "12 parameters, 64 locals": D => head(1000000, D) + ` (fn f (params ${P12}) (locals ${Array.from({length: 64}, (_, k) => `(l${k} u64)`).join(" ")}) (returns u64)
  (block (if (eq p0 (u64 0)) (block (return (u64 0))) (block)) (assign l0 (call f ${A12("(sub p0 (u64 1))")})) (return (add l0 (add l63 (u64 1))))))
` + tail(`(call f ${N_} ${"(u64 7) ".repeat(11)})`),
  "12 parameters, 64 pending operands": D => head(1000000, D) + ` (fn f (params ${P12}) (locals) (returns u64)
  (block (if (eq p0 (u64 0)) (block (return (u64 0))) (block)) (return (add (u64 1) ${"(add p1 ".repeat(64)}(call f ${A12("(sub p0 (u64 1))")})${")".repeat(64)}))))
` + tail(`(call f ${N_} ${"(u64 0) ".repeat(11)})`),
  "12 f64 parameters, 64 f64 locals": D => head(1000000, D) + ` (fn f (params (p0 u64) ${Array.from({length: 11}, (_, k) => `(p${k + 1} f64)`).join(" ")}) (locals ${Array.from({length: 64}, (_, k) => `(l${k} f64)`).join(" ")} (r u64)) (returns u64)
  (block (if (eq p0 (u64 0)) (block (return (u64 0))) (block)) (assign r (call f ${A12("(sub p0 (u64 1))")})) (return (add r (u64 1)))))
` + tail(`(call f ${N_} ${"(f64 7) ".repeat(11)})`),
};
// frames larger than the WebAssembly engines measured hold 500 of (LANGUAGE.md section 12): run natively only
const huge = {
  "12 parameters, 1024 locals": D => head(1000000, D) + ` (fn f (params ${P12}) (locals ${Array.from({length: 1024}, (_, k) => `(l${k} u64)`).join(" ")}) (returns u64)
  (block (if (eq p0 (u64 0)) (block (return (u64 0))) (block)) (assign l0 (call f ${A12("(sub p0 (u64 1))")})) (return (add l0 (add l1023 (u64 1))))))
` + tail(`(call f ${N_} ${"(u64 7) ".repeat(11)})`),
  "12 parameters, 1000 pending operands": D => head(1000000, D) + ` (fn f (params ${P12}) (locals) (returns u64)
  (block (if (eq p0 (u64 0)) (block (return (u64 0))) (block)) (return (add (u64 1) ${"(add p1 ".repeat(1000)}(call f ${A12("(sub p0 (u64 1))")})${")".repeat(1000)}))))
` + tail(`(call f ${N_} ${"(u64 0) ".repeat(11)})`),
};

// ---- helpers -----------------------------------------------------------------------------------
let checks = 0;
const bad = [];
const check = (ok, label) => { checks++; if (!ok) bad.push(label); return ok; };
const compiler = text => spawnSync(EXE, [], {input: text, maxBuffer: 1 << 28});
const same = (a, b) => a.length === b.length && Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;
const sha = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const input = (n, mode = 0) => { const b = Buffer.alloc(16); b.writeBigUInt64LE(BigInt(n), 0); b.writeBigUInt64LE(BigInt(mode), 8); return b; };
const tally = {results: 0, halts: {}};
const note = halt => { if (halt) tally.halts[halt] = (tally.halts[halt] || 0) + 1; else tally.results++; };
const show = r => r.halt + ":" + Buffer.from(r.output).toString("hex");
// the JavaScript target's run; an engine error (a stack overflow) is reported as text
const jsRun = (instance, bytes) => { try { return instance.run(new Uint8Array(bytes)); } catch (error) { return {halt: -1, output: [], error: String(error.message).slice(0, 60)}; } };
// Compile three ways; returns {js, exe} or null. The plain target gives the strict target's bytes.
function build(name, text) {
  let js;
  try { js = W.compile(text); } catch (error) { check(false, `${name}: the JavaScript target refuses: ${error.message}`); return null; }
  check(same(PLAIN.compile(text).bytes, js.bytes), `${name}: the plain JavaScript target's bytes differ from the strict target's`);
  const w = compiler("(target wasm)\n" + text), n = compiler(text);
  check(w.status === 0 && same(w.stdout, js.bytes), `${name}: (target wasm) differs from the JavaScript target (exit ${w.status & 255})`);
  if (!check(n.status === 0, `${name}: refused natively (exit ${n.status & 255})`)) return null;
  const exe = path.join(work, "p" + (build.count = (build.count || 0) + 1) + ".exe");
  fs.writeFileSync(exe, n.stdout);
  return {js, exe, native: n.stdout, wasm: w.stdout};
}
function resourceRefusal(name, text) {
  for (const [label, compile] of [["strict", () => W.compile(text)], ["plain", () => PLAIN.compile(text)]]) {
    let message = "accepted";
    try { compile(); } catch (error) { message = error.message; }
    check(/resource (recursion requires|call stack exceeds)/.test(message), `${name}: ${label} ${message}`);
  }
  for (const [label, source] of [["native", text], ["wasm", "(target wasm)\n" + text]]) {
    const result = compiler(source);
    check((result.status & 255) === 18 && result.stdout.length === 0,
      `${name}: ${label} exit ${result.status & 255}, output ${result.stdout.length}`);
  }
}
// One input: a fresh instance against the native program; want is the expected halt, if given.
function run(name, built, bytes, want, instance) {
  const js = jsRun(instance || W.instantiate(built.js), bytes), ran = spawnSync(built.exe, [], {input: bytes});
  note(js.halt);
  check(js.halt > 0 ? ran.status === js.halt && ran.stdout.length === 0 : js.halt === 0 && ran.status === 0 && same(ran.stdout, js.output),
        `${name}: native exit ${ran.status} ${ran.stdout.toString("hex")}, JavaScript target ${js.error || show(js)}`);
  if (want !== undefined) check(js.halt === want, `${name}: halt ${js.error || js.halt}, expected ${want}`);
  return js;
}

// ---- 1. the boundary, with the form; the bytes without it --------------------------------------
const pins = {};
let programsRun = 0;
for (const [name, make] of Object.entries(programs)) {
  // without the form: what the compiler gave before it existed
  const bare = make("");
  if (pinMode) { const n = compiler(bare), w = compiler("(target wasm)\n" + bare); pins[name] = {native: n.status === 0 ? sha(n.stdout) : "exit " + n.status, wasm: w.status === 0 ? sha(w.stdout) : "exit " + w.status}; continue; }
  const b0 = name === "args" ? build(name + ", no depth form", bare) : null;
  if (name !== "args") resourceRefusal(name + ", no depth form", bare);
  if (b0) {
    check(PINS[name] && sha(win64Before(b0.native)) === PINS[name].native, `${name}, no depth form: the native program is not the one the compiler gave before (depth N)`);
    check(PINS[name] && sha(b0.wasm) === PINS[name].wasm, `${name}, no depth form: the module is not the one the compiler gave before (depth N)`);
    check(b0.js.depth === 0, `${name}, no depth form: compiled.depth is ${b0.js.depth}`);
    for (const k of [0, 3, 40]) run(`${name}, no depth form, n ${k}`, b0, input(k, name === "args" ? 1 : 0));
  }
  if (name === "args") continue;
  for (const N of name === "direct" || name === "mutual" ? [1, 2, 3, 7, 64, MAX] : [1, 5, MAX]) {
    const candidate = make(`(depth ${N})`);
    try { W.compile(candidate); } catch (error) {
      if (/resource call stack exceeds/.test(error.message)) { resourceRefusal(`${name}, (depth ${N})`, candidate); continue; }
      throw error;
    }
    const b = build(`${name}, (depth ${N})`, candidate);
    if (!b) continue;
    programsRun++;
    check(b.js.depth === N && !same(b.js.bytes, b0 ? b0.js.bytes : []), `${name}, (depth ${N}): compiled.depth is ${b.js.depth}, or the bytes are those without the form`);
    // n + 1 calls are active at the deepest point (in entry: n): N - 1, N and N + 1 calls deep
    const off = name === "entry" ? 0 : 1;
    for (const deep of [N - 1, N, N + 1, N + 2, 3 * N + 7]) {
      if (deep - off < 0) continue;
      run(`${name}, (depth ${N}), ${deep} calls deep`, b, input(deep - off), deep <= N ? 0 : HALT);
    }
  }
}

if (pinMode) {
  const file = fileURLToPath(import.meta.url), text = fs.readFileSync(file, "utf8");
  const line = "const PINS = " + JSON.stringify(pins) + ";";
  fs.writeFileSync(file, text.replace(/^const PINS = .*$/m, () => line));
  console.log("PINS written for " + Object.keys(pins).length + " programs from " + path.basename(EXE));
  process.exit(0);
}

// ---- 2. calls one after another do not add up -----------------------------------------------
{
  const one = build("args, (depth 1)", programs.args("(depth 1)")), two = build("args, (depth 2)", programs.args("(depth 2)"));
  if (one && two) {
    run("args, (depth 1): calls as arguments and in a loop", one, input(0, 0), 0);
    run("args, (depth 1): a call inside a called function", one, input(0, 1), HALT);
    run("args, (depth 2): a call inside a called function", two, input(0, 1), 0);
  }
}

// ---- 3. fuel and depth: whichever is met first --------------------------------------------------
{
  const N = 5;
  const roomy = W.compile(programs.direct(`(depth ${N})`));
  const atHalt = W.instantiate(roomy).run(new Uint8Array(input(N))), done = W.instantiate(roomy).run(new Uint8Array(input(N - 1)));
  check(atHalt.halt === HALT && done.halt === 0, `fuel: the roomy runs gave ${atHalt.halt} and ${done.halt}`);
  // the depth test costs nothing: the same run without the form spends the same
  const wider = W.instantiate(W.compile(programs.direct("(depth 6)"))).run(new Uint8Array(input(N - 1)));
  check(wider.used === done.used, `fuel: ${done.used} spent at depth 5, ${wider.used} at depth 6`);
  const u = Number(atHalt.used), d = Number(done.used);
  for (const [fuel, deep, want, why] of [[u, N + 1, HALT, "exactly the fuel of the statement whose call is one too many"], [u - 1, N + 1, 8, "one less: fuel runs out first"],
    [u + 1, N + 1, HALT, "one more"], [1, N + 1, 8, "fuel 1"], [d, N, 0, "exactly enough to complete"], [d - 1, N, 8, "one less than enough to complete"], [u, N + 30, HALT, "deeper asked, same fuel"]]) {
    const b = build(`fuel ${fuel} (${why})`, programs.direct(`(depth ${N})`, fuel));
    if (b) { const r = run(`fuel ${fuel}, ${deep} calls deep (${why})`, b, input(deep - 1), want); if (want === HALT) check(r.used === atHalt.used, `fuel ${fuel}: ${r.used} spent at the halt, expected ${atHalt.used}`); }
  }
}

// ---- 4. one instance, run after run: nothing is left behind by a halt -------------------------
let sequences = 0;
for (const N of [1, 4, 50]) {
  const b = build(`bottom, (depth ${N})`, programs.bottom(`(depth ${N})`));
  if (!b) continue;
  // g at depth n + 1 (its leaf calls at n + 2 are made above the bottom only)
  const full = N - 1;                // g called N deep: the deepest that completes when the bottom calls nothing
  const steps = [[full, 0, 0], [full + 1, 0, HALT], [full, 0, 0], [full + 5, 1, HALT], [full, 1, 12], [full, 0, 0], [full, 2, 4], [full, 0, 0], [full, 3, 9], [full, 0, 0],
    [full, 4, 6], [full, 0, 0], [full, 5, 5], [full, 0, 0], [full, 6, 10], [full, 0, 0], [full, 7, 7], [full, 8, HALT], [full, 0, 0], [full, 9, HALT], [full, 0, 0],
    [0, 8, N >= 2 ? 0 : HALT], [0, 9, N >= 3 ? 0 : HALT], [full + 1, 3, HALT], [full, 0, 0]];
  if (N >= 3) steps.push([N - 2, 8, 0], [N - 3, 9, 0], [N - 2, 9, HALT], [full, 0, 0]);
  const instance = W.instantiate(b.js);
  // the compiler's own module, run by hand: the exports are all a host has
  const x = new WebAssembly.Instance(new WebAssembly.Module(b.wasm)).exports;
  check(x.depth === undefined && Object.keys(x).sort().join() === "fuel,halt,inputLength,memory,run", `bottom, (depth ${N}): exports ${Object.keys(x).sort().join()}`);
  for (const [n, mode, want] of steps) {
    const r = run(`bottom, (depth ${N}), one instance, n ${n} mode ${mode}`, b, input(n, mode), want, instance);
    new Uint8Array(x.memory.buffer).set(input(n, mode), 0);
    x.inputLength.value = 16n; x.fuel.value = b.js.fuel; x.halt.value = 0;
    let halt = 0, out = "";
    try { const length = Number(x.run()); out = Buffer.from(new Uint8Array(x.memory.buffer).slice(b.js.outputBase, b.js.outputBase + length)).toString("hex"); } catch (error) { halt = x.halt.value || -1; }
    check(halt === r.halt && (halt !== 0 || out === Buffer.from(r.output).toString("hex")), `bottom, (depth ${N}), the compiler's module by hand, n ${n} mode ${mode}: halt ${halt}, the runner's ${r.halt}`);
    sequences++;
  }
}
// the entry calling itself: the count starts at 0 at every run of the instance
{
  const b = build("entry, (depth 3), one instance", programs.entry("(depth 3)"));
  if (b) {
    const instance = W.instantiate(b.js);
    for (const [n, want] of [[3, 0], [3, 0], [0, 0], [2, 0]]) { const r = jsRun(instance, input(n)); check(r.halt === want, `entry, (depth 3), one instance, n ${n}: halt ${r.error || r.halt}`); sequences++; }
  }
}

// ---- 5. N at its maximum, with large frames -----------------------------------------------------
for (const [name, make] of Object.entries(big)) {
  const candidate = make(`(depth ${MAX})`);
  try { W.compile(candidate); } catch (error) {
    if (/resource call stack exceeds/.test(error.message)) { resourceRefusal(`${name}, (depth ${MAX})`, candidate); continue; }
    throw error;
  }
  const b = build(`${name}, (depth ${MAX})`, candidate);
  if (!b) continue;
  for (const deep of [MAX - 1, MAX, MAX + 1]) run(`${name}, (depth ${MAX}), ${deep} calls deep`, b, input(deep - 1), deep <= MAX ? 0 : HALT);
}
for (const [name, make] of Object.entries(huge)) {
  // compiled three ways; run natively only, and the result is what the count says
  const candidate = make(`(depth ${MAX})`);
  try { W.compile(candidate); } catch (error) {
    if (/resource call stack exceeds/.test(error.message)) { resourceRefusal(`${name}, (depth ${MAX})`, candidate); continue; }
    throw error;
  }
  const b = build(`${name}, (depth ${MAX})`, candidate);
  if (!b) continue;
  for (const deep of [MAX, MAX + 1]) {
    const ran = spawnSync(b.exe, [], {input: input(deep - 1)});
    note(ran.status);
    check(deep <= MAX ? ran.status === 0 && ran.stdout.readBigUInt64LE(0) === BigInt(deep - 1) : ran.status === HALT && ran.stdout.length === 0,
          `${name}, (depth ${MAX}), ${deep} calls deep, native: exit ${ran.status} ${ran.stdout.toString("hex")}`);
  }
}

// ---- 6. a platform module: host calls do not count ----------------------------------------------
{
  const text = D => `(module t (profile sh2) (entry main)
 (fuel 100000) (effects platform) (input 16) (output 16)${D ? "\n " + D : ""}
 (arena box 8 (bytes))
 (bind tell (class sink) (params (v u64)))
 (bind ask (class source) (params (v u64)) (returns u64) (writes box))
 (fn f (params (n u64)) (locals (r u64)) (returns u64)
  (block (host tell n) (if (eq n (u64 0)) (block (return (host ask (u64 5)))) (block)) (assign r (call f (sub n (u64 1)))) (return (add r (host ask n)))))
${tail(`(call f ${N_})`)}`;
  for (const N of [2, MAX]) {
    let js; try { js = W.compile(text(`(depth ${N})`)); } catch (error) {
      if (/resource call stack exceeds/.test(error.message)) { resourceRefusal(`platform, (depth ${N})`, text(`(depth ${N})`)); continue; }
      throw error;
    }
    const w = compiler("(target wasm)\n" + text(`(depth ${N})`)), n = compiler(text(`(depth ${N})`));
    check(w.status === 0 && same(w.stdout, js.bytes) && n.status === 0, `platform, (depth ${N}): (target wasm) exit ${w.status & 255}, native exit ${n.status & 255}, or the bytes differ`);
    for (const deep of [N, N + 1]) {
      const told = [];
      const r = jsRun(W.instantiate(js, {mosaic_platform: {tell: v => { told.push(v); }, ask: () => 1n}}), input(deep - 1));
      note(r.halt);
      check(deep <= N ? r.halt === 0 && told.length === deep : r.halt === HALT && told.length === N, `platform, (depth ${N}), ${deep} calls deep: halt ${r.error || r.halt}, ${told.length} host calls`);
    }
  }
}

// ---- 7. the base profile (no (profile sh2)): natively only -------------------------------------
{
  const text = programs.direct("(depth 3)").replace(" (profile sh2)", "");
  const n = compiler(text), w = compiler("(target wasm)\n" + text);
  let js = "accepted"; try { W.compile(text); } catch { js = "refused"; }
  check(n.status === 0 && (w.status & 255) === 21 && js === "refused", `base profile: native exit ${n.status & 255}, (target wasm) exit ${w.status & 255}, JavaScript target ${js}`);
  if (n.status === 0) {
    const exe = path.join(work, "base.exe");
    fs.writeFileSync(exe, n.stdout);
    for (const [deep, want] of [[3, 0], [4, HALT]]) { const ran = spawnSync(exe, [], {input: input(deep - 1)}); note(ran.status); check(ran.status === want, `base profile, (depth 3), ${deep} calls deep: exit ${ran.status}`); }
  }
}

// ---- 8. source maps ------------------------------------------------------------------------------
let maps = 0;
for (const name of ["direct", "bottom", "arity", "data"]) {
  const D = "(depth 9)", withForm = programs[name](D), bare = programs[name]("(depth 8)");
  const at = withForm.indexOf(D), shift = withForm.length - bare.length;
  for (const target of ["wasm", "linux", "win64"]) {
    const a = await mapOf(withForm, target, "node", ROOT), b = await mapOf(bare, target, "node", ROOT);
    if (!check(a.refused === undefined && b.refused === undefined, `map ${name} ${target}: refused`)) continue;
    maps++;
    check(a.entries.length === b.entries.length && a.entries.every((e, k) => e.kind === b.entries[k].kind && e.source === b.entries[k].source + (b.entries[k].source >= at ? shift : 0)),
          `map ${name} ${target}: the entries are not those of the source without the form, moved by its length`);
    const wrong = faults(withForm, a.entries, a.output.length);
    check(wrong.length === 0, `map ${name} ${target}: ${wrong[0]}`);
    const hex = (from, n) => Buffer.from(a.output.subarray(from, from + n)).toString("hex");
    check(a.entries.every(e => e.kind === "fn" ? target === "wasm" || hex(e.from, 4) === "554889e5" : hex(e.from, 5) === (target === "wasm" ? "2301500440" : "4d85f60f84")),
          `map ${name} ${target}: an entry does not start with the expected bytes`);
    if (target === "win64") {
      const exe = await mapOf(withForm, "win64", path.resolve(EXE), ROOT);
      check(JSON.stringify(exe.entries) === JSON.stringify(a.entries), `map ${name}: the map from the compiler program differs from the in-Node compiler's`);
    }
  }
}

// ---- 9. refusals -------------------------------------------------------------------------------
const body = ` (fn main (params) (locals) (returns u64)\n  (block (return (u64 0)))))\n`;
const H = (after, rest = "") => `(module t (profile sh2) (entry main)\n (fuel 100) (effects bounded_stream) (input 8) (output 8)${after}\n${rest}${body}`;
const refused = [
  ["N is 0", H(" (depth 0)"), 17],
  ["N above the maximum", H(` (depth ${MAX + 1})`), 17],
  ["N far above the maximum", H(" (depth 18446744073709551616)"), 17],
  ["N with a leading zero", H(" (depth 05)"), 17],
  ["N is a word", H(" (depth deep)"), 17],
  ["N is negative", H(" (depth -1)"), 17],
  ["N is not whole", H(" (depth 1.5)"), 17],
  ["N is a form", H(" (depth (u64 5))"), 17],
  ["no N", H(" (depth)"), 16],
  ["two numbers", H(" (depth 5 6)"), 16],
  ["twice", H(" (depth 5) (depth 5)"), 16],
  ["twice, an arena between", H(" (depth 5)", " (arena a 1 (record (v u64)))\n (depth 6)\n"), 16],
  ["after an arena", H("", " (arena a 1 (record (v u64)))\n (depth 5)\n"), 16],
  ["after a define", H("", " (define k (u64 1))\n (depth 5)\n"), 16],
  ["before (output N)", H("").replace("(output 8)", "(depth 5) (output 8)"), 16],
  ["before (input N)", H("").replace("(input 8)", "(depth 5) (input 8)"), 16],
  ["before (fuel N)", H("").replace("(fuel 100)", "(depth 5) (fuel 100)"), 16],
  ["before (profile sh2)", H("").replace("(profile sh2)", "(depth 5) (profile sh2)"), 16],
  ["after the function", H("").replace(/\)\n$/, "\n (depth 5))\n"), 16],
  ["between two functions", H("", " (fn other (params) (locals) (returns u64)\n  (block (return (u64 0))))\n (depth 5)\n"), 16],
  ["inside a function", H("").replace("(block (return", "(block (depth 5) (return"), 20],
];
for (const [name, text, category] of refused) {
  let js = "accepted";
  try { W.compile(text); } catch { js = "refused"; }
  let plain = "accepted";
  try { PLAIN.compile(text); } catch { plain = "refused"; }
  const w = compiler("(target wasm)\n" + text), n = compiler(text);
  check(js === "refused" && w.status !== 0 && n.status !== 0 && (w.status & 255) === (n.status & 255) && w.stdout.length === 0 && n.stdout.length === 0,
        `refusal, ${name}: JavaScript target ${js}, (target wasm) exit ${w.status & 255}, native exit ${n.status & 255}`);
  check((n.status & 255) === category, `refusal, ${name}: category ${n.status & 255}, expected ${category}`);
  // the plain target checks the number, not the place
  if (category === 17) check(plain === "refused", `refusal, ${name}: the plain JavaScript target ${plain}`);
}
// accepted spellings: the greatest N, white space and a comment inside the form, data and bind forms around it
for (const [name, text] of [["N at the maximum", H(` (depth ${MAX})`)], ["N is 1", H(" (depth 1)")], ["spread over lines", H("\n (depth ; how deep\n   7\n )")],
  ["a data form between", H(" (data d (hex 00)) (depth 5)")], ["arenas and defines after", H(" (depth 5)", " (define k (u64 1))\n (arena a 1 (record (v u64)))\n")]]) {
  const b = build("accepted, " + name, text);
  if (b) run("accepted, " + name, b, Buffer.alloc(0), 0);
}

for (const line of bad.slice(0, 25)) console.log("FAIL " + line);
console.log((bad.length ? `RESULT FAIL ${bad.length} of ` : "RESULT PASS ") + `${checks} checks: ${Object.keys(programs).length} programs with and without (depth N), ${programsRun} bounded variants, ` +
  `${sequences} runs on kept instances, ${Object.keys(big).length + Object.keys(huge).length} frame shapes at (depth ${MAX}), ${maps} maps, ${refused.length} refusals, runs: ${tally.results} results, halts ${JSON.stringify(tally.halts)}`);
process.exit(bad.length ? 1 : 0);
