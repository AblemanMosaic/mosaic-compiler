// r009: whole-record copy, byte copy and fixed arrays as fields.
//
//   node tests/r009_records.mjs <compiler.exe>
//
// The forms (LANGUAGE.md section 5.1):
//   (arena NAME N (record ... (FIELD TYPE COUNT) ...))   a fixed array of COUNT cells in each record
//   (geta R FIELD INDEX SUB), (puta R FIELD INDEX SUB VALUE)   one cell of such a field
//   (copy DST DI SRC SI)          record SI of SRC to record DI of DST, two record regions of one shape
//   (copy DST DI SRC SI COUNT)    COUNT bytes between byte regions, as if through a buffer
// What is checked:
//   - every program: the JavaScript target (strict and plain) and the compiler with (target wasm)
//     give the same module bytes; the native program gives the JavaScript target's output and halt;
//   - a machine written in Tessera runs scripts of copies, fills, geta and puta over two record
//     arenas of every field type and three array fields, two byte arenas, a data form, the input
//     and the output, by name and through region parameters. A model in JavaScript (model below)
//     runs the same scripts: output and halt of both targets must be the model's. Written cases
//     first (each kind of copy, both directions of overlap, zero counts, exact ends, each index
//     one too far), then scripts drawn at random from a fixed seed;
//   - a copy that halts writes nothing: the memory of a kept WebAssembly instance is unchanged;
//   - the order of evaluation and of the checks, by operands that halt with another code;
//   - fuel: a copy costs 1 and 1 more for each full 64 bytes. The JavaScript target reports it;
//     the native program is held to it by running it at every fuel around the exact need;
//   - the memory a platform host is handed for (reads A) of an arena with array fields: 8 bytes a
//     cell, the cells of an array one after another, record after record; the stride in
//     mosaic.bindings;
//   - sources that must be refused are refused by all three, natively and with (target wasm) in
//     the same category.
// Not checked here: the memory a native host is handed (that needs the C carrier of qualify.py).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { mapOf, faults } from "../tools/sourcemap.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const W = createRequire(import.meta.url)(path.join(ROOT, "wasm", "sh2-wasm-f64-strict.js"));
const PLAIN = createRequire(import.meta.url)(path.join(ROOT, "wasm", "sh2-wasm-f64.js"));
const EXE = process.argv[2];
if (!EXE) { console.error("usage: node tests/r009_records.mjs <compiler.exe>"); process.exit(2); }
const work = fs.mkdtempSync(path.join(os.tmpdir(), "r009-records-"));

let checks = 0;
const bad = [];
const check = (ok, label) => { checks++; if (!ok) bad.push(label); return ok; };
const compiler = text => spawnSync(EXE, [], {input: text, maxBuffer: 1 << 28});
const same = (a, b) => a.length === b.length && Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;
const hex = bytes => Buffer.from(bytes).toString("hex");
const tally = {results: 0, halts: {}};
const note = halt => { if (halt) tally.halts[halt] = (tally.halts[halt] || 0) + 1; else tally.results++; };
const jsRun = (instance, bytes) => { try { return instance.run(new Uint8Array(bytes)); } catch (error) { return {halt: -1, output: [], error: String(error.message).slice(0, 80)}; } };
let built = 0;
// Compile a program three ways; returns {js, exe} or null.
function build(name, text) {
  let js;
  try { js = W.compile(text); } catch (error) { check(false, `${name}: the JavaScript target refuses: ${error.message}`); return null; }
  let plain = null;
  try { plain = PLAIN.compile(text); } catch (error) { check(false, `${name}: the plain JavaScript target refuses: ${error.message}`); }
  if (plain) check(same(plain.bytes, js.bytes), `${name}: the plain JavaScript target's bytes differ from the strict target's`);
  const w = compiler("(target wasm)\n" + text), n = compiler(text);
  check(w.status === 0 && same(w.stdout, js.bytes), `${name}: (target wasm) differs from the JavaScript target (exit ${w.status & 255}, offset ${w.status >>> 8})`);
  if (!check(n.status === 0, `${name}: refused natively (exit ${n.status & 255}, offset ${n.status >>> 8})`)) return null;
  const exe = path.join(work, "p" + (++built) + ".exe");
  fs.writeFileSync(exe, n.stdout);
  return {js, exe, text};
}
// One input: the native program and the JavaScript target (a fresh instance) agree. want: {halt}
// or {output} when the result is known beforehand.
function run(name, b, bytes, want) {
  const js = jsRun(W.instantiate(b.js), bytes);
  note(js.halt);
  const ran = spawnSync(b.exe, [], {input: Buffer.from(bytes), maxBuffer: 1 << 28});
  check(js.halt > 0 ? ran.status === js.halt && ran.stdout.length === 0 : js.halt === 0 && ran.status === 0 && same(ran.stdout, js.output),
        `${name}: native exit ${ran.status} ${hex(ran.stdout).slice(0, 48)}, JavaScript target ${js.error || js.halt + ":" + hex(js.output).slice(0, 48)}`);
  if (want && want.halt !== undefined) check(js.halt === want.halt, `${name}: halt ${js.error || js.halt}, expected ${want.halt}`);
  if (want && want.output !== undefined) check(js.halt === 0 && same(js.output, want.output), `${name}: ${js.error || js.halt + ":" + hex(js.output).slice(0, 80)}, expected output ${hex(want.output).slice(0, 80)}`);
  return js;
}
const head = (name, fuel, input, output, extra = "") => `(module ${name} (profile sh2) (entry main)\n (fuel ${fuel}) (effects bounded_stream) (input ${input}) (output ${output})${extra}\n`;
const u64 = n => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt.asUintN(64, BigInt(n))); return b; };

