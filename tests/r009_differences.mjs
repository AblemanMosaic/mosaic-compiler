// r009: three differences between the JavaScript target and the compiler program, closed.
//
//   node tests/r009_differences.mjs <compiler.exe>
//
// 1. Nesting. Forms nest 4095 deep at most, for the JavaScript target, for the compiler with
//    (target wasm) and for the compiler natively. For each shape here a source 4095 deep is
//    accepted by all three ((target wasm) bytes equal to the JavaScript target's), and the same
//    shape 4096 deep is refused by all three, by the compiler with category 12 at the offset of
//    the parenthesis that opens level 4096. The JavaScript target is also run in a Node with a
//    small stack (--stack-size=200): its walks do not use the JavaScript stack for nesting.
// 2. The runner. When the entry returns more than (output N), run gives {halt: 11} and no
//    output, as the native program exits 11 and writes nothing. When the input is longer than
//    (input N), run gives {halt: 2, used: 0} and leaves the instance as it was; the native
//    program exits 2 and writes nothing.
// 3. A module without (profile sh2) (the base profile) is still compiled natively, still
//    refused with (target wasm) (21) and by the JavaScript target, which now says why.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const STRICT = path.join(ROOT, "wasm", "sh2-wasm-f64-strict.js");
const W = createRequire(import.meta.url)(STRICT), PLAIN = createRequire(import.meta.url)(path.join(ROOT, "wasm", "sh2-wasm-f64.js"));
const EXE = process.argv[2];
if (!EXE) { console.error("usage: node tests/r009_differences.mjs <compiler.exe>"); process.exit(2); }
const work = fs.mkdtempSync(path.join(os.tmpdir(), "r009-diff-"));

let checks = 0;
const bad = [];
const check = (ok, label) => { checks++; if (!ok) bad.push(label); };
const compiler = text => spawnSync(EXE, [], {input: text, maxBuffer: 1 << 28});
const same = (a, b) => a.length === b.length && Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;
const refusal = text => { try { W.compile(text); return null; } catch (error) { return String(error.message); } };

