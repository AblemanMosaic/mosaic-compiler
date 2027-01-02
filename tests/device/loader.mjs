// A program for arm64-android libraries that the system's own loader starts: it is linked to
// libmosaiccompiler.so, so the loader must find, check and map that library and resolve
// mosaic_compile before the first instruction here runs. Written here byte by byte; no part of it comes
// from the compiler.
//   loader(interpreter)     the bytes; /system/bin/linker64 on Android, /lib/ld-linux-aarch64.so.1 on Linux
//   prelink(loader, library)   one Linux program of both, for an emulator on a computer without a loader for
//                         ARM64: the addresses are filled in here, so a system's loader has no part in it
// Standard input goes to mosaic_compile, its result to standard output. The exit codes are those of the
// library's process entry: 0, a halt code, 2 for too much input. 90: a register that a caller keeps (x18 to
// x28, d8 to d15, FPCR) was changed. 94: a system call failed.
export function loader(interpreter) {
  const PAGE = 0x4000, CODE = 0x1000, HALF = 4 << 20, words = [], at = () => CODE + 4 * words.length, op = v => words.push(v >>> 0);
  const mov = (r, v) => { for (let i = 0; i < 4; i++) { const h = Math.floor(v / 2 ** (16 * i)) % 65536; if (!i || h) op((i ? 0xf2800000 : 0xd2800000) | i << 21 | h << 5 | r); } };
  const move = (d, n) => op(0xaa0003e0 | n << 16 | d), add = (d, n, m) => op(0x8b000000 | m << 16 | n << 5 | d), sub = (d, n, m) => op(0xcb000000 | m << 16 | n << 5 | d);
  const load = (r, n) => op(0xf94003e0 | n << 10 | r), store = (r, n) => op(0xf90003e0 | n << 10 | r);   // [sp, 8 n]
  const cmp = (n, m) => op(0xeb00001f | m << 16 | n << 5), call = n => { mov(8, n); op(0xd4000001); }, exit = code => { mov(0, code); call(94); };
  const skip = c => { const i = words.length; op(0); return () => { words[i] = (0x54000000 | words.length - i << 5 | c) >>> 0; }; }, back = (c, to) => op(0x54000000 | (to - words.length & 0x7ffff) << 5 | c);
  const [EQ, NE, GE, LT] = [0, 1, 10, 11], ALWAYS = 14;
  op(0xd10403ff);                                                       // sub sp, sp, 256
  mov(0, 0); mov(1, 2 * HALF); mov(2, 3); mov(3, 34); op(0x92800004); mov(5, 0); call(222);
  op(0xb13ffc1f); { const ok = skip(3); exit(94); ok(); }               // cmn x0, 4095; b.lo
  store(0, 0); move(20, 0); mov(19, 0);
  const read = words.length; mov(0, 0); add(1, 20, 19); mov(2, HALF); sub(2, 2, 19); call(63);
  cmp(0, 31); { const ok = skip(GE); exit(94); ok(); } add(19, 19, 0); cmp(0, 31); back(NE, read);
  store(18, 1); move(0, 20); move(1, 19); mov(9, HALF); add(2, 20, 9); mov(3, 2097168);
  for (let r = 19; r < 29; r++) mov(r, 1000 + r);
  for (let r = 8; r < 16; r++) { mov(9, 2000 + r); op(0x9e670120 | r); }
  mov(9, 0xc00000); op(0xd51b4409);                                     // msr fpcr, x9
  const got = PAGE + 0x200; op(0x10000000 | (got - at() >> 2) << 5 | 16); op(0xf9400210); op(0xd63f0200);   // adr x16; ldr x16, [x16]; blr x16
  mov(9, 0); const keep = r => { op(0xca000000 | 11 << 16 | r << 5 | 10); op(0xaa0a0129); };
  for (let r = 19; r < 29; r++) { mov(11, 1000 + r); keep(r); }
  for (let r = 8; r < 16; r++) { mov(11, 2000 + r); op(0x9e66000c | r << 5); keep(12); }
  op(0xd53b440c); mov(11, 0xc00000); keep(12); load(11, 1); keep(18);
  cmp(9, 31); { const ok = skip(EQ); exit(90); ok(); }
  move(19, 0); cmp(19, 31); { const ok = skip(GE); sub(0, 31, 19); call(94); ok(); }
  load(20, 0); mov(9, HALF); add(20, 20, 9); mov(21, 0);
  const write = words.length; cmp(21, 19); { const more = skip(LT); exit(0); more(); }
  mov(0, 1); add(1, 20, 21); sub(2, 19, 21); call(64);
  cmp(0, 31); { const ok = skip(12); exit(94); ok(); } add(21, 21, 0); back(ALWAYS, write);
  // the file: one segment with the head, the tables and the code, one with .dynamic and the address
  const strings = Buffer.from("\0libmosaiccompiler.so\0mosaic_compile\0"), names = Buffer.from("\0.dynstr\0.dynsym\0.hash\0.rela.dyn\0.interp\0.text\0.dynamic\0.shstrtab\0");
  const out = Buffer.alloc(PAGE + 0x208), u16 = (p, ...v) => v.forEach((x, i) => out.writeUInt16LE(x, p + 2 * i)), u32 = (p, ...v) => v.forEach((x, i) => out.writeUInt32LE(x, p + 4 * i)), u64 = (p, ...v) => v.forEach((x, i) => out.writeBigUInt64LE(BigInt(x), p + 8 * i));
  const INTERP = 0x200, STR = 0x280, SYM = 0x300, HASH = 0x340, RELA = 0x380, NAMES = 0x400, SECTIONS = 0x500, end = at(), interp = Buffer.from(interpreter + "\0");
  if (interp.length > 128 || end > PAGE) throw new Error("loader: no room");
  Buffer.from("7f454c46020101000000000000000000", "hex").copy(out); u16(16, 3, 183); u32(20, 1); u64(24, CODE, 64, SECTIONS); u16(52, 64, 56, 6, 64, 9, 8);
  [[6, 4, 64, 336, 8], [3, 4, INTERP, interp.length, 1], [1, 5, 0, end, PAGE], [1, 6, PAGE, 0x208, PAGE], [2, 6, PAGE, 0xd0, 8], [0x6474e551, 6, 0, 0, 16]]
    .forEach(([type, flags, where, size, align], i) => { const p = 64 + 56 * i; u32(p, type, flags); u64(p + 8, where, where, where, size, size, align); });
  interp.copy(out, INTERP); strings.copy(out, STR); names.copy(out, NAMES);
  u32(SYM + 24, 22); out[SYM + 28] = 0x12;                              // mosaic_compile, undefined
  u32(HASH, 1, 2, 1, 0, 0); u64(RELA, got, 1 * 2 ** 32 + 1025, 0);      // R_AARCH64_GLOB_DAT
  u64(PAGE, 1, 1, 4, HASH, 5, STR, 6, SYM, 10, strings.length, 11, 24, 7, RELA, 8, 24, 9, 24, 24, 0, 30, 8, 0x6ffffffb, 0x8000001, 0, 0);
  const name = s => names.indexOf("\0" + s + "\0") + 1;
  [[".dynstr", 3, 2, STR, strings.length, 0, 0, 1, 0], [".dynsym", 11, 2, SYM, 48, 1, 1, 8, 24], [".hash", 5, 2, HASH, 20, 2, 0, 4, 4], [".rela.dyn", 4, 2, RELA, 24, 2, 0, 8, 24],
    [".interp", 1, 2, INTERP, interp.length, 0, 0, 1, 0], [".text", 1, 6, CODE, end - CODE, 0, 0, 4, 0], [".dynamic", 6, 3, PAGE, 0xd0, 1, 0, 8, 16], [".shstrtab", 3, 0, NAMES, names.length, 0, 0, 1, 0]]
    .forEach(([s, type, flags, where, size, link, info, align, each], i) => { const p = SECTIONS + 64 * (i + 1); u32(p, name(s), type); u64(p + 8, flags, flags ? where : 0, where, size); u32(p + 40, link, info); u64(p + 48, align, each); });
  words.forEach((w, i) => out.writeUInt32LE(w, CODE + 4 * i));
  return out;
}
export function prelink(program, library) {
  const BASE = 0x400000, AT = 0x10000, out = Buffer.alloc(AT + library.length); program.copy(out); library.copy(out, AT);
  const u64 = p => Number(library.readBigUInt64LE(p)), put = (p, v) => out.writeBigUInt64LE(BigInt(v), p);
  const names = library.indexOf("\0mosaic_compile\0") + 1 - 0x200; let compile = 0;
  for (let p = 0x300; p < 0x360; p += 24) if (library.readUInt32LE(p) === names) compile = u64(p + 8);
  if (!compile) throw new Error("no mosaic_compile");
  out.writeUInt16LE(2, 16); put(24, Number(program.readBigUInt64LE(24)) + BASE); put(0x4200, BASE + AT + compile);
  const heads = [2, 3, 5].map(i => [program.readUInt32LE(64 + 56 * i), program.readUInt32LE(68 + 56 * i), ...[8, 16, 24, 32, 40, 48].map(k => Number(program.readBigUInt64LE(64 + 56 * i + k)))]);
  for (const p of [64, 120]) heads.push([1, library.readUInt32LE(p + 4), u64(p + 8) + AT, u64(p + 16) + AT, u64(p + 24) + AT, u64(p + 32), u64(p + 40), u64(p + 48)]);
  out.writeUInt16LE(heads.length, 56);
  heads.forEach(([type, flags, at, v, ph, size, memory, align], i) => { const p = 64 + 56 * i; out.writeUInt32LE(type, p); out.writeUInt32LE(flags, p + 4); [at, v + BASE, ph + BASE, size, memory, align].forEach((x, k) => put(p + 8 + 8 * k, x)); });
  return out;
}