// ---- the machine ---------------------------------------------------------------------------------
// One record: 14 cells. Every type as a plain field, and three array fields.
const FIELDS = "(id u64) (tag u8) (w u32) (s i32) (l i64) (ok bool) (x f64) (v i64 3) (h u8 2) (g f64 2)";
const REC = `(record ${FIELDS})`;
const CELLS = 14, OFF = {id: 0, tag: 1, w: 2, s: 3, l: 4, ok: 5, x: 6, v: 7, h: 10, g: 12}, COUNT = {v: 3, h: 2, g: 2};
const CAP = {ra: 6, rb: 4, ba: 40, bb: 24, dd: 16, output: 8192};
const SCRATCH = 512;                    // output bytes 0..511 are a byte region of the scripts
const DD = Array.from({length: 16}, (_, k) => (k * 17 + 3) & 255);
const SNAN = 0x7FF0000000000001n, NNAN = 0xFFF0000000000000n;
// The script is the input: four bytes an operation, (op a b c).
const OP = {
  rr: 0, br: 1, rb: 2, prr: 3, pbb: 4, pbr: 5,            // record copies: by name, through parameters
  fa: 6, fb: 7, pv: 8, ph: 9, pg: 10,                     // fill a record; puta
  aa: 11, ba: 12, ai: 13, ad: 14, oa: 15, oo: 16,         // byte copies by name
  pai: 17, pod: 18, pbb2: 19, pao: 20, bo: 21,            // byte copies through parameters; bb from output
  ob: 22, prb: 23,                                        // output from bb; record copy ra from rb through parameters
};
const machine = head("machine", 2000000, 4096, CAP.output) + ` (arena ra ${CAP.ra} ${REC})
 (arena rb ${CAP.rb} ${REC})
 (arena ba ${CAP.ba} (bytes))
 (arena bb ${CAP.bb} (bytes))
 (data dd (hex ${hex(DD)}))
 (fn cp (params (d ${REC}) (s ${REC}) (di u64) (si u64)) (locals) (returns u64)
  (block
   (copy d di s si)
   (return (cap d))))
 (fn bcp (params (d (bytes)) (s (bytes read)) (di u64) (si u64) (n u64)) (locals) (returns u64)
  (block
   (copy d di s si n)
   (return n)))
 (fn fill (params (t ${REC}) (i u64) (seed u64)) (locals (k u64)) (returns u64)
  (block
   (put t id i (mul (add seed (u64 1)) (u64 1000000007)))
   (put t tag i (cast u8 seed))
   (put t w i (cast u32 (mul (add seed (u64 3)) (u64 16777619))))
   (put t s i (sub (i32 -7) (cast i32 seed)))
   (put t l i (sub (i64 -9000000000) (cast i64 seed)))
   (put t ok i (eq (band seed (u64 1)) (u64 1)))
   (put t x i (cast f64 (bor (u64 ${SNAN}) (shl seed (u64 8)))))
   (for 3 k (u64 0) (u64 3) (block (puta t v i k (sub (i64 0) (cast i64 (add seed k))))))
   (for 2 k (u64 0) (u64 2) (block (puta t h i k (cast u8 (add seed k)))))
   (for 2 k (u64 0) (u64 2) (block (puta t g i k (cast f64 (bor (u64 ${NNAN}) (add (shl seed (u64 4)) k))))))
   (return (u64 0))))
 (fn setg (params (t ${REC}) (i u64) (k u64) (c u64)) (locals) (returns u64)
  (block
   (puta t g i k (utof c))
   (return (u64 0))))
 (fn dump (params (t ${REC}) (at u64)) (locals (i u64) (k u64) (p u64)) (returns u64)
  (block
   (assign p at)
   (for 8 i (u64 0) (cap t) (block
    (putword output byte p (get t id i))
    (putword output byte (add p (u64 8)) (cast u64 (get t tag i)))
    (putword output byte (add p (u64 16)) (cast u64 (get t w i)))
    (putword output byte (add p (u64 24)) (cast u64 (get t s i)))
    (putword output byte (add p (u64 32)) (cast u64 (get t l i)))
    (if (get t ok i) (block (putword output byte (add p (u64 40)) (u64 1))) (block (putword output byte (add p (u64 40)) (u64 0))))
    (putword output byte (add p (u64 48)) (cast u64 (get t x i)))
    (assign p (add p (u64 56)))
    (for 3 k (u64 0) (u64 3) (block (putword output byte p (cast u64 (geta t v i k))) (assign p (add p (u64 8)))))
    (for 2 k (u64 0) (u64 2) (block (putword output byte p (cast u64 (geta t h i k))) (assign p (add p (u64 8)))))
    (for 2 k (u64 0) (u64 2) (block (putword output byte p (cast u64 (geta t g i k))) (assign p (add p (u64 8)))))))
   (return p)))
 (fn main (params) (locals (pc u64) (op u8) (a u64) (b u64) (c u64) (n u64) (i u64) (p u64) (unused u64)) (returns u64)
  (block
   (assign n (len input))
   (while 1024 (lt (add pc (u64 3)) n) (block
    (assign op (get input byte pc))
    (assign a (cast u64 (get input byte (add pc (u64 1)))))
    (assign b (cast u64 (get input byte (add pc (u64 2)))))
    (assign c (cast u64 (get input byte (add pc (u64 3)))))
    (assign pc (add pc (u64 4)))
    (if (eq op (u8 ${OP.rr})) (block (copy ra a ra b)) (block))
    (if (eq op (u8 ${OP.br})) (block (copy rb a ra b)) (block))
    (if (eq op (u8 ${OP.rb})) (block (copy ra a rb b)) (block))
    (if (eq op (u8 ${OP.prr})) (block (assign unused (call cp ra ra a b))) (block))
    (if (eq op (u8 ${OP.pbb})) (block (assign unused (call cp rb rb a b))) (block))
    (if (eq op (u8 ${OP.pbr})) (block (assign unused (call cp rb ra a b))) (block))
    (if (eq op (u8 ${OP.prb})) (block (assign unused (call cp ra rb a b))) (block))
    (if (eq op (u8 ${OP.fa})) (block (assign unused (call fill ra a c))) (block))
    (if (eq op (u8 ${OP.fb})) (block (assign unused (call fill rb a c))) (block))
    (if (eq op (u8 ${OP.pv})) (block (puta ra v a b (cast i64 (sub c (u64 128))))) (block))
    (if (eq op (u8 ${OP.ph})) (block (puta rb h a b (cast u8 c))) (block))
    (if (eq op (u8 ${OP.pg})) (block (assign unused (call setg rb a b c))) (block))
    (if (eq op (u8 ${OP.aa})) (block (copy ba a ba b c)) (block))
    (if (eq op (u8 ${OP.ba})) (block (copy bb a ba b c)) (block))
    (if (eq op (u8 ${OP.ai})) (block (copy ba a input b c)) (block))
    (if (eq op (u8 ${OP.ad})) (block (copy ba a dd b c)) (block))
    (if (eq op (u8 ${OP.oa})) (block (copy output a ba b c)) (block))
    (if (eq op (u8 ${OP.oo})) (block (copy output a output b c)) (block))
    (if (eq op (u8 ${OP.bo})) (block (copy bb a output b c)) (block))
    (if (eq op (u8 ${OP.ob})) (block (copy output a bb b c)) (block))
    (if (eq op (u8 ${OP.pai})) (block (assign unused (call bcp ba input a b c))) (block))
    (if (eq op (u8 ${OP.pod})) (block (assign unused (call bcp output dd a b c))) (block))
    (if (eq op (u8 ${OP.pbb2})) (block (assign unused (call bcp bb bb a b c))) (block))
    (if (eq op (u8 ${OP.pao})) (block (assign unused (call bcp ba output a b c))) (block))))
   (assign p (call dump ra (u64 ${SCRATCH})))
   (assign p (call dump rb p))
   (for 64 i (u64 0) (cap ba) (block (put output byte (add p i) (get ba byte i))))
   (assign p (add p (cap ba)))
   (for 64 i (u64 0) (cap bb) (block (put output byte (add p i) (get bb byte i))))
   (return (add p (cap bb))))))
`;
// The model: the same script on JavaScript arrays. Returns {halt} or {output}.
const M64 = (1n << 64n) - 1n;
const f64bits = x => { const b = Buffer.alloc(8); b.writeDoubleLE(x); return b.readBigUInt64LE(); };
function model(script) {
  const rec = {ra: Array.from({length: CAP.ra}, () => new Array(CELLS).fill(0n)), rb: Array.from({length: CAP.rb}, () => new Array(CELLS).fill(0n))};
  const bytes = {ba: new Uint8Array(CAP.ba), bb: new Uint8Array(CAP.bb), dd: Uint8Array.from(DD), input: Uint8Array.from(script), output: new Uint8Array(CAP.output)};
  const HALT = Symbol("halt");
  const need = ok => { if (!ok) throw HALT; };
  const recordCopy = (d, di, s, si) => { need(di < rec[d].length); need(si < rec[s].length); rec[d][di] = rec[s][si].slice(); };
  const byteCopy = (d, di, s, si, n) => {
    for (const [r, at] of [[d, di], [s, si]]) { need(n <= bytes[r].length); need(at <= bytes[r].length - n); }
    bytes[d].set(bytes[s].slice(si, si + n), di);
  };
  const fill = (t, i, seed) => {
    need(i < rec[t].length);
    const r = rec[t][i], s = BigInt(seed);
    r[OFF.id] = ((s + 1n) * 1000000007n) & M64;
    r[OFF.tag] = s & 255n;
    r[OFF.w] = ((s + 3n) * 16777619n) & 0xffffffffn;
    r[OFF.s] = BigInt.asUintN(64, -7n - s);
    r[OFF.l] = BigInt.asUintN(64, -9000000000n - s);
    r[OFF.ok] = s & 1n;
    r[OFF.x] = SNAN | (s << 8n);
    for (let k = 0n; k < 3n; k++) r[OFF.v + Number(k)] = BigInt.asUintN(64, -(s + k));
    for (let k = 0n; k < 2n; k++) r[OFF.h + Number(k)] = (s + k) & 255n;
    for (let k = 0n; k < 2n; k++) r[OFF.g + Number(k)] = NNAN | ((s << 4n) + k);
  };
  const puta = (t, f, i, k, value) => { need(i < rec[t].length); need(k < COUNT[f]); rec[t][i][OFF[f] + k] = value; };
  try {
    for (let pc = 0; pc + 3 < script.length; pc += 4) {
      const [op, a, b, c] = script.slice(pc, pc + 4);
      if (op === OP.rr || op === OP.prr) recordCopy("ra", a, "ra", b);
      else if (op === OP.br || op === OP.pbr) recordCopy("rb", a, "ra", b);
      else if (op === OP.rb || op === OP.prb) recordCopy("ra", a, "rb", b);
      else if (op === OP.pbb) recordCopy("rb", a, "rb", b);
      else if (op === OP.fa) fill("ra", a, c);
      else if (op === OP.fb) fill("rb", a, c);
      else if (op === OP.pv) puta("ra", "v", a, b, BigInt.asUintN(64, BigInt(c) - 128n));
      else if (op === OP.ph) puta("rb", "h", a, b, BigInt(c));
      else if (op === OP.pg) puta("rb", "g", a, b, f64bits(c));
      else if (op === OP.aa) byteCopy("ba", a, "ba", b, c);
      else if (op === OP.ba) byteCopy("bb", a, "ba", b, c);
      else if (op === OP.ai || op === OP.pai) byteCopy("ba", a, "input", b, c);
      else if (op === OP.ad) byteCopy("ba", a, "dd", b, c);
      else if (op === OP.oa) byteCopy("output", a, "ba", b, c);
      else if (op === OP.oo) byteCopy("output", a, "output", b, c);
      else if (op === OP.bo) byteCopy("bb", a, "output", b, c);
      else if (op === OP.ob) byteCopy("output", a, "bb", b, c);
      else if (op === OP.pod) byteCopy("output", a, "dd", b, c);
      else if (op === OP.pbb2) byteCopy("bb", a, "bb", b, c);
      else if (op === OP.pao) byteCopy("ba", a, "output", b, c);
    }
  } catch (error) { if (error === HALT) return {halt: 4}; throw error; }
  const out = [Buffer.from(bytes.output.subarray(0, SCRATCH))];
  for (const t of ["ra", "rb"]) for (const r of rec[t]) for (const cell of r) out.push(u64(cell));
  out.push(Buffer.from(bytes.ba), Buffer.from(bytes.bb));
  return {output: Buffer.concat(out), rec, bytes};
}
const M = build("machine", machine);
const S = (...ops) => ops.flat();
let scripts = 0;
// a script: both targets against the model
function play(name, script, wantHalt) {
  const m = model(script);
  scripts++;
  if (wantHalt !== undefined) check((m.halt || 0) === wantHalt, `${name}: the model halts ${m.halt || 0}, the case expects ${wantHalt}`);
  return run(name, M, script, m.halt ? {halt: m.halt} : {output: m.output});
}

