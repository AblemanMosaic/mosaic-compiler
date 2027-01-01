// The host calls of an armv7-linux (effects platform) program: where the arguments are (AAPCS-VFP),
// what the results do, and that FPSCR is kept. There is no C host here: the callbacks are a few
// instructions, added to the compiled program with a table of them.
//   node hostcall.mjs ARMV7_COMPILER OUT      (Linux, needs qemu-arm)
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
const run = (name, image, input) => { const f = path.join(out, name); fs.writeFileSync(f, image, {mode: 0o755}); return spawnSync("qemu-arm", ["-cpu", "cortex-a15", f], {input, maxBuffer: 1 << 20}); };
const u64 = v => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(v)); return b; };
check("alone it halts 11", run("alone", built.stdout, u64(3)).status === 11);
// the words of the program: the call of the entry function (the bl after the fuel goes to r9) and the cell of the table
const image = built.stdout, at = i => image.readUInt32LE(i);
let call = 0, cell = -1;
for (let i = 4096; i < image.length - 8; i += 4) {
  if ((at(i) & 0xFFF0F000) >>> 0 === 0xE3009000) { let j = i + 4; if ((at(j) & 0xFFF0F000) >>> 0 === 0xE3409000) j += 4; if (at(j) >>> 24 === 0xEB) call = j; }
  if (cell < 0 && (at(i) & 0xFFFFF000) >>> 0 === 0xE59A6000 && at(i + 4) === 0xE3560000) cell = at(i) & 4095;
}
check("the entry call and the table cell are found", call > 0 && cell > 0, `${call} ${cell}`);
const base = image.length + 3 & ~3, words = [], word = w => words.push(w >>> 0), here = () => base + 4 * words.length;
const jump = (op, from, to) => (op << 24 | (to - from - 8 >> 2) & 0xFFFFFF) >>> 0;
const load = (r, v) => { word(0xE3000000 | (v >>> 12 & 15) << 16 | r << 12 | v & 4095); word(0xE3400000 | (v >>> 28 & 15) << 16 | r << 12 | v >>> 16 & 4095); };
const spoil = () => { for (const r of [2, 3, 12]) load(r, 0xDEADBEEF); load(2, 0x00C00000); word(0xEEE12A10); };   // FPSCR: round toward zero
// show: the third u64 and everything after it is on the stack: c, x9, plain, 6, fixed, 14, dump, 200
const show = here(); word(0xE59DC000 | 48); word(0xE8AC000F); word(0xECAC0B10);
for (let k = 0; k < 16; k++) { word(0xE59D0000 | 4 * k); word(0xE48C0004); }
load(0, 144); word(0xE3A01000); spoil(); word(0xE12FFF1E);
const twice = here(); word(0xEE300B00); word(0xE3A00000); word(0xE3E01000); spoil(); word(0xE12FFF1E);
const counted = here(); spoil(); word(0xE12FFF1E);
const note = here(); word(0xE3550000); word(0xE3A00000); word(0xE3A01000); spoil(); word(0xE12FFF1E);
const table = here(); for (const f of [show, twice, counted, note]) word(0x10000 + f);
const start = here(); load(0, 0x10000 + table); load(12, cell); word(0xE78A000C);
const entry = call + 8 + ((at(call) & 0xFFFFFF) << 8 >> 6); word(jump(0xEA, here(), entry));
const hosted = Buffer.alloc(base + 4 * words.length); image.copy(hosted); words.forEach((w, i) => hosted.writeUInt32LE(w, base + 4 * i));
hosted.writeUInt32LE(jump(0xEB, call, start), call); hosted.writeUInt32LE(hosted.length, 68); hosted.writeUInt32LE(hosted.length, 72);
const r = run("hosted", hosted, u64(9)), o = r.stdout;
check("the run ends", r.status === 0 && o.length === 240, `${r.status} ${r.signal} ${o.length}`);
if (o.length === 240) {
  const q = i => o.readBigUInt64LE(i), d = i => o.readDoubleLE(i);
  check("the first two integers in r0:r1 and r2:r3", q(0) === 0x0102030405060708n && q(8) === 0x1112131415161718n, o.toString("hex", 0, 16));
  check("eight f64 values in d0 to d7", [1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5, 8.5].every((v, k) => d(16 + 8 * k) === v), o.toString("hex", 16, 80));
  check("the third integer, then the ninth f64, on the stack", q(80) === 0x2122232425262728n && d(88) === 9.5, o.toString("hex", 80, 96));
  check("the lengths of the regions", q(104) === 6n && q(120) === 14n && q(136) === 200n, o.toString("hex", 96, 144));
  const text = 0x10000 + image.indexOf("constant bytes");
  check("the address of the data form", q(112) === BigInt(text), q(112));
  check("plain is before dump, 8 bytes apart", q(128) - q(96) === 8n, `${q(96)} ${q(128)}`);
  check("the count", q(200) === 144n, q(200));
  // 0.5 + 1.5 * 2^-54 is 0.5 + 2^-53 to nearest and 0.5 toward zero, which the callbacks leave set
  check("the rounding is kept", d(208) === 0.5 - 2 ** -53, d(208));
  const lost = Buffer.from(hosted); let restores = 0;
  for (let i = 4096; i < image.length - 4; i += 4) if (at(i) === 0xEEE17A10) { lost.writeUInt32LE(0xE1A00000, i); restores++; }
  const l = run("lost", lost, u64(9)).stdout;
  check("without the restore it would not be", restores === 6 && l.length === 240 && l.readDoubleLE(208) === 0.5, `${restores} ${l.length && l.readDoubleLE(208)}`);
  check("a NaN result is the default NaN", q(216) === 0xFFF8000000000000n, q(216).toString(16));
  check("an infinity is kept", q(224) === 0x7FF0000000000000n, q(224).toString(16));
  check("a count of the whole region", q(232) === 9n, q(232));
}
for (const n of [10n, 1n << 32n, (1n << 64n) - 1n]) check(`a count of ${n} for 9 bytes halts 11`, run("hosted", hosted, u64(n)).status === 11);
console.log(`host calls: ${bad ? bad + " WRONG" : "as documented"}`);
process.exit(bad ? 1 : 0);
