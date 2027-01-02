//   node objlink.mjs OBJECT OUT [host] [stack=N] [N=VALUE ...]
// A static ARM64 Linux program from an object of the arm64-object target, for qemu-aarch64: standard
// input to the routine, its output to standard output, and the exit codes of the arm64-linux target.
// A small linker: the checks of the file, then its .text at an address that is no multiple of 4096,
// its .rodata, and a caller that looks for what a routine must not do. Before the call the output, the
// workspace, the stack and the space between them hold A5 bytes, and the registers a caller keeps (x18,
// x19 to x29, d8 to d15, FPCR, the stack pointer) hold known values. Exit codes of its own:
//   90 a register was not kept        91 bytes outside the output and the workspace were written
//   92 more stack than the object says    93 output bytes written by a halted call, or after the result
// N=VALUE gives argument N another value: a number, or in, out or work with +number or -number after it.
// stack=N: as if the object said N bytes of stack, for a test of this check itself.
// host: a host table of one function that doubles its argument; without it the table is 0.
// The caller is machine code written here, and no part of it comes from the compiler.
import fs from "node:fs";
import {fileURLToPath} from "node:url";
const need = (ok, what) => { if (!ok) throw new Error("object: " + what); };
export function readObject(o) {
  const u16 = p => o.readUInt16LE(p), u32 = p => o.readUInt32LE(p), u64 = p => Number(o.readBigUInt64LE(p));
  need(o.subarray(0, 8).equals(Buffer.from("7f454c4602010100", "hex")) && u16(16) === 1 && u16(18) === 183 && u32(20) === 1, "head");
  need(u64(24) === 0 && u64(32) === 0 && u32(48) === 0 && u16(52) === 64 && u16(56) === 0 && u16(58) === 64, "head sizes");
  const at = u64(40), count = u16(60), text = (p, end) => { const z = o.indexOf(0, p); need(z >= p && z < end, "a name without an end"); return o.toString("latin1", p, z); };
  need(at % 8 === 0 && o.length === at + 64 * count, "section table");
  const raw = Array.from({length: count}, (_, i) => { const p = at + 64 * i; return {name: u32(p), type: u32(p + 4), flags: u64(p + 8), at: u64(p + 24), size: u64(p + 32), link: u32(p + 40), info: u32(p + 44), align: u64(p + 48), each: u64(p + 56)}; });
  for (const s of raw.slice(1)) need(s.at >= 64 && s.at + s.size <= at && s.at % s.align === 0, "a section outside the file");
  const names = raw[u16(62)], sections = raw.slice(1).map(s => ({...s, name: text(names.at + s.name, names.at + names.size)}));
  need(sections.map(s => `${s.name} ${s.type} ${s.flags}`).join() === ".text 1 6,.rodata 1 2,.symtab 2 0,.strtab 3 0,.shstrtab 3 0,.note.GNU-stack 1 0", "sections");
  const [code, data, table, strings] = sections;
  need(code.align === 16 && data.size === 40 && table.link === 4 && table.each === 24 && table.size === 120 && table.info === 3, "section values");
  const symbols = Array.from({length: 5}, (_, i) => { const p = table.at + 24 * i; return {name: text(strings.at + u32(p), strings.at + strings.size), kind: o[p + 4], section: u16(p + 6), at: u64(p + 8), size: u64(p + 16)}; });
  const [zero, x, d, routine, info] = symbols;
  need(zero.kind === 0 && x.name === "$x" && x.at === 0 && d.name === "$d" && d.at <= code.size && routine.kind === 0x12 && routine.section === 1 && info.kind === 0x11 && info.section === 2 && info.at === 0 && info.size === 40, "symbols");
  need(routine.name.startsWith("mosaic_") && info.name === routine.name + "_info" && routine.at + routine.size <= d.at, "names");
  const [workspace, stack, input, output, hosts] = [0, 8, 16, 24, 32].map(k => u64(data.at + k));
  let float = 0;
  for (let p = code.at; p < code.at + d.at; p += 4) { const w = u32(p); if ((w >>> 26 & 3) === 3 || (w & 0xffdfffe0) >>> 0 === 0xd51b4400) float++; }
  return {code: o.subarray(code.at, code.at + code.size), data: o.subarray(data.at, data.at + data.size), entry: routine.at, name: routine.name, workspace, stack, input, output, hosts, float};
}
export function link(bytes, options = []) {
  const o = readObject(bytes), claim = options.find(a => a.startsWith("stack=")), words = [], BASE = 0x400000, START = 4096;
  if (claim) o.stack = Number(claim.slice(6));
  const up = (v, k) => Math.ceil(v / k) * k, MORE = 65536;
  const IN = 4096, OUT = up(IN + o.input + 1, 16) + 16, WORK = up(OUT + o.output, 16) + 16, LOW = WORK + up(o.workspace, 16) + 16, TOP = up(LOW + MORE + o.stack, 16), ALL = TOP + 64;
  const args = [["in", 0], null, ["out", 0], ["", o.output], ["work", 0], ["", o.workspace], ["", 0]];
  for (const a of options.filter(a => a !== "host" && a !== claim)) {
    const m = /^([0-6])=(in|out|work)?([+-]?\d+)?$/.exec(a);
    if (!m) throw new Error("not an argument: " + a);
    args[m[1]] = [m[2] ?? "", BigInt(m[3] ?? 0)];
  }
  const op = v => words.push(v >>> 0), here = () => words.length, patch = [], pc = () => BASE + START + 4 * words.length;
  const mov = (r, v) => { let n = BigInt.asUintN(64, BigInt(v)); op(0xd2800000 | Number(n & 65535n) << 5 | r); for (let i = 1; i < 4; i++) if (n >> BigInt(16 * i) & 65535n) op(0xf2800000 | i << 21 | Number(n >> BigInt(16 * i) & 65535n) << 5 | r); };
  const move = (d, n) => op(0xaa0003e0 | n << 16 | d), add = (d, n, m) => op(0x8b000000 | m << 16 | n << 5 | d), sub = (d, n, m) => op(0xcb000000 | m << 16 | n << 5 | d);
  const cmp = (n, m) => op(0xeb00001f | m << 16 | n << 5), place = (r, offset) => { mov(r, offset); add(r, 18, r); };
  const branch = (c, to) => { if (to === undefined) { patch.push([here(), c]); op(0); return here() - 1; } op(0x54000000 | (to - here() & 0x7ffff) << 5 | c); };
  const land = at => { const [, c] = patch.find(p => p[0] === at); words[at] = (0x54000000 | (here() - at & 0x7ffff) << 5 | c) >>> 0; };
  const [EQ, NE, HS, GE, LT, LE, ALWAYS] = [0, 1, 2, 10, 11, 13, 14];
  const call = n => { mov(8, n); op(0xd4000001); }, exit = code => { mov(0, code); call(94); };
  // the bytes from offset a to b are all A5 (both multiples of 1), else exit
  const same = (a, b, code) => { place(1, a); place(2, b); scan(code); };
  const scan = code => { const loop = here(); cmp(1, 2); const end = branch(HS); op(0x38401423); op(0xf102947f); branch(EQ, loop); exit(code); land(end); };
  for (const r of [0, 1, 2, 3, 4, 5]) mov(r, [0, ALL, 3, 34, -1n, 0][r]);
  call(222); move(18, 0);
  place(1, OUT - 16); place(2, TOP); mov(3, 0xa5a5a5a5a5a5a5a5n);
  const fill = here(); op(0xf8008423); cmp(1, 2); branch(3, fill);
  mov(19, 0);
  const read = here(); mov(0, 0); place(1, IN); add(1, 1, 19); mov(2, o.input + 1); sub(2, 2, 19); call(63);
  cmp(0, 31); const ok = branch(GE); exit(94); land(ok);
  add(19, 19, 0); cmp(0, 31); branch(NE, read);
  op(0xf9000253);                                                       // the size: str x19, [x18]
  let twice; if (options.includes("host")) { const over = branch(ALWAYS); twice = pc(); op(0x8b000000); op(0xd65f03c0); land(over); mov(9, twice); op(0xf9000a49); args[6] = ["table", 0]; }   // str x9, [x18, 16]
  place(9, TOP); op(0x9100013f);                                        // mov sp, x9
  for (let r = 19; r < 30; r++) mov(r, 1000 + r);
  for (let r = 8; r < 16; r++) { mov(9, 2000 + r); op(0x9e670120 | r); }
  mov(9, 0xc00000); op(0xd51b4409); op(0xf9000652);                     // msr fpcr; str x18, [x18, 8]
  args.forEach((a, i) => { if (!a) { op(0xf9400240 | i); return; } const base = {in: IN, out: OUT, work: WORK, table: 16}[a[0]]; mov(i, base === undefined ? a[1] : BigInt(base) + BigInt(a[1])); if (base !== undefined) add(i, 18, i); });
  const bl = here(); op(0);
  // what a caller keeps: x9 collects the differences
  mov(9, 0); const keep = r => { op(0xca000000 | 11 << 16 | r << 5 | 10); op(0xaa0a0129); };
  for (let r = 19; r < 30; r++) { mov(11, 1000 + r); keep(r); }
  for (let r = 8; r < 16; r++) { mov(11, 2000 + r); op(0x9e66000c | r << 5); keep(12); }
  op(0xd53b440c); mov(11, 0xc00000); keep(12);
  op(0xf940064b); keep(18); place(11, TOP); op(0x910003ec); keep(12);
  cmp(9, 31); const kept = branch(EQ); exit(90); land(kept);
  move(19, 0);
  same(OUT - 16, OUT, 91); same(OUT + o.output, WORK, 91); same(WORK + o.workspace, LOW, 91); same(LOW, TOP - o.stack, 92);
  // from the result (0 after a halt) to the end of the output
  place(1, OUT); cmp(19, 31); const bad = branch(LT); add(1, 1, 19); land(bad); place(2, OUT + o.output); scan(93);
  cmp(19, 31); const fine = branch(GE); sub(0, 31, 19); call(94); land(fine);
  mov(20, 0);
  const write = here(); cmp(20, 19); const more = branch(LT); exit(0); land(more);
  mov(0, 1); place(1, OUT); add(1, 1, 20); sub(2, 19, 20); call(64);
  cmp(0, 31); const wrote = branch(12); exit(95); land(wrote); add(20, 20, 0); branch(ALWAYS, write);
  // .text 16 bytes after a multiple of 4096
  const text = up(START + 4 * words.length, 4096) + 16, rodata = up(text + o.code.length, 8), size = rodata + 40, out = Buffer.alloc(size);
  words[bl] = (0x94000000 | (text + o.entry - START) / 4 - bl) >>> 0;
  words.forEach((w, i) => out.writeUInt32LE(w, START + 4 * i));
  o.code.copy(out, text); o.data.copy(out, rodata);
  Buffer.from("7f454c460201010000000000000000000200b70001000000", "hex").copy(out);
  for (const [p, v] of [[24, BASE + START], [32, 64], [80, BASE], [88, BASE], [96, size], [104, size], [112, 65536]]) out.writeBigUInt64LE(BigInt(v), p);
  for (const [p, v] of [[52, 64], [54, 56], [56, 1], [58, 64]]) out.writeUInt16LE(v, p);
  out.writeUInt32LE(1, 64); out.writeUInt32LE(5, 68);
  return out;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [object, out, ...options] = process.argv.slice(2);
  fs.writeFileSync(out, link(fs.readFileSync(object), options), {mode: 0o755});
}