// ---- 1. record copies ----------------------------------------------------------------------------
if (M) {
  const filled = S([OP.fa, 0, 0, 11], [OP.fa, 1, 0, 200], [OP.fa, 5, 0, 77], [OP.fb, 0, 0, 3], [OP.fb, 3, 0, 255], [OP.pg, 3, 1, 9]);
  for (const [name, ops, halt] of [
    ["filled, nothing copied", [], 0],
    ["between two arenas", [[OP.br, 2, 1, 0]], 0],
    ["between two arenas, the other way", [[OP.rb, 4, 3, 0]], 0],
    ["within one arena", [[OP.rr, 3, 5, 0]], 0],
    ["within one arena, onto a filled record", [[OP.rr, 1, 0, 0]], 0],
    ["the same index", [[OP.rr, 1, 1, 0]], 0],
    ["the last record of each", [[OP.br, 3, 5, 0], [OP.rb, 5, 0, 0]], 0],
    ["through parameters, two arenas", [[OP.pbr, 1, 5, 0], [OP.prb, 2, 3, 0]], 0],
    ["through parameters, one arena twice", [[OP.prr, 4, 1, 0], [OP.pbb, 2, 3, 0]], 0],
    ["through parameters, the same index", [[OP.pbb, 3, 3, 0]], 0],
    ["a chain of copies", [[OP.br, 1, 0, 0], [OP.rb, 2, 1, 0], [OP.rr, 3, 2, 0], [OP.prb, 4, 3, 0], [OP.pbr, 2, 4, 0]], 0],
    ["the destination one too far", [[OP.rr, 6, 0, 0]], 4],
    ["the source one too far", [[OP.rr, 0, 6, 0]], 4],
    ["the destination one too far, two arenas", [[OP.br, 4, 0, 0]], 4],
    ["the source one too far, two arenas", [[OP.rb, 0, 4, 0]], 4],
    ["a source index that is in range in the other arena only", [[OP.rb, 5, 5, 0]], 4],
    ["through parameters, the destination one too far", [[OP.pbr, 4, 0, 0]], 4],
    ["through parameters, the source one too far", [[OP.prb, 0, 4, 0]], 4],
    ["both too far", [[OP.rr, 255, 255, 0]], 4],
  ]) play("record copy, " + name, S(filled, ...ops), halt);
  // a copy that halts writes nothing: one instance, its memory before and after
  for (const [name, op] of [["destination", [OP.rr, 6, 1, 0]], ["source", [OP.br, 2, 6, 0]], ["destination, parameters", [OP.prb, 6, 0, 0]], ["source, parameters", [OP.pbr, 0, 6, 0]]]) {
    const instance = W.instantiate(M.js);
    const first = jsRun(instance, filled), before = instance.memory().slice(M.js.inputCap);
    const halted = jsRun(instance, S(op));
    const after = instance.memory().slice(M.js.inputCap);
    check(first.halt === 0 && halted.halt === 4 && same(before, after), `kept instance, record copy with the ${name} too far: halt ${halted.halt}, memory ${same(before, after) ? "unchanged" : "changed"}`);
    const again = jsRun(instance, []);
    check(again.halt === 0 && same(again.output, first.output), `kept instance, record copy with the ${name} too far: the arenas read back differ`);
  }
}

// ---- 2. array fields -----------------------------------------------------------------------------
if (M) {
  for (const [name, ops, halt] of [
    ["puta at 0", [[OP.pv, 0, 0, 1]], 0],
    ["puta at COUNT - 1", [[OP.pv, 5, 2, 250], [OP.ph, 3, 1, 9], [OP.pg, 0, 1, 3]], 0],
    ["puta at COUNT", [[OP.pv, 0, 3, 1]], 4],
    ["puta at COUNT, a u8 array", [[OP.ph, 0, 2, 1]], 4],
    ["puta at COUNT through a parameter", [[OP.pg, 0, 2, 1]], 4],
    ["puta, the record one too far", [[OP.pv, 6, 0, 1]], 4],
    ["puta, the record one too far through a parameter", [[OP.pg, 4, 0, 1]], 4],
    ["puta, the last cell of the last record", [[OP.pv, 5, 2, 1], [OP.pg, 3, 1, 200], [OP.ph, 3, 1, 255]], 0],
    ["every cell of two records, then a copy", [[OP.fa, 2, 0, 9], [OP.pv, 2, 0, 0], [OP.pv, 2, 1, 255], [OP.pv, 2, 2, 128], [OP.br, 1, 2, 0], [OP.ph, 1, 0, 7], [OP.pg, 1, 0, 255]], 0],
  ]) play("array field, " + name, S(...ops), halt);
}
// geta at each sub-index, by name and through a parameter; the neighbours of an array stay
const T2 = head("subs", 4000, 64, 64) + ` (arena t 3 (record (a u64) (m u32 4) (z u64)))
 (fn rd (params (r (record (a u64) (m u32 4) (z u64))) (i u64) (k u64)) (locals) (returns u32)
  (block (return (geta r m i k))))
 (fn main (params) (locals (i u64) (k u64) (mode u8)) (returns u64)
  (block
   (for 3 i (u64 0) (u64 3) (block
    (put t a i (add (u64 1000) i))
    (put t z i (add (u64 2000) i))
    (for 4 k (u64 0) (u64 4) (block (puta t m i k (cast u32 (add (mul i (u64 10)) k)))))))
   (assign mode (get input byte (u64 0)))
   (assign i (cast u64 (get input byte (u64 1))))
   (assign k (cast u64 (get input byte (u64 2))))
   (if (eq mode (u8 1)) (block (put32 output byte (u64 0) (geta t m i k))) (block (put32 output byte (u64 0) (call rd t i k))))
   (putword output byte (u64 4) (get t a i))
   (putword output byte (u64 12) (get t z i))
   (return (u64 20)))))
`;
const B2 = build("subs", T2);
if (B2) for (const mode of [1, 2]) for (const [i, k, halt] of [[0, 0, 0], [0, 3, 0], [0, 4, 4], [2, 3, 0], [2, 4, 4], [3, 0, 4], [3, 4, 4], [1, 2, 0], [1, 255, 4], [255, 0, 4]]) {
  const want = halt ? {halt} : {output: Buffer.concat([Buffer.from(Uint32Array.of(i * 10 + k).buffer), u64(1000 + i), u64(2000 + i)])};
  run(`geta ${mode === 1 ? "by name" : "through a parameter"}, record ${i}, sub-index ${k}`, B2, [mode, i, k], want);
}

