// The host calls of a riscv64-linux (effects platform) program: where the arguments are (the LP64D calling
// convention), what the results do, and that the rounding mode a host leaves set does not matter.
// There is no C host here: the callbacks are a few instructions, added to the compiled program with a
// table of them.
//   node hostcall.mjs RISCV64_COMPILER OUT      (Linux, needs qemu-riscv64)
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
const [compiler, out] = process.argv.slice(2); fs.mkdirSync(out, {recursive: true});
let bad = 0; const check = (name, ok, got = "") => { if (!ok) { bad++; console.log(`hostcall: ${name}: WRONG ${got}`); } };
const source = `(module hostcall (profile sh2) (entry main) (fuel 1000) (effects platform) (input 8) (output 400)
 (data fixed (bytes "constant bytes"))
 (arena plain 6 (bytes)) (arena dump 200 (bytes)) (arena small 9 (bytes))
 (bind show (class source) (params (x1 f64) (a u64) (x2 f64) (b u64) (x3 f64) (x4 f64) (x5 f64) (x6 f64) (x7 f64) (x8 f64) (c u64) (x9 f64))
  (returns u64) (reads plain fixed) (writes dump))
 (bind twice (class source) (params (x f64)) (returns f64))
 (bind counted (class source) (params (n u64)) (returns u64) (writes small))
 (bind note (class sink) (params (n u64)))
 (fn main (params) (locals (n u64) (i u64) (v f64)) (returns u64)
  (block
   (host note (u64 5))
   (assign n (host show (f64 1.5) (u64 72623859790382856) (f64 2.5) (u64 1230066625199609624) (f64 3.5) (f64 4.5) (f64 5.5) (f64 6.5) (f64 7.5) (f64 8.5) (u64 2387509390608836392) (f64 9.5)))
   (while 200 (lt i (u64 200)) (block (put output byte i (get dump byte i)) (assign i (add i (u64 1)))))
   (putword output byte (u64 200) n)
   ; a value is waiting on the stack during the call; the sum rounds to nearest, whatever the host set
   (assign v (sub (f64 1) (add (host twice (f64 0.25)) (f64bits 4366239838735695872))))
   (putword output byte (u64 208) (cast u64 v))
   (putword output byte (u64 216) (cast u64 (host twice (f64bits 9221120237041095476))))
   (putword output byte (u64 224) (cast u64 (host twice (f64bits 9218868437227405312))))
   (putword output byte (u64 232) (host counted (getword input byte (u64 0))))
   (return (u64 240)))))
`;
const built = spawnSync(compiler, {input: source, maxBuffer: 1 << 24});
check("compiled", built.status === 0, built.status);
const run = (name, image, input) => { const f = path.join(out, name); fs.writeFileSync(f, image, {mode: 0o755}); return spawnSync("qemu-riscv64", [f], {input, maxBuffer: 1 << 20}); };
const u64 = v => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(v)); return b; };
check("alone it halts 11", run("alone", built.stdout, u64(3)).status === 11);
// the words of the program: the call of the entry function (after the fuel goes to s3) and the cell of the table,
// loaded into s6 from t0 = lui, addiw, + s4
const image = built.stdout, at = i => image.readUInt32LE(i), BASE = 0x400000;
let call = 0, cell = -1;
for (let i = 4096; i < image.length - 8; i += 4) {
  if (at(i) === 0x3E800993 && (at(i + 4) & 0xFFF) === 0x0EF && at(i + 8) === 0x13) call = i + 4;
  if (cell < 0 && at(i) === 0x014282B3 && at(i + 4) === 0x0002BB03 && (at(i - 8) & 0xFFF) === 0x2B7 && (at(i - 4) & 0xFFFFF) === 0x2829B) cell = (at(i - 8) & 0xFFFFF000) + (at(i - 4) >> 20);
}
check("the entry call and the table cell are found", call > 0 && cell > 0, `${call} ${cell}`);
const base = image.length + 7 & ~7, words = [], word = w => words.push(w >>> 0), here = () => base + 4 * words.length;
const jal = (rd, from, to) => { const d = to - from; return (0x6F | rd << 7 | (d >> 12 & 255) << 12 | (d >> 11 & 1) << 20 | (d >> 1 & 1023) << 21 | (d >> 20 & 1) << 31) >>> 0; };
const load = (r, v) => { word((v + 0x800 & 0xFFFFF000) | 0x37 | r << 7); word((v & 4095) << 20 | r << 15 | r << 7 | 0x1B); };
// every register a callee may change, and fcsr: round toward zero
const spoil = () => { for (const r of [5, 6, 7, 11, 12, 13, 14, 15, 16, 17, 28, 29, 30, 31]) load(r, 0x5EADBEEF); for (let f = 0; f < 32; f++) if ((f < 8 || f > 10) && (f < 18 || f > 27)) word(0xF2028053 | f << 7); word(0x0020D073); };
const RET = 0x8067, sd = (r, k) => word(0x23 | 3 << 12 | (k & 31) << 7 | 5 << 15 | r << 20 | (k >> 5) << 25), fsd = (f, k) => word(0x27 | 3 << 12 | (k & 31) << 7 | 5 << 15 | f << 20 | (k >> 5) << 25);
const ld = (r, k) => word(0x03 | 3 << 12 | r << 7 | 2 << 15 | k << 20);
// show: nine integers and the ninth f64, which goes to a3, so the last region is on the stack. Stored in the same
// order as in the ARMv7 test: a, b, fa0 to fa7, c, x9, plain, 6, fixed, 14, dump, 200
const show = here(); ld(5, 0); sd(10, 0); sd(11, 8); for (let k = 0; k < 8; k++) fsd(10 + k, 16 + 8 * k);
for (let k = 0; k < 6; k++) sd(12 + k, 80 + 8 * k); ld(6, 0); sd(6, 128); ld(6, 8); sd(6, 136);
load(10, 144); spoil(); word(RET);
const twice = here(); word(0x02A50553); load(10, 0x5EADBEEF); spoil(); word(RET);      // fadd.d fa0, fa0, fa0
const counted = here(); spoil(); word(RET);
const note = here(); load(10, 0); spoil(); word(RET);
if (words.length % 2) word(0x13);
const table = here(); for (const f of [show, twice, counted, note]) { word(BASE + f); word(0); }
const start = here(); load(6, cell); word(0x01430333); load(5, BASE + table); word(0x00533023);      // add t1, t1, s4; sd t0, 0(t1)
{ const w = at(call), d = (w >> 31 << 20) | (w >>> 12 & 255) << 12 | (w >>> 20 & 1) << 11 | (w >>> 21 & 1023) << 1; word(jal(0, here(), call + d)); }
const hosted = Buffer.alloc(base + 4 * words.length); image.copy(hosted); words.forEach((w, i) => hosted.writeUInt32LE(w, base + 4 * i));
hosted.writeUInt32LE(jal(1, call, start), call); hosted.writeUInt32LE(hosted.length, 96); hosted.writeUInt32LE(hosted.length, 104);
const r = run("hosted", hosted, u64(9)), o = r.stdout;
check("the run ends", r.status === 0 && o.length === 240, `${r.status} ${r.signal} ${o.length}`);
if (o.length === 240) {
  const q = i => o.readBigUInt64LE(i), d = i => o.readDoubleLE(i);
  check("the first two integers in a0 and a1", q(0) === 0x0102030405060708n && q(8) === 0x1112131415161718n, o.toString("hex", 0, 16));
  check("eight f64 values in fa0 to fa7", [1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5, 8.5].every((v, k) => d(16 + 8 * k) === v), o.toString("hex", 16, 80));
  check("the third integer in a2, the ninth f64 in a3", q(80) === 0x2122232425262728n && d(88) === 9.5, o.toString("hex", 80, 96));
  check("the lengths of the regions", q(104) === 6n && q(120) === 14n && q(136) === 200n, o.toString("hex", 96, 144));
  const text = BASE + image.indexOf("constant bytes");
  check("the address of the data form", q(112) === BigInt(text), q(112));
  check("plain is before dump, 8 bytes apart", q(128) - q(96) === 8n, `${q(96)} ${q(128)}`);
  check("the count", q(200) === 144n, q(200));
  // 0.5 + 1.5 * 2^-54 is 0.5 + 2^-53 to nearest and 0.5 toward zero, which the callbacks leave set
  check("the rounding is kept", d(208) === 0.5 - 2 ** -53, d(208));
  check("a NaN result is the default NaN", q(216) === 0xFFF8000000000000n, q(216).toString(16));
  check("an infinity is kept", q(224) === 0x7FF0000000000000n, q(224).toString(16));
  check("a count of the whole region", q(232) === 9n, q(232));
}
for (const n of [10n, 1n << 32n, (1n << 64n) - 1n]) check(`a count of ${n} for 9 bytes halts 11`, run("hosted", hosted, u64(n)).status === 11);
console.log(`host calls: ${bad ? bad + " WRONG" : "as documented"}`);
process.exit(bad ? 1 : 0);