// ---- 1. nesting ---------------------------------------------------------------------------------
const LIMIT = 4095;
// the deepest level of a text, and the offset of the first parenthesis that opens level d
const deepest = text => { let d = 0, m = 0; for (const c of text) { if (c === "(") m = Math.max(m, ++d); else if (c === ")") d--; } return m; };
const opens = (text, level) => { let d = 0; for (let k = 0; k < text.length; k++) { if (text[k] === "(" && ++d === level) return k; if (text[k] === ")") d--; } return -1; };
const head = (effects = "bounded_stream", extra = "") => `(module t (profile sh2) (entry main)\n (fuel 100000) (effects ${effects}) (input 8) (output 8)\n (arena cells 4 (record (v u64)))\n${extra}`;
const main = (body, locals = "") => ` (fn main (params) (locals (s u64) (i u64) (q bool) (r f64)${locals}) (returns u64)\n  (block ${body} (putword output byte (u64 0) s) (return (u64 8)))))\n`;
// n levels of OPEN ... CLOSE around a core; each shape says how deep its core already is
const wrap = (open, close, core, n) => open.repeat(n) + core + close.repeat(n);
const shapes = {
  // name: d => text with deepest level d. Statements stand at level 4 (module, fn, block, statement).
  "add":           d => head() + main(`(assign s ${wrap("(add (u64 1) ", ")", "(u64 1)", d - 5)})`),
  "add, left":     d => head() + main(`(assign s ${wrap("(add ", " (u64 1))", "(u64 1)", d - 5)})`),
  "bnot":          d => head() + main(`(assign s ${wrap("(bnot ", ")", "(u64 1)", d - 5)})`),
  "not":           d => head() + main(`(assign q ${wrap("(not ", ")", "(lt s i)", d - 5)})`),
  "andthen":       d => head() + main(`(assign q ${wrap("(andthen true ", ")", "(lt s i)", d - 5)})`),
  "orelse":        d => head() + main(`(assign q ${wrap("(orelse false ", ")", "(eq s i)", d - 5)})`),
  "cast":          d => head() + main(`(assign s ${wrap("(cast u64 ", ")", "(u8 7)", d - 5)})`),
  "f64":           d => head() + main(`(assign r ${wrap("(fabs ", ")", "(f64 -2.5)", d - 5)}) (assign s (cast u64 r))`),
  "get":           d => head() + main(`(assign s ${wrap("(get cells v ", ")", "(u64 0)", d - 5)})`),
  "getword":       d => head() + main(`(assign s ${wrap("(getword output byte ", ")", "(u64 0)", d - 5)})`),
  "cadd":          d => head() + main(`(assign s ${wrap("(cadd (u64 1) ", ")", "(u64 1)", d - 5)})`),
  "udiv":          d => head() + main(`(assign s ${wrap("(udiv ", " (u64 1))", "(u64 9)", d - 5)})`),
  "shl":           d => head() + main(`(assign s ${wrap("(shl ", " (u64 0))", "(u64 9)", d - 5)})`),
  "call":          d => head() + ` (fn id (params (x u64)) (locals) (returns u64)\n  (block (return x)))\n` + main(`(assign s ${wrap("(call id ", ")", "(u64 5)", d - 5)})`),
  "host":          d => head("platform", " (bind twice (class source) (params (x u64)) (returns u64))\n") + main(`(assign s ${wrap("(host twice ", ")", "(u64 5)", d - 5)})`),
  "in a return":   d => head() + ` (fn main (params) (locals) (returns u64)\n  (block (return ${wrap("(band (u64 8) ", ")", "(u64 8)", d - 5)}))))\n`,
  "in a put":      d => head() + main(`(put cells v (u64 0) ${wrap("(add (u64 1) ", ")", "(u64 1)", d - 5)}) (assign s (get cells v (u64 0)))`),
  "in a put index": d => head() + main(`(put cells v ${wrap("(bxor (u64 1) ", ")", "(u64 1)", d - 5)} (u64 3))`),
  "in a require":  d => head() + main(`(require ${wrap("(not ", ")", "(lt s i)", d - 5 - (d % 2 ? 0 : 1))}${d % 2 ? "" : " 12"})`).replace("(lt s i)", d % 2 ? "(lt s i)" : "(not (eq s i))"),
  "in a condition": d => head() + main(`(if ${wrap("(not ", ")", "(lt s i)", d - 5)} (block (assign s (u64 1))) (block (assign s (u64 2))))`),
  // each if, while or for adds two levels: the statement and its block
  "if, first branch":  d => head() + main(wrap("(if true (block ", ") (block))", `(assign s ${(d - 5) % 2 ? "(bnot (u64 1))" : "(u64 1)"})`, (d - 5) >> 1)),
  "if, second branch": d => head() + main(wrap("(if false (block) (block ", "))", `(assign s ${(d - 5) % 2 ? "(bnot (u64 1))" : "(u64 1)"})`, (d - 5) >> 1)),
  "while":         d => head() + main(wrap("(while 1 (lt s (u64 1)) (block ", "))", `(assign s ${(d - 5) % 2 ? "(add s (u64 1))" : "(u64 1)"})`, (d - 5) >> 1)),
  "for":           d => head() + main(wrap("(for 2 i (u64 0) (u64 1) (block ", "))", `(assign s ${(d - 5) % 2 ? "(add s (u64 1))" : "(u64 1)"})`, (d - 5) >> 1)),
  "a define that holds a form": d => head("platform", ` (bind twice (class source) (params (x u64)) (returns u64))\n (define deep ${wrap("(host twice ", ")", "(u64 5)", d - 3)})\n`) + main("(assign s deep)"),
};
const deep = {};
for (const [name, make] of Object.entries(shapes)) {
  const at = make(LIMIT), over = make(LIMIT + 1);
  check(deepest(at) === LIMIT && deepest(over) === LIMIT + 1, `${name}: the kit's texts are ${deepest(at)} and ${deepest(over)} deep`);
  let js = null, why = null;
  try { js = W.compile(at); } catch (error) { why = String(error.message); }
  const w = compiler("(target wasm)\n" + at), n = compiler(at);
  check(js !== null, `${name}, ${LIMIT} deep: the JavaScript target refuses: ${why}`);
  check(w.status === 0 && js !== null && same(w.stdout, js.bytes), `${name}, ${LIMIT} deep: (target wasm) exit ${w.status & 255}, or other bytes than the JavaScript target`);
  check(n.status === 0 && n.stdout.length > 0, `${name}, ${LIMIT} deep: native exit ${n.status & 255}`);
  if (js !== null) { let plain = null; try { plain = PLAIN.compile(at); } catch { /* reported below */ } check(plain !== null && same(plain.bytes, js.bytes), `${name}, ${LIMIT} deep: the plain JavaScript target differs`); }
  deep[name] = {text: at, js, native: n};
  const place = opens(over, LIMIT + 1), jo = refusal(over), wo = compiler("(target wasm)\n" + over), no = compiler(over);
  check(jo !== null && /refused nesting limit$/.test(jo), `${name}, ${LIMIT + 1} deep: the JavaScript target: ${jo === null ? "accepted" : jo}`);
  check((no.status & 255) === 12 && no.status >>> 8 === place && no.stdout.length === 0, `${name}, ${LIMIT + 1} deep: native exit ${no.status & 255} at ${no.status >>> 8}, expected 12 at ${place}`);
  check((wo.status & 255) === 12 && wo.status >>> 8 === place + 14 && wo.stdout.length === 0, `${name}, ${LIMIT + 1} deep: (target wasm) exit ${wo.status & 255} at ${wo.status >>> 8}, expected 12 at ${place + 14}`);
}
// a source that breaks another rule as well is refused for its nesting, by all three
{
  const text = shapes.add(LIMIT + 1).replace("(assign s ", "(assign nope ");
  const j = refusal(text), n = compiler(text), w = compiler("(target wasm)\n" + text);
  check(j !== null && /nesting limit$/.test(j) && (n.status & 255) === 12 && (w.status & 255) === 12, `too deep and an unknown name: ${j}, native ${n.status & 255}, (target wasm) ${w.status & 255}`);
}
// parentheses that are no program at all
for (const [name, d, category] of [["4095 open, closed", LIMIT, null], ["4096 open, closed", LIMIT + 1, 12], ["4096 open, not closed", -(LIMIT + 1), 12]]) {
  const text = "(".repeat(Math.abs(d)) + (d > 0 ? ")".repeat(d) : ""), j = refusal(text), n = compiler(text), w = compiler("(target wasm)\n" + text);
  check(j !== null && (category === null ? !/nesting/.test(j) : /nesting limit$/.test(j)) && n.status !== 0 && (n.status & 255) === (w.status & 255) && (category === null || (n.status & 255) === 12),
        `${name}: JavaScript target ${j}, native ${n.status & 255}, (target wasm) ${w.status & 255}`);
}
// the deep programs run alike
let ran = 0;
for (const [name, {js, native}] of Object.entries(deep)) {
  if (!js || native.status !== 0 || js.bindings?.length) continue;
  const program = path.join(work, "deep.exe");
  fs.writeFileSync(program, native.stdout);
  const input = Buffer.from("0102030405060708", "hex"), a = W.instantiate(js).run(new Uint8Array(input)), b = spawnSync(program, [], {input});
  ran++;
  check(a.halt ? b.status === a.halt && b.stdout.length === 0 : b.status === 0 && same(b.stdout, a.output), `${name}, ${LIMIT} deep, run: native exit ${b.status} ${b.stdout.toString("hex")}, JavaScript target halt ${a.halt} ${Buffer.from(a.output).toString("hex")}`);
}
// the JavaScript target with a small stack
{
  const list = path.join(work, "deep.json");
  fs.writeFileSync(list, JSON.stringify(Object.entries(deep).map(([name, {text, js}]) => [name, text, js ? Buffer.from(js.bytes).toString("hex") : null])));
  const script = `const W = require(${JSON.stringify(STRICT)}); const out = [];
for (const [name, text, hex] of JSON.parse(require("fs").readFileSync(${JSON.stringify(list)}, "utf8"))) {
  try { out.push(Buffer.from(W.compile(text).bytes).toString("hex") === hex ? "same" : name + ": other bytes"); } catch (error) { out.push(name + ": " + error.message); }
}
console.log(JSON.stringify(out));`;
  const small = spawnSync(process.execPath, ["--stack-size=200", "-e", script], {encoding: "utf8", maxBuffer: 1 << 28});
  let out = [];
  try { out = JSON.parse(small.stdout); } catch { /* reported below */ }
  check(small.status === 0 && out.length === Object.keys(deep).length, `node --stack-size=200: exit ${small.status} ${String(small.stderr).slice(0, 200)}`);
  for (const line of out) check(line === "same", `node --stack-size=200: ${line}`);
}
// if the engine's stack does run out inside the JavaScript target, that is a refusal too. The
// engine's error is imitated here (compile reads options.nan): one of its own is not provoked,
// because a Node that is out of stack can end with a fatal error instead of a RangeError.
for (const [error, converted] of [[new RangeError("Maximum call stack size exceeded"), true], [Object.assign(new Error("too much recursion"), {name: "InternalError"}), true],
                                  [new RangeError("Invalid array length"), false], [new TypeError("Maximum call stack size exceeded"), false]]) {
  let got = null;
  try { W.compile(shapes.add(40), {get nan() { throw error; }}); } catch (thrown) { got = thrown; }
  check(converted ? got !== error && got instanceof Error && /refused nesting limit \(the JavaScript stack ran out/.test(got.message) : got === error,
        `${error.name} "${error.message}" inside compile: ${got && got.message}`);
}

// ---- 2. the runner -------------------------------------------------------------------------------
{
  // the entry returns the first input word; with 16 input bytes it first stores the second in an arena
  const text = `(module t (profile sh2) (entry main)\n (fuel 1000) (effects bounded_stream) (input 16) (output 8)\n (arena keep 1 (record (v u64)))\n (fn main (params) (locals) (returns u64)\n  (block\n   (if (eq (len input) (u64 16)) (block (put keep v (u64 0) (getword input byte (u64 8)))) (block))\n   (putword output byte (u64 0) (get keep v (u64 0)))\n   (return (getword input byte (u64 0))))))\n`;
  const js = W.compile(text), n = compiler(text), w = compiler("(target wasm)\n" + text);
  check(n.status === 0 && w.status === 0 && same(w.stdout, js.bytes), "runner module: compiled three ways");
  const program = path.join(work, "run.exe");
  fs.writeFileSync(program, n.stdout);
  const word = v => { const b = Buffer.alloc(8); b.writeBigUInt64LE(v); return b; };
  for (const [what, value, halt] of [["8 = (output 8)", 8n, 0], ["0", 0n, 0], ["9", 9n, 11], ["2^32", 1n << 32n, 11], ["2^63 - 1", (1n << 63n) - 1n, 11], ["2^63", 1n << 63n, 11],
                                     ["2^64 - 11", (1n << 64n) - 11n, 11], ["2^64 - 3", (1n << 64n) - 3n, 11], ["2^64 - 1", (1n << 64n) - 1n, 11]]) {
    const input = word(value), a = W.instantiate(js).run(new Uint8Array(input)), b = spawnSync(program, [], {input});
    check(a.halt === halt && (halt ? a.output.length === 0 : a.output.length === Number(value)) && a.used === 3n, `entry returns ${what}: JavaScript target halt ${a.halt}, ${a.output.length} bytes, fuel ${a.used}`);
    check(b.status === halt && b.stdout.length === (halt ? 0 : Number(value)), `entry returns ${what}: native exit ${b.status}, ${b.stdout.length} bytes`);
    const p = PLAIN.instantiate(PLAIN.compile(text)).run(new Uint8Array(input));
    check(p.halt === a.halt && same(p.output, a.output), `entry returns ${what}: the plain JavaScript target differs`);
  }
  for (const length of [17, 18, 64, 100000]) {
    const input = Buffer.alloc(length, 1);
    input.writeBigUInt64LE(8n);
    const a = W.instantiate(js).run(new Uint8Array(input)), b = spawnSync(program, [], {input});
    check(a.halt === 2 && a.output.length === 0 && a.used === 0n, `${length} input bytes for (input 16): JavaScript target ${JSON.stringify({halt: a.halt, bytes: a.output.length, used: String(a.used)})}`);
    check(b.status === 2 && b.stdout.length === 0, `${length} input bytes for (input 16): native exit ${b.status}, ${b.stdout.length} bytes`);
  }
  {
    const input = Buffer.alloc(16, 0);
    input.writeBigUInt64LE(8n);
    const a = W.instantiate(js).run(new Uint8Array(input)), b = spawnSync(program, [], {input});
    check(a.halt === 0 && b.status === 0 && same(a.output, b.stdout), "16 input bytes for (input 16): both run");
  }
  // an instance is as it was after an input that is too long
  const instance = W.instantiate(js), first = Buffer.concat([word(8n), word(0x1122334455667788n)]);
  const one = instance.run(new Uint8Array(first)), before = Buffer.from(instance.memory());
  const long = instance.run(new Uint8Array(Buffer.alloc(40, 0xee)));
  check(long.halt === 2 && same(before, instance.memory()), "an input that is too long leaves the instance's memory as it was");
  const two = instance.run(new Uint8Array(word(8n)));
  check(one.halt === 0 && two.halt === 0 && Buffer.from(two.output).readBigUInt64LE() === 0x1122334455667788n, "the arena kept by the instance is intact after it");
  const direct = instance.runLength(17);
  check(direct.result === -2n && direct.used === 0n, `runLength(17): ${direct.result} ${direct.used}`);
  let threw = false;
  try { instance.runLength(-1); } catch { threw = true; }
  check(threw, "runLength(-1) throws");
}

// ---- 3. no (profile sh2) -------------------------------------------------------------------------
{
  const body = fuel => `(entry main)\n (fuel ${fuel}) (effects bounded_stream) (input 8) (output 8)\n (fn main (params) (locals) (returns u64)\n  (block (putword output byte (u64 0) (add (u64 40) (len input))) (return (u64 8)))))\n`;
  const withProfile = "(module t (profile sh2) " + body(1000), base = "(module t " + body(1000);
  const n = compiler(base), w = compiler("(target wasm)\n" + base), p = compiler(withProfile);
  check(n.status === 0 && p.status === 0, `no profile: native exit ${n.status & 255}; with it ${p.status & 255}`);
  check((w.status & 255) === 21 && w.stdout.length === 0, `no profile: (target wasm) exit ${w.status & 255}`);
  for (const [which, target] of [["strict", W], ["plain", PLAIN]]) {
    let message = "accepted";
    try { target.compile(base); } catch (error) { message = String(error.message); }
    check(/refused (\(strict\) )?no \(profile sh2\): .*base profile.*native/.test(message), `no profile: the ${which} JavaScript target: ${message}`);
  }
  if (n.status === 0 && p.status === 0) {
    const run = bytes => { const file = path.join(work, "profile.exe"); fs.writeFileSync(file, bytes); return spawnSync(file, [], {input: Buffer.from("abc")}); };
    const a = run(n.stdout), b = run(p.stdout), c = W.instantiate(W.compile(withProfile)).run(new Uint8Array(Buffer.from("abc")));
    check(a.status === 0 && b.status === 0 && same(a.stdout, b.stdout) && same(a.stdout, c.output), "no profile: the native program runs as the one with (profile sh2)");
  }
  // the base profile's smaller limits, natively
  const big = compiler("(module t " + body(5000001)), edge = compiler("(module t " + body(5000000)), sh2 = compiler("(module t (profile sh2) " + body(5000001));
  check((big.status & 255) === 18 && edge.status === 0 && sh2.status === 0, `base profile fuel limit: 5000001 exit ${big.status & 255}, 5000000 exit ${edge.status & 255}, with (profile sh2) exit ${sh2.status & 255}`);
  const fns = k => Array.from({length: k - 1}, (_, i) => ` (fn f${i} (params) (locals) (returns u64)\n  (block (return (u64 0))))\n`).join("");
  const baseModule = (header, arenas, loop, functions) => `(module t ${header}(entry main)\n (fuel 1000) (effects bounded_stream) ${arenas}\n${fns(functions)} (fn main (params) (locals (i u64)) (returns u64)\n  (block (while ${loop} (lt i (u64 1)) (block (assign i (u64 1)))) (return (u64 0)))))\n`;
  for (const [what, arenas, loop, functions, over] of [
    ["at the base limits", "(input 8) (output 8) (arena a 65536 (record (v u64)))", 5000000, 48, false],
    ["a loop limit of 5000001", "(input 8) (output 8)", 5000001, 1, true],
    ["an arena of 65537", "(input 8) (output 8) (arena a 65537 (record (v u64)))", 8, 1, true],
    ["an input of 65537", "(input 65537) (output 8)", 8, 1, true],
    ["an output of 65537", "(input 8) (output 65537)", 8, 1, true],
    ["131072 cells", "(input 8) (output 8) (arena a 65528 (record (v u64) (w u64)))", 8, 1, false],
    ["131073 cells", "(input 9) (output 8) (arena a 65528 (record (v u64) (w u64)))", 8, 1, true],
    ["49 functions", "(input 8) (output 8)", 8, 49, true]]) {
    const b = compiler(baseModule("", arenas, loop, functions)), s = compiler(baseModule("(profile sh2) ", arenas, loop, functions));
    check((over ? (b.status & 255) === 18 : b.status === 0) && s.status === 0, `base profile, ${what}: exit ${b.status & 255}; with (profile sh2) exit ${s.status & 255}`);
  }
  check(/refused \(strict\) \(profile sh2\)$/.test(refusal("(module t (profile other) " + body(1000)) || ""), "(profile other): " + refusal("(module t (profile other) " + body(1000)));
}

// a define whose expression names itself, directly or through another define, and is used:
// refused by all three as a define cycle (the compiler: category 19). Before r009 the JavaScript
// target ended in a stack overflow on this; once its walks were made iterative it would expand
// without end. A cycle among defines that no function uses is accepted by all three.
{
  const head = "(module e (profile sh2) (entry main) (fuel 1000) (effects platform) (input 8) (output 64)\n (bind r (class source) (params (k u64)) (returns u64))\n";
  for (const [what, defs, used] of [["direct", "(define x (host r x))", true], ["through another", "(define a (host r b)) (define b (host r a))", true], ["unused", "(define a (host r b)) (define b (host r a))", false]]) {
    const text = head + " " + defs + "\n (fn main (params) (locals) (returns u64) (block (return " + (used ? (what === "direct" ? "x" : "a") : "(u64 0)") + "))))\n";
    const n = compiler(text), w = compiler("(target wasm)\n" + text);
    const js = [W, PLAIN].map(T => { try { T.compile(text); return "accepted"; } catch (e) { return /define cycle/.test(e.message) ? "cycle" : "other: " + e.message.slice(0, 60); } });
    if (used) check((n.status & 255) === 19 && (w.status & 255) === 19 && js[0] === "cycle" && js[1] === "cycle", `define cycle, ${what}: native exit ${n.status & 255}, wasm exit ${w.status & 255}, JS ${js}`);
    else check(n.status === 0 && w.status === 0 && js[0] === "accepted" && js[1] === "accepted", `define cycle, ${what}: native exit ${n.status}, wasm exit ${w.status}, JS ${js}`);
  }
}

for (const line of bad.slice(0, 25)) console.log("FAIL " + line);
console.log((bad.length ? `RESULT FAIL ${bad.length} of ` : "RESULT PASS ") + `${checks} checks: ${Object.keys(shapes).length} shapes at ${LIMIT} and ${LIMIT + 1} levels, ${ran} deep programs run, runner and profile cases`);
process.exit(bad.length ? 1 : 0);