// ---- 3. the order of evaluation and of the checks --------------------------------------------------
// z is 0: (udiv (u64 1) z) halts 6 when it is evaluated.
const ORD = body => head("order", 200, 8, 8) + ` (arena ra 2 (record (a u64) (v i64 3)))
 (arena rb 2 (record (a u64) (v i64 3)))
 (arena ba 8 (bytes))
 (fn main (params) (locals (z u64) (x i64)) (returns u64)
  (block
   ${body}
   (return (u64 0)))))
`;
const D0 = "(udiv (u64 1) z)";
let orders = 0;
for (const [name, body, halt] of [
  ["geta: the index is checked before the sub-index is evaluated", `(assign x (geta ra v (u64 2) ${D0}))`, 4],
  ["geta: a sub-index that halts", `(assign x (geta ra v (u64 1) ${D0}))`, 6],
  ["geta: an index that halts", `(assign x (geta ra v ${D0} (u64 9)))`, 6],
  ["puta: the index is checked before the sub-index is evaluated", `(puta ra v (u64 2) ${D0} (i64 1))`, 4],
  ["puta: the sub-index is checked before the value is evaluated", `(puta ra v (u64 1) (u64 3) (cast i64 ${D0}))`, 4],
  ["puta: a value that halts, both indexes in range", `(puta ra v (u64 1) (u64 2) (cast i64 ${D0}))`, 6],
  ["record copy: both indexes are evaluated before either is checked", `(copy ra (u64 2) rb ${D0})`, 6],
  ["record copy: the destination index halts first", `(copy ra ${D0} rb (u64 2))`, 6],
  ["record copy: then the checks", `(copy ra (u64 1) rb (u64 2))`, 4],
  ["byte copy: the three operands are evaluated before any check", `(copy ba (u64 9) ba (u64 9) ${D0})`, 6],
  ["byte copy: then the checks", `(copy ba (u64 9) ba (u64 0) (u64 0))`, 4],
  ["byte copy: a count of 0 at the very end", `(copy ba (u64 8) ba (u64 8) (u64 0))`, 0],
]) {
  const b = build("order: " + name, ORD(body));
  if (b) { run("order: " + name, b, [], {halt}); orders++; }
}

// ---- 4. byte copies ------------------------------------------------------------------------------
if (M) {
  const text = S([OP.ai, 0, 0, 40]);         // ba = the first 40 bytes of the script itself
  const pad = n => Array.from({length: n}, (_, k) => [255, 48 + k % 10, 65 + k % 26, 97 + k % 26]);   // operations the machine skips
  const P = S(text, ...pad(12));             // 52 bytes of input
  for (const [name, ops, halt] of [
    ["the input into an arena", [], 0],
    ["overlap, the destination above the source", [[OP.aa, 2, 0, 30]], 0],
    ["overlap, the destination below the source", [[OP.aa, 0, 2, 30]], 0],
    ["overlap by one byte, both ways", [[OP.aa, 1, 0, 39], [OP.aa, 0, 1, 39]], 0],
    ["onto itself", [[OP.aa, 5, 5, 35]], 0],
    ["a count of 0", [[OP.aa, 3, 9, 0]], 0],
    ["a count of 0 at the end of both", [[OP.aa, 40, 40, 0], [OP.ba, 24, 40, 0]], 0],
    ["a count of 0, the destination one past the end", [[OP.aa, 41, 0, 0]], 4],
    ["a count of 0, the source one past the end", [[OP.aa, 0, 41, 0]], 4],
    ["the whole arena", [[OP.aa, 0, 0, 40]], 0],
    ["to the exact end of the destination", [[OP.ba, 4, 0, 20]], 0],
    ["one past the end of the destination", [[OP.ba, 5, 0, 20]], 4],
    ["from the exact end of the source", [[OP.ba, 0, 16, 24]], 0],
    ["one past the end of the source", [[OP.ba, 0, 17, 24]], 4],
    ["a count above the destination's extent", [[OP.ba, 0, 0, 25]], 4],
    ["a count above the source's extent", [[OP.oa, 0, 0, 41]], 4],
    ["from the data form, all of it", [[OP.ad, 20, 0, 16]], 0],
    ["from the data form, one too many", [[OP.ad, 0, 1, 16]], 4],
    ["into the output and back", [[OP.oa, 100, 0, 40], [OP.oo, 110, 100, 40], [OP.oo, 100, 105, 60], [OP.bo, 0, 120, 24]], 0],
    ["from the input up to the bytes given", [[OP.ai, 0, 28, 28]], 0],
    ["from the input, one byte more than was given", [[OP.ai, 0, 29, 28]], 4],
    ["through parameters: the input", [[OP.pai, 10, 30, 26]], 0],
    ["through parameters: the input, one byte more than was given", [[OP.pai, 10, 31, 26]], 4],
    ["through parameters: the data form into the output", [[OP.pod, 200, 0, 16], [OP.pod, 255, 15, 1]], 0],
    ["through parameters: one arena twice, overlapping both ways", [[OP.ba, 0, 0, 24], [OP.pbb2, 3, 0, 21], [OP.pbb2, 0, 5, 19]], 0],
    ["through parameters: the output as the source", [[OP.oa, 0, 0, 40], [OP.pao, 1, 0, 39]], 0],
    ["through parameters: one past the end of the destination", [[OP.pbb2, 5, 0, 20]], 4],
    ["through parameters: one past the end of the source", [[OP.pod, 0, 1, 16]], 4],
    ["an arena into the output, then the output into the other arena", [[OP.oa, 7, 3, 30], [OP.bo, 2, 7, 22], [OP.ob, 200, 0, 24]], 0],
  ]) {
    const script = S(P.slice(0, 4), ...ops, P.slice(4));    // the copies, then the padding: 56 bytes given
    play("byte copy, " + name, script.slice(0, 56), halt);
  }
  // written out by hand, so that the model and the targets cannot share a mistake
  const lit = "0123456789abcdefghijklmnopqrstuvwxyzABCD";
  const HAND = head("hand", 400, 64, 64) + ` (arena ba 40 (bytes))
 (fn main (params) (locals (m u8)) (returns u64)
  (block
   (copy ba (u64 0) input (u64 1) (u64 40))
   (assign m (get input byte (u64 0)))
   (if (eq m (u8 1)) (block (copy ba (u64 2) ba (u64 0) (u64 5))) (block))
   (if (eq m (u8 2)) (block (copy ba (u64 0) ba (u64 2) (u64 5))) (block))
   (if (eq m (u8 3)) (block (copy ba (u64 30) ba (u64 0) (u64 10))) (block))
   (copy output (u64 0) ba (u64 0) (u64 40))
   (return (u64 40)))))
`;
  const BH = build("hand", HAND);
  if (BH) for (const [m, want] of [[0, lit], [1, "01012347" + lit.slice(8)], [2, "23456567" + lit.slice(8)], [3, lit.slice(0, 30) + lit.slice(0, 10)]])
    run(`byte copy by hand, case ${m}`, BH, [m, ...Buffer.from(lit, "latin1")], {output: Buffer.from(want, "latin1")});
  // a byte copy that halts writes nothing
  for (const [name, op] of [["destination", [OP.ba, 5, 0, 20]], ["source", [OP.ba, 0, 17, 24]], ["destination, parameters", [OP.pbb2, 5, 0, 20]], ["count", [OP.oa, 0, 0, 41]]]) {
    const instance = W.instantiate(M.js);
    const first = jsRun(instance, P), before = instance.memory().slice(M.js.inputCap);
    const halted = jsRun(instance, S(op));
    check(first.halt === 0 && halted.halt === 4 && same(before, instance.memory().slice(M.js.inputCap)), `kept instance, byte copy with the ${name} too far: halt ${halted.halt}, or the memory changed`);
  }
}
// indexes and counts near 2^64: no wrap
const BIG = head("big", 400, 32, 32) + ` (arena ba 16 (bytes))
 (arena bb 16 (bytes))
 (arena ra 2 (record (a u64)))
 (fn main (params) (locals (m u8) (x u64) (y u64) (n u64)) (returns u64)
  (block
   (assign m (get input byte (u64 0)))
   (assign x (getword input byte (u64 1)))
   (assign y (getword input byte (u64 9)))
   (assign n (getword input byte (u64 17)))
   (if (eq m (u8 1)) (block (copy ba x bb y n)) (block (copy ra x ra y)))
   (return (u64 0)))))
`;
const BB = build("big", BIG);
const MAX_ARENA = build("record arena extent max", head("record_extent_max", 1000, 1, 8,
  " (arena t 3600000 (record (m u64)))") +
  " (fn main (params) (locals) (returns u64) (block (putword output byte (u64 0) (cap t)) (return (u64 8)))))");
