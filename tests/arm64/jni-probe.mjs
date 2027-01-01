//   node jni-probe.mjs LIBRARY OUT normal|short|tiny|null|state|host
// A program from a library of the arm64-android target that calls its JNI entry: the call of
// mosaic_compile in the process entry goes to a few added instructions, which make the two methods
// of the JNI table that direct buffers need and call the JNI entry with them. The bytes of the
// library are otherwise unchanged. short: a size above the source's capacity; tiny: a result buffer
// of 0 bytes; null: a result buffer that is not direct; state: the registers and the rounding that a
// caller keeps are set before the call and compared after it. host: mosaic_run instead, with a host table
// of one function that doubles its argument.
import fs from "node:fs";
const [library, out, mode] = process.argv.slice(2), target = fs.readFileSync(library);
const at = target.length + 15 & ~15, words = [], here = () => at + 4 * words.length, op = v => words.push(v >>> 0);
const symbol = name => { const n = target.indexOf(name + "\0", 512) - 512; for (let p = 792; p < 864; p += 24) if (target.readUInt32LE(p) === n) return Number(target.readBigUInt64LE(p + 8)); throw Error(name); };
const compile = symbol("mosaic_compile"), jni = symbol("Java_com_mosaic_genesis_CompilerBridge_compile"), start = Number(target.readBigUInt64LE(24));
const bl = (from, to) => (0x94000000 | (to - from >> 2) & 0x3FFFFFF) >>> 0;
const calls = []; for (let p = start; p < target.length - 3; p += 4) if (target.readUInt32LE(p) === bl(p, compile)) calls.push(p);
if (calls.length !== 1) throw Error("calls of mosaic_compile in the process entry: " + calls.length);
// GetDirectBufferAddress and GetDirectBufferCapacity of a pair (address, capacity)
op(0xF9400020); op(0xD65F03C0); op(0xF9400420); op(0xD65F03C0);
const twice = here(); op(0x8B000000); op(0xD65F03C0);
const stub = here(), store = (r, off) => op(0xF90003E0 | off / 8 << 10 | r), addr = (r, off) => op(0x910003E0 | off << 10 | r);
const adr = (r, to) => op(0x10000000 | (to - here() >> 2 & 0x7FFFF) << 5 | r), movz = (r, v) => op(0xD2800000 | v << 5 | r);
if (mode === "host") {
  op(0xA9BF7BFD); adr(9, twice); op(0xF81F0FE9); op(0x910003E4); op(bl(here(), symbol("mosaic_run")));   // the table on the stack, x4
  op(0x910043FF); op(0xA8C17BFD); op(0xD65F03C0);
}
op(0xA9BF7BFD); op(0xD12003FF);                       // stp x29, x30; sub sp, sp, 2048
store(0, 8); store(1, 16); store(2, 24); store(3, 32);
addr(9, 64); store(9, 0); adr(9, at); store(9, 64 + 230 * 8); adr(9, at + 8); store(9, 64 + 231 * 8);
if (mode === "tiny") store(31, 32);
if (mode === "null") { store(31, 24); op(0x92800009); store(9, 32); }
if (mode === "state") { for (let r = 19; r < 29; r++) { store(r, 1920 + 8 * (r - 19)); movz(r, 1000 + r); } for (let r = 8; r < 16; r++) { movz(9, 2000 + r); op(0x9E670120 | r); } op(0xD2A01809); op(0xD51B4409); }
addr(0, 0); movz(1, 0); addr(2, 8); op(0xF9400BE3); addr(4, 24);   // x3 the size
if (mode === "short") op(0x91000463);
op(bl(here(), jni));
if (mode === "state") {                               // x9 stays 0 when everything is as before
  movz(9, 0); const same = r => { op(0xCA0B0000 | r << 5 | 10); op(0xAA0A0129); };
  for (let r = 19; r < 29; r++) { movz(11, 1000 + r); same(r); }
  for (let r = 8; r < 16; r++) { movz(11, 2000 + r); op(0x9E66000C | r << 5); same(12); }
  op(0xD53B440C); op(0xD2A0180B); same(12); op(0x92800AE8); op(0xF100013F); op(0x9A880000);   // else -88
  for (let r = 19; r < 29; r++) op(0xF94003E0 | (1920 + 8 * (r - 19)) / 8 << 10 | r);
}
op(0x912003FF); op(0xA8C17BFD); op(0xD65F03C0);
const file = Buffer.alloc(here()); target.copy(file); words.forEach((w, i) => file.writeUInt32LE(w, at + 4 * i));
file.writeUInt32LE(bl(calls[0], stub), calls[0]);
for (const p of [152, 160]) file.writeBigUInt64LE(BigInt(file.length - 16384), p);
fs.writeFileSync(out, file, {mode: 0o755});