if (MAX_ARENA) run("record arena extent max", MAX_ARENA, Buffer.alloc(0), {output: u64(3600000)});
const TOP = (1n << 64n) - 1n;
if (BB) for (const [m, x, y, n, halt] of [[1, 0n, 0n, 16n, 0], [1, 16n, 16n, 0n, 0], [1, TOP, 0n, 2n, 4], [1, 0n, TOP, 2n, 4], [1, 0n, 0n, TOP, 4], [1, TOP, TOP, 0n, 4], [1, 1n, 0n, TOP, 4],
  [1, TOP - 14n, 0n, 16n, 4], [1, 0n, 1n << 32n, 1n, 4], [1, 1n << 32n, 0n, 1n, 4], [1, 0n, 0n, 1n << 32n, 4], [1, 0n, 0n, (1n << 32n) + 16n, 4], [1, 8n, 8n, 8n, 0], [1, 9n, 8n, 8n, 4],
  [2, 1n, 1n, 0n, 0], [2, TOP, 0n, 0n, 4], [2, 0n, TOP, 0n, 4], [2, 1n << 32n, 0n, 0n, 4], [2, 0n, (1n << 32n) + 1n, 0n, 4], [2, 2n, 0n, 0n, 4]])
  run(`large operands, ${m === 1 ? "bytes" : "records"}: ${x} ${y} ${n}`, BB, Buffer.concat([Buffer.from([m]), u64(x), u64(y), u64(n)]), {halt});

// ---- 5. fuel -------------------------------------------------------------------------------------
// One copy of n bytes: the statements cost a fixed number, the copy 1 + floor(n / 64).
const FUEL = fuel => head("fuelb", fuel, 16, 16) + ` (arena ba 8192 (bytes))
 (arena bb 8192 (bytes))
 (fn main (params) (locals (n u64)) (returns u64)
  (block
   (assign n (getword input byte (u64 0)))
   (copy bb (u64 0) ba (u64 0) n)
   (return (u64 0)))))
`;
let fuelRuns = 0;
{
  const b = build("fuel, bytes", FUEL(1000));
  if (b) for (const n of [0, 1, 63, 64, 65, 127, 128, 191, 192, 4096, 8191, 8192]) {
    const r = run(`fuel of a copy of ${n} bytes`, b, u64(n), {halt: 0});
    check(Number(r.used) === 3 + Math.floor(n / 64), `fuel of a copy of ${n} bytes: ${r.used}, expected ${3 + Math.floor(n / 64)}`);
    fuelRuns++;
  }
  // at every fuel around the need, both targets: 3 + floor(n / 64) completes, one less halts 8
  for (const [n, fuels] of [[0, [1, 2, 3, 4]], [63, [2, 3, 4]], [64, [2, 3, 4, 5]], [640, [2, 3, 11, 12, 13, 14]], [8192, [2, 3, 4, 67, 130, 131, 132]]]) for (const fuel of fuels) {
    const f = build(`fuel ${fuel}`, FUEL(fuel));
    if (!f) continue;
    const need = 3 + Math.floor(n / 64);
    const r = run(`a copy of ${n} bytes with (fuel ${fuel})`, f, u64(n), {halt: fuel >= need ? 0 : 8});
    // out of fuel: all of it is spent, whether the statement or the copy's own charge found too little
    if (fuel < need) check(Number(r.used) === fuel, `a copy of ${n} bytes with (fuel ${fuel}): ${r.used} spent at the halt`);
    fuelRuns++;
  }
  // a copy that runs out of fuel writes nothing
  const short = W.compile(FUEL(10)), instance = W.instantiate(short);
  new Uint8Array(instance.exports.memory.buffer).fill(7, short.arenaBase, short.arenaBase + 8192);
  const before = instance.memory().slice(short.inputCap), r = jsRun(instance, u64(8192));
  check(r.halt === 8 && same(before, instance.memory().slice(short.inputCap)), `a copy without the fuel for its bytes: halt ${r.halt}, or bytes moved`);
}
// a record copy: 1 + floor(8 * cells / 64), fixed when the module is compiled
const RFUEL = (cells, fuel) => head("rfuel", fuel, 8, 8) + ` (arena ra 2 (record (a u64) (m u64 ${cells - 1})))
 (fn main (params) (locals) (returns u64)
  (block
   (puta ra m (u64 1) (u64 ${cells - 2}) (u64 77))
   (copy ra (u64 0) ra (u64 1))
   (putword output byte (u64 0) (geta ra m (u64 0) (u64 ${cells - 2})))
   (return (u64 8)))))
`;
for (const cells of [2, 7, 8, 9, 15, 16, 17, 64, 1000, 65537]) {
  const need = 4 + Math.floor(cells / 8);
  const b = build(`record of ${cells} cells`, RFUEL(cells, 100000));
  if (b) { const r = run(`fuel of a copy of a record of ${cells} cells`, b, [], {output: u64(77)}); check(Number(r.used) === need, `fuel of a copy of a record of ${cells} cells: ${r.used}, expected ${need}`); fuelRuns++; }
  for (const fuel of [need - 1, need]) {
    const f = build(`record of ${cells} cells, fuel ${fuel}`, RFUEL(cells, fuel));
    if (f) { run(`a copy of a record of ${cells} cells with (fuel ${fuel})`, f, [], {halt: fuel >= need ? 0 : 8}); fuelRuns++; }
  }
}

// ---- 6. what a platform host is handed --------------------------------------------------------------
{
  const text = head("layout", 400, 8, 8).replace("bounded_stream", "platform") + ` (bind show (class sink) (params (n u64)) (reads t))
 (bind take (class source) (params) (returns u64) (writes t))
 (arena pad 3 (bytes))
 (arena t 3 (record (a u8) (m i32 3) (x f64) (q u64 2)))
 (fn main (params) (locals (i u64) (k u64) (n u64)) (returns u64)
  (block
   (for 3 i (u64 0) (u64 3) (block
    (put t a i (cast u8 (add (u64 200) i)))
    (for 3 k (u64 0) (u64 3) (block (puta t m i k (sub (i32 0) (cast i32 (add (mul i (u64 10)) k))))))
    (put t x i (itof (add i (u64 1))))
    (for 2 k (u64 0) (u64 2) (block (puta t q i k (add (mul i (u64 100)) k))))))
   (host show (u64 3))
   (assign n (host take))
   (putword output byte (u64 0) (geta t q (u64 2) (u64 1)))
   (return (u64 8)))))
`;
  let js = null;
  try { js = W.compile(text); } catch (error) { check(false, "layout: the JavaScript target refuses: " + error.message); }
  if (js) {
    const w = compiler("(target wasm)\n" + text);
    check(w.status === 0 && same(w.stdout, js.bytes), `layout: (target wasm) differs from the JavaScript target (exit ${w.status & 255})`);
    check(compiler(text).status === 0, "layout: refused natively");
    const CELLS_T = 7, reads = js.bindings[0].reads, writes = js.bindings[1].writes;
    check(reads.stride === CELLS_T * 8 && reads.bytes === 3 * CELLS_T * 8 && writes.stride === CELLS_T * 8 && writes.offset === reads.offset, `layout: mosaic.bindings says stride ${reads.stride}, ${reads.bytes} bytes`);
    let seen = null, instance = null;
    const imports = {mosaic_platform: {
      show(n, offset, length) { seen = {offset, length, bytes: instance.memory().slice(offset, offset + length)}; },
      take(offset, length) { new DataView(instance.exports.memory.buffer).setBigUint64(offset + (2 * CELLS_T + 6) * 8, 4242n, true); return 8n; },
    }};
    instance = W.instantiate(js, imports);
    const r = jsRun(instance, []);
    const expect = [];
    for (let i = 0n; i < 3n; i++) {
      expect.push(u64(200n + i));
      for (let k = 0n; k < 3n; k++) expect.push(u64(-(i * 10n + k)));
      expect.push(u64(f64bits(Number(i + 1n))));
      for (let k = 0n; k < 2n; k++) expect.push(u64(i * 100n + k));
    }
    check(seen !== null && seen.offset === reads.offset && seen.length === 3 * CELLS_T * 8 && same(seen.bytes, Buffer.concat(expect)), `layout: the host read ${seen && hex(seen.bytes).slice(0, 60)}`);
    // what the host wrote into the last cell of the last record is what geta reads there
    check(r.halt === 0 && same(r.output, u64(4242n)), `layout: after the host's write the module read ${r.error || hex(r.output)}`);
  }
  // the machine's arenas as they lie in memory: base + record * 112 + cell * 8
  if (M) {
    const script = S([OP.fa, 1, 0, 9], [OP.fa, 5, 0, 200], [OP.fb, 3, 0, 31], [OP.pv, 5, 2, 3], [OP.pg, 0, 1, 5]);
    const instance = W.instantiate(M.js), r = jsRun(instance, script), m = model(script);
    const view = new DataView(instance.exports.memory.buffer);
    let ok = r.halt === 0;
    for (const [t, base] of [["ra", M.js.arenaBase], ["rb", M.js.arenaBase + CAP.ra * CELLS * 8]])
      m.rec[t].forEach((cells, i) => cells.forEach((cell, k) => { if (view.getBigUint64(base + i * CELLS * 8 + k * 8, true) !== cell) ok = false; }));
    check(ok, "layout: the cells of the machine's record arenas are not where the layout rule puts them");
  }
}

// ---- 7. refusals ---------------------------------------------------------------------------------
const RA = " (arena ra 4 (record (a u64) (v i64 3) (k u8)))\n (arena rb 4 (record (a u64) (v i64 3) (k u8)))\n (arena ba 8 (bytes))\n (arena bb 8 (bytes))\n (data dd (hex 0102030405060708))\n";
const HR = (body, extra = "", locals = "(x u64) (y i64)") => head("r", 100, 8, 8) + RA + extra + ` (fn main (params) (locals ${locals}) (returns u64)\n  (block\n   ${body}\n   (return (u64 0)))))\n`;
const WITH = (arenas, fns, body) => head("r", 100, 8, 8) + arenas + fns + ` (fn main (params) (locals (x u64) (y i64)) (returns u64)\n  (block\n   ${body}\n   (return (u64 0)))))\n`;
const FN = (params, body) => ` (fn f (params ${params}) (locals (x u64) (y i64)) (returns u64)\n  (block\n   ${body}\n   (return (u64 0))))\n`;
const BIGREC = n => "(record " + Array.from({length: n}, (_, k) => `(f${k} u64 65536)`).join(" ") + ")";
const REFUSALS = [
  // the three words are reserved
  ["copy as a local", HR("(assign x (u64 0))", "", "(x u64) (y i64) (copy u64)"), 13],
  ["geta as a function", head("r", 100, 8, 8) + " (fn geta (params) (locals) (returns u64)\n  (block (return (u64 0))))\n (fn main (params) (locals) (returns u64)\n  (block (return (u64 0)))))\n", 13],
  ["puta as an arena", head("r", 100, 8, 8) + " (arena puta 4 (bytes))\n (fn main (params) (locals) (returns u64)\n  (block (return (u64 0)))))\n", 13],
  ["copy as a define", HR("(assign x (u64 0))", " (define copy (u64 1))\n"), 13],
  ["geta as a field", head("r", 100, 8, 8) + " (arena t 4 (record (geta u64)))\n (fn main (params) (locals) (returns u64)\n  (block (return (u64 0)))))\n", 13],
  ["puta as a parameter", WITH("", FN("(puta u64)", "(assign x (u64 0))"), "(assign x (call f (u64 1)))"), 13],
  // part counts
  ["copy with 4 parts", HR("(copy ra (u64 0) rb)"), 16],
  ["copy with 7 parts", HR("(copy ba (u64 0) bb (u64 0) (u64 1) (u64 1))"), 16],
  ["geta with 4 parts", HR("(assign y (geta ra v (u64 0)))"), 16],
  ["geta with 6 parts", HR("(assign y (geta ra v (u64 0) (u64 0) (u64 0)))"), 16],
  ["puta with 5 parts", HR("(puta ra v (u64 0) (i64 1))"), 16],
  ["puta with 7 parts", HR("(puta ra v (u64 0) (u64 0) (i64 1) (i64 1))"), 16],
  // statements and values
  ["geta as a statement", HR("(geta ra v (u64 0) (u64 0))"), 20],
  ["copy as a value", HR("(assign x (copy ra (u64 0) rb (u64 0)))"), 20],
  ["puta as a value", HR("(assign x (puta ra v (u64 0) (u64 0) (i64 1)))"), 20],
  // the kinds of region
  ["a record copy between byte arenas", HR("(copy ba (u64 0) bb (u64 0))"), 15],
  ["a byte copy between record arenas", HR("(copy ra (u64 0) rb (u64 0) (u64 1))"), 15],
  ["a record copy from a byte arena", HR("(copy ra (u64 0) ba (u64 0))"), 15],
  ["a record copy into a byte arena", HR("(copy ba (u64 0) ra (u64 0))"), 15],
  ["a byte copy from a record arena", HR("(copy ba (u64 0) ra (u64 0) (u64 1))"), 15],
  ["a byte copy into a record arena", HR("(copy ra (u64 0) ba (u64 0) (u64 1))"), 15],
  ["a record copy between the streams", HR("(copy output (u64 0) input (u64 0))"), 15],
  ["a byte copy into the input", HR("(copy input (u64 0) ba (u64 0) (u64 1))"), 15],
  ["a byte copy into a data form", HR("(copy dd (u64 0) ba (u64 0) (u64 1))"), 15],
  ["a byte copy into a (bytes read) parameter", WITH(RA, FN("(p (bytes read))", "(copy p (u64 0) ba (u64 0) (u64 1))"), "(assign x (call f ba))"), 15],
  ["a record copy with a byte parameter", WITH(RA, FN("(p (bytes))", "(copy ra (u64 0) p (u64 0))"), "(assign x (call f ba))"), 15],
  ["a byte copy with a record parameter", WITH(RA, FN("(p (record (a u64) (v i64 3) (k u8)))", "(copy ba (u64 0) p (u64 0) (u64 1))"), "(assign x (call f ra))"), 15],
  ["a region that is a form", HR("(copy (cap ra) (u64 0) rb (u64 0))"), 15],
  ["a source that is a form", HR("(copy ba (u64 0) (get ba byte (u64 0)) (u64 0) (u64 1))"), 15],
  ["an unknown destination", HR("(copy nowhere (u64 0) rb (u64 0))"), 14],
  ["an unknown source", HR("(copy ba (u64 0) nowhere (u64 0) (u64 1))"), 14],
  ["a local as the region", HR("(copy x (u64 0) rb (u64 0))"), 14],
  // the shapes of the two records
  ...[["a field's name", "(a u64) (w i64 3) (k u8)"], ["a field's type", "(a u64) (v u64 3) (k u8)"], ["an array's count", "(a u64) (v i64 4) (k u8)"], ["an array of one against a plain field", "(a u64) (v i64 3) (k u8 1)"],
      ["a plain field against an array", "(a u64) (v i64) (k u8)"], ["the order", "(v i64 3) (a u64) (k u8)"], ["a field more", "(a u64) (v i64 3) (k u8) (z u64)"], ["a field less", "(a u64) (v i64 3)"]].flatMap(([what, fields]) => [
    [`a record copy between arenas that differ by ${what}`, HR("(copy ra (u64 0) rc (u64 0))", ` (arena rc 4 (record ${fields}))\n`), 15],
    [`a record copy from a parameter that differs by ${what}`, WITH(RA + ` (arena rc 4 (record ${fields}))\n`, FN(`(p (record ${fields}))`, "(copy ra (u64 0) p (u64 0))"), "(assign x (call f rc))"), 15],
    [`a record copy between parameters that differ by ${what}`, WITH(RA + ` (arena rc 4 (record ${fields}))\n`, FN(`(p (record ${fields})) (q (record (a u64) (v i64 3) (k u8)))`, "(copy q (u64 0) p (u64 0))"), "(assign x (call f rc ra))"), 15],
    [`an arena passed to a parameter that differs by ${what}`, WITH(RA, FN(`(p (record ${fields}))`, "(assign x (cap p))"), "(assign x (call f ra))"), 15],
  ]),
  // operand types
  ["a record copy with an index that is not a u64", HR("(copy ra (u8 0) rb (u64 0))"), 15],
  ["a record copy with a source index that is not a u64", HR("(copy ra (u64 0) rb (i64 0))"), 15],
  ["a byte copy with a count that is not a u64", HR("(copy ba (u64 0) bb (u64 0) (u32 1))"), 15],
  ["a byte copy with an index that is not a u64", HR("(copy ba (u64 0) bb (u8 0) (u64 1))"), 15],
  // array fields and the forms that take them
  ["geta of a plain field", HR("(assign x (geta ra a (u64 0) (u64 0)))"), 15],
  ["puta of a plain field", HR("(puta ra a (u64 0) (u64 0) (u64 1))"), 15],
  ["get of an array field", HR("(assign y (get ra v (u64 0)))"), 15],
  ["put of an array field", HR("(put ra v (u64 0) (i64 1))"), 15],
  ["getword of a u8 array field", HR("(assign x (getword t h (u64 0)))", " (arena t 16 (record (h u8 2)))\n"), 15],
  ["putword of a u8 array field", HR("(putword t h (u64 0) (u64 1))", " (arena t 16 (record (h u8 2)))\n"), 15],
  ["get32 of a u8 array field", HR("(assign x (cast u64 (get32 t h (u64 0))))", " (arena t 16 (record (h u8 2)))\n"), 15],
  ["put32 of a u8 array field", HR("(put32 t h (u64 0) (u32 1))", " (arena t 16 (record (h u8 2)))\n"), 15],
  ["geta of a byte arena", HR("(assign x (cast u64 (geta ba byte (u64 0) (u64 0))))"), 15],
  ["puta of the output", HR("(puta output byte (u64 0) (u64 0) (u8 1))"), 15],
  ["geta of a field the record has not", HR("(assign y (geta ra nothing (u64 0) (u64 0)))"), 14],
  ["puta of a field the record has not", HR("(puta ra nothing (u64 0) (u64 0) (i64 1))"), 14],
  ["geta of an unknown region", HR("(assign y (geta nowhere v (u64 0) (u64 0)))"), 14],
  ["geta with a sub-index that is not a u64", HR("(assign y (geta ra v (u64 0) (u8 0)))"), 15],
  ["geta with an index that is not a u64", HR("(assign y (geta ra v (i64 0) (u64 0)))"), 15],
  ["puta with a sub-index that is not a u64", HR("(puta ra v (u64 0) (i32 0) (i64 1))"), 15],
  ["puta with a value of another type", HR("(puta ra v (u64 0) (u64 0) (u64 1))"), 15],
  ["geta used at another type", HR("(assign x (geta ra v (u64 0) (u64 0)))"), 15],
  ["through a parameter: get of an array field", WITH(RA, FN("(p (record (a u64) (v i64 3) (k u8)))", "(assign y (get p v (u64 0)))"), "(assign x (call f ra))"), 15],
  ["through a parameter: put of an array field", WITH(RA, FN("(p (record (a u64) (v i64 3) (k u8)))", "(put p v (u64 0) (i64 1))"), "(assign x (call f ra))"), 15],
  ["through a parameter: geta of a plain field", WITH(RA, FN("(p (record (a u64) (v i64 3) (k u8)))", "(assign x (geta p a (u64 0) (u64 0)))"), "(assign x (call f ra))"), 15],
  ["through a parameter: puta of a plain field", WITH(RA, FN("(p (record (a u64) (v i64 3) (k u8)))", "(puta p k (u64 0) (u64 0) (u8 1))"), "(assign x (call f ra))"), 15],
  ["through a parameter: geta of a byte parameter", WITH(RA, FN("(p (bytes))", "(assign x (cast u64 (geta p byte (u64 0) (u64 0))))"), "(assign x (call f ba))"), 15],
  ["through a parameter: puta into (bytes read)", WITH(RA, FN("(p (bytes read))", "(puta p byte (u64 0) (u64 0) (u8 1))"), "(assign x (call f ba))"), 15],
  ["through a parameter: putword of a u8 array field", WITH(" (arena t 16 (record (h u8 2)))\n", FN("(p (record (h u8 2)))", "(putword p h (u64 0) (u64 1))"), "(assign x (call f t))"), 15],
  ["through a parameter: geta of a field the shape has not", WITH(RA, FN("(p (record (a u64) (v i64 3) (k u8)))", "(assign y (geta p nothing (u64 0) (u64 0)))"), "(assign x (call f ra))"), 14],
  // the count of an array field
  ["a count of 0", HR("(assign x (u64 0))", " (arena t 4 (record (m u64 0)))\n"), 17],
  ["a count of 65537", HR("(assign x (u64 0))", " (arena t 4 (record (m u64 65537)))\n"), 17],
  ["a count with a leading zero", HR("(assign x (u64 0))", " (arena t 4 (record (m u64 03)))\n"), 17],
  ["a count that is a name", HR("(assign x (u64 0))", " (define three (u64 3))\n (arena t 4 (record (m u64 three)))\n"), 17],
  ["a count that is a form", HR("(assign x (u64 0))", " (arena t 4 (record (m u64 (u64 3))))\n"), 17],
  ["a field of four parts", HR("(assign x (u64 0))", " (arena t 4 (record (m u64 3 3)))\n"), 16],
  ["in a shape: a count of 0", WITH(RA, FN("(p (record (m u64 0)))", "(assign x (u64 0))"), "(assign x (u64 0))"), 17],
  ["in a shape: a count of 65537", WITH(RA, FN("(p (record (m u64 65537)))", "(assign x (u64 0))"), "(assign x (u64 0))"), 17],
  ["in a shape: a field of four parts", WITH(RA, FN("(p (record (m u64 3 3)))", "(assign x (u64 0))"), "(assign x (u64 0))"), 16],
  // cells
  ["a record arena beyond the extent limit", HR("(assign x (u64 0))", " (arena t 3600001 (record (m u64)))\n"), 17],
  ["an arena of more than 4,000,000 cells by its arrays", HR("(assign x (u64 0))", " (arena t 62 (record (m u64 65536)))\n"), 18],
  ["a shape of more than 4,000,000 cells", WITH(RA, FN(`(p ${BIGREC(62)})`, "(assign x (u64 0))"), "(assign x (u64 0))"), 18],
];
let refused = 0;
for (const [name, text, category] of REFUSALS) {
  let js = null, plain = null;
  try { W.compile(text); js = "accepted"; } catch (error) { js = null; }
  try { PLAIN.compile(text); plain = "accepted"; } catch (error) { plain = null; }
  check(js === null, `refusal, ${name}: the JavaScript target accepts it`);
  // the plain target has no front end: it does not refuse a reserved word used as a name or
  // the cells of all arenas together, as before; everything else here it refuses too
  if (category !== 13 && !/cells by its arrays/.test(name)) check(plain === null, `refusal, ${name}: the plain JavaScript target accepts it`);
  const n = compiler(text), w = compiler("(target wasm)\n" + text);
  check(n.status !== 0 && n.stdout.length === 0 && (n.status & 255) === category, `refusal, ${name}: natively category ${n.status & 255}, expected ${category}`);
  check(w.status !== 0 && w.stdout.length === 0 && (w.status & 255) === category, `refusal, ${name}: with (target wasm) category ${w.status & 255}, expected ${category}`);
  refused++;
}
// accepted at the limits: a count of 1 and of 65536, 50 arrays of 65536 in one record (3,276,800 cells)
for (const [name, text] of [
  ["a count of 1", HR("(puta t m (u64 3) (u64 0) (u64 5)) (putword output byte (u64 0) (geta t m (u64 3) (u64 0)))", " (arena t 4 (record (m u64 1)))\n")],
  ["a count of 65536", HR("(puta t m (u64 1) (u64 65535) (u64 5)) (putword output byte (u64 0) (geta t m (u64 1) (u64 65535)))", " (arena t 2 (record (m u64 65536)))\n")],
  ["a record of 3,276,800 cells", HR("(puta t m (u64 0) (u64 65535) (u64 5)) (putword output byte (u64 0) (geta t m (u64 0) (u64 65535)))", " (arena t 1 (record " + Array.from({length: 49}, (_, k) => `(f${k} u64 65536)`).join(" ") + " (m u64 65536)))\n").replace(RA, "")],
]) {
  const b = build("limit: " + name, text);
  if (b && !/3,276,800/.test(name)) run("limit: " + name, b, [], {halt: 0});
}

// ---- 8. source maps ------------------------------------------------------------------------------
let maps = 0;
for (const [name, text] of [["machine", machine]]) {
  const statements = (text.match(/\((assign|put|putword|put32|puta|copy|if|while|for|require|return|host) /g) || []).length, functions = (text.match(/\(fn /g) || []).length;
  for (const target of ["wasm", "linux", "win64"]) {
    const a = await mapOf(text, target, "node", ROOT);
    if (!check(a.refused === undefined, `map ${name} ${target}: refused`)) continue;
    maps++;
    check(a.entries.length === statements + functions, `map ${name} ${target}: ${a.entries.length} entries for ${functions} functions and ${statements} statements`);
    const wrong = faults(text, a.entries, a.output.length);
    check(wrong.length === 0, `map ${name} ${target}: ${wrong[0]}`);
    if (target === "win64") {
      const exe = await mapOf(text, "win64", path.resolve(EXE), ROOT);
      check(JSON.stringify(exe.entries) === JSON.stringify(a.entries), `map ${name}: the map from the compiler program differs from the in-Node compiler's`);
    }
  }
}

// ---- 9. scripts at random, against the model ------------------------------------------------------
let seed = 20260109;
const rnd = n => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return Math.floor(seed / 65536) % n; };
const pick = list => list[rnd(list.length)];
const RECOPS = [[OP.rr, "ra", "ra"], [OP.br, "rb", "ra"], [OP.rb, "ra", "rb"], [OP.prr, "ra", "ra"], [OP.pbb, "rb", "rb"], [OP.pbr, "rb", "ra"], [OP.prb, "ra", "rb"]];
const BYTEOPS = [[OP.aa, "ba", "ba"], [OP.ba, "bb", "ba"], [OP.ai, "ba", "input"], [OP.ad, "ba", "dd"], [OP.oa, "output", "ba"], [OP.oo, "output", "output"], [OP.bo, "bb", "output"], [OP.ob, "output", "bb"],
  [OP.pai, "ba", "input"], [OP.pod, "output", "dd"], [OP.pbb2, "bb", "bb"], [OP.pao, "ba", "output"]];
const randomHalts = {};
let randomScripts = 0;
if (M) for (let id = 0; id < 400; id++) {
  const length = 4 * (4 + rnd(28));
  const ext = {...CAP, input: length, output: 255};
  const script = [];
  const wild = rnd(100) < 30;                      // three scripts in ten may step outside
  const index = extent => wild && rnd(12) === 0 ? rnd(256) : rnd(extent);
  while (script.length < length) {
    const c = rnd(10);
    if (c < 2) script.push(pick([OP.fa, OP.fb]), index(4), 0, rnd(256));
    else if (c < 5) { const [op, d, s] = pick(RECOPS); script.push(op, index(CAP[d]), index(CAP[s]), 0); }
    else if (c < 6) { const [op, t, n] = pick([[OP.pv, "ra", 3], [OP.ph, "rb", 2], [OP.pg, "rb", 2]]); script.push(op, index(CAP[t]), index(n), rnd(256)); }
    else {
      const [op, d, s] = pick(BYTEOPS);
      const n = wild && rnd(12) === 0 ? rnd(256) : rnd(Math.min(ext[d], ext[s], 255) + 1);
      const at = extent => wild && rnd(12) === 0 ? rnd(256) : rnd(Math.min(extent - n, 255) + 1);
      script.push(op, at(ext[d]), at(ext[s]), n);
    }
  }
  const r = play(`random script ${id}`, script);
  randomHalts[r.halt] = (randomHalts[r.halt] || 0) + 1;
  randomScripts++;
}

fs.rmSync(work, {recursive: true, force: true});
for (const line of bad.slice(0, 40)) console.log("FAIL " + line);
const summary = `${built} programs three ways, ${scripts} scripts against the model (${randomScripts} at random, by halt: ${JSON.stringify(randomHalts)}), ${orders} orders, ${fuelRuns} fuel runs, ${refused} refusals, ${maps} maps, runs: ${tally.results} results, halts ${JSON.stringify(tally.halts)}`;
console.log(bad.length ? `RESULT FAIL ${bad.length} of ${checks} checks: ${summary}` : `RESULT PASS ${checks} checks: ${summary}`);
process.exit(bad.length ? 1 : 0);
