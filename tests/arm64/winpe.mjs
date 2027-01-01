// An arm64-windows program without Windows: check the file, and make an ARM64 Linux program of it.
//   node winpe.mjs PROGRAM [LINUX_PROGRAM]
// The check reads the PE file by its format: the head, the three sections, the imports (only known
// functions of KERNEL32 and SHELL32) and the relocations. The Linux program has the same sections at
// other addresses, as Windows loads it. In place of the libraries there are the functions written here
// with Linux system calls. They take their arguments as Windows passes them, stop the program when one
// is not what it should be, give results as Windows does (the upper half of a 32-bit one is not zero, a
// closed pipe is an error), and leave every register that a function may change with other values. x18
// points to a block that only these functions use, as in Windows. This does not test Windows itself:
// that is done by running the program there (tests/arm64/replay.mjs).
import fs from "node:fs";
const [program, linux] = process.argv.slice(2), f = fs.readFileSync(program);
const need = (ok, what) => { if (!ok) { console.error(`winpe: ${program}: ${what}`); process.exit(1); } };
const u16 = i => f.readUInt16LE(i), u32 = i => f.readUInt32LE(i), u64 = i => Number(f.readBigUInt64LE(i)), text = i => f.toString("latin1", i, f.indexOf(0, i));
const PAGE = 4096;
need(f.length > 3 * PAGE && f.length % PAGE === 0 && text(0) === "MZ" && u32(60) === 64 && u32(64) === 0x4550, "no PE head");
need(u16(68) === 0xAA64 && u16(70) === 3 && u32(72) === 0 && u32(76) === 0 && u32(80) === 0 && u16(84) === 240 && u16(86) === 0x22, "the file head");
need(u16(88) === 0x20B && u32(104) === PAGE && u32(108) === PAGE && u64(112) === 0x140000000 && u32(120) === PAGE && u32(124) === PAGE, "the addresses");
need(u16(128) === 6 && u16(130) === 2 && u16(136) === 6 && u16(138) === 2 && u32(140) === 0 && u32(144) === f.length && u32(148) === PAGE && u32(152) === 0, "the sizes");
need(u16(156) === 3 && u16(158) === 0x8160 && u64(160) === 2 ** 23 && u64(168) === 2 ** 23 && u64(176) === 2 ** 20 && u64(184) === PAGE && u32(192) === 0 && u32(196) === 16, "the stack and the kind");
const dir = k => [u32(200 + 8 * k), u32(204 + 8 * k)], sections = [];
for (let k = 0; k < 16; k++) if (![1, 5, 12].includes(k)) need(dir(k).join() === "0,0", "directory " + k);
for (let k = 0, at = PAGE; k < 3; k++) {
  const p = 328 + 40 * k, s = { name: f.toString("latin1", p, p + 8).replace(/\0+$/, ""), size: u32(p + 8), from: u32(p + 12), raw: u32(p + 16), flags: u32(p + 36) };
  need(s.name === [".text", ".rdata", ".reloc"][k] && s.from === at && u32(p + 20) === at && s.raw === Math.ceil(s.size / PAGE) * PAGE && s.size > 0 && u32(p + 24) === 0 && u32(p + 28) === 0 && u32(p + 32) === 0, "section " + k);
  need(s.flags === [0x60000020, 0x40000040, 0x42000040][k], "the rights of section " + k); at += s.raw; sections.push(s); if (k === 2) need(at === f.length, "the end of the file");
}
need(f.subarray(448, PAGE).every(b => b === 0) && u32(92) === sections[0].raw && u32(96) === sections[1].raw + sections[2].raw, "the rest of the head");
const [, rdata, reloc] = sections, inside = (i, n) => i >= rdata.from && i + n <= rdata.from + rdata.size;
need(dir(5).join() === [reloc.from, 12].join() && u32(reloc.from) === PAGE && u32(reloc.from + 4) === 12 && u32(reloc.from + 8) === 0, "the relocations");
const KNOWN = { "KERNEL32.dll": ["ReadFile", "WriteFile", "CreateFileA", "CloseHandle", "GetTickCount64", "ExitProcess", "VirtualAlloc", "VirtualFree", "GetStdHandle", "GetLastError", "GetCommandLineW", "WideCharToMultiByte"], "SHELL32.dll": ["CommandLineToArgvW"] };
const [imports, size] = dir(1), [iat, iatsize] = dir(12), slots = new Map(); let libraries = 0;
need(inside(imports, size) && inside(iat, iatsize), "the imports");
for (let d = imports; ; d += 20) {
  need(d + 20 <= imports + size, "the import descriptors have no end");
  if (f.subarray(d, d + 20).every(b => b === 0)) { need(d + 20 === imports + size, "the size of the imports"); break; }
  const names = u32(d), library = text(u32(d + 12)), table = u32(d + 16); libraries++;
  need(KNOWN[library] && u32(d + 4) === 0 && u32(d + 8) === 0 && inside(u32(d + 12), library.length + 1), "the library " + library);
  for (let k = 0; ; k++) { const a = u64(names + 8 * k); need(u64(table + 8 * k) === a && table + 8 * k >= iat && table + 8 * k + 8 <= iat + iatsize, "the two tables of " + library);
    if (a === 0) { need(k === KNOWN[library].length, "the functions of " + library); break; }
    need(a % 2 === 0 && inside(a, 3) && u16(a) === 0 && KNOWN[library][k] === text(a + 2), "a function of " + library); slots.set(table + 8 * k, text(a + 2)); }
}
if (!linux) { console.log(`${program}: ${f.length} bytes, ${slots.size} functions of ${libraries} libraries`); process.exit(0); }

// a small assembler for the functions
const words = [], labels = new Map(), fixes = []; let scope = "";
const w = (...v) => v.forEach(x => words.push(x >>> 0)), at = l => labels.set(scope + l, words.length);
const movz = (r, v) => { w(0xD2800000 | (v & 65535) << 5 | r); if (v > 65535) w(0xF2A00000 | (v >>> 16) << 5 | r); };
const mov = (d, m) => w(0xAA0003E0 | m << 16 | d), cmp = (r, v) => w(0xF100001F | v << 10 | r << 5), cmpw = (r, v) => { movz(17, v); w(0x6B11001F | r << 5); };
const jump = (c, l) => { fixes.push([words.length, scope + l]); w(c === "al" ? 0x14000000 : 0x54000000 | { eq: 0, ne: 1, hs: 2, lt: 11 }[c]); };
const ldr = (t, n, k) => w(0xF9400000 | k / 8 << 10 | n << 5 | t), str = (t, n, k) => w(0xF9000000 | k / 8 << 10 | n << 5 | t), strw = (t, n, k) => w(0xB9000000 | k / 4 << 10 | n << 5 | t);
const svc = n => { movz(8, n); w(0xD4000001); }, BRK = 0xD4200000, must = () => w(0x54000040, BRK);   // b.eq over a brk
const is = (r, v) => { cmp(r, v); must(); }, isw = (r, v) => { cmpw(r, v); must(); };
const MAGIC = 0x7EB, own = () => { ldr(17, 18, 0); is(17, MAGIC); w(0x910003F1, 0xF2400E3F); must(); };   // x18 is unchanged, sp a multiple of 16
const end = () => { for (let r = 1; r < 18; r++) { movz(r, 0xBAD); w(0xF2E00000 | 0xDEAD << 5 | r); } for (const r of [...Array(8).keys(), ...Array.from({ length: 16 }, (_, i) => 16 + i)]) w(0x9E670020 | r); w(0xD65F03C0); };
const bool = v => { movz(0, v); w(0xF2DE01A0); end(); };                                          // the upper half is not zero
const fd = () => { cmp(0, 0x50); jump("ne", "h1"); movz(0, 0); jump("al", "h3"); at("h1"); cmp(0, 0x54); jump("ne", "h2"); movz(0, 1); jump("al", "h3"); at("h2"); w(0xD1040000, 0xD342FC00); at("h3"); };  // (handle - 256) / 4
const error = v => { movz(9, v); strw(9, 18, 0x68); }, entry = new Map();
const define = { ReadFile() { is(4, 0); mov(10, 3); fd(); mov(11, 0); strw(31, 10, 0); svc(63); cmp(0, 0); jump("lt", "bad"); jump("eq", "none"); strw(0, 10, 0); bool(1);
    at("none"); cmp(11, 0); jump("eq", "pipe"); bool(1); at("pipe"); error(109); bool(0); at("bad"); error(5); bool(0); },
  WriteFile() { is(4, 0); mov(10, 3); fd(); strw(31, 10, 0); svc(64); cmp(0, 0); jump("lt", "bad"); strw(0, 10, 0); bool(1); at("bad"); error(5); bool(0); },
  CreateFileA() { is(3, 0); isw(5, 128); is(6, 0); mov(9, 0); movz(10, 0); cmpw(1, 0x80000000); jump("ne", "write"); isw(2, 1); isw(4, 3); jump("al", "open"); at("write"); isw(1, 0x40000000); isw(2, 0); isw(4, 2); movz(10, 577);
    at("open"); w(0x92800C60); mov(1, 9); mov(2, 10); movz(3, 420); svc(56); cmp(0, 0); jump("lt", "bad"); w(0xD37EF400, 0x91040000); end(); at("bad"); error(2); w(0x92800000); end(); },
  CloseHandle() { fd(); svc(57); cmp(0, 0); must(); bool(1); },
  GetTickCount64() { w(0xD10043FF, 0x910003E1); movz(0, 1); svc(113); ldr(1, 31, 0); ldr(2, 31, 8); movz(3, 1000); movz(4, 1000000); w(0x9AC40842, 0x9B030820, 0x910043FF); end(); },   // udiv x2, x2, x4; madd x0, x1, x3, x2
  ExitProcess() { w(0x2A0003E0); svc(94); },
  // memory begins 64 KiB above its mapping, whose size is kept there
  VirtualAlloc() { is(0, 0); isw(2, 0x3000); isw(3, 4); w(0x91404021); mov(9, 1); movz(2, 3); movz(3, 34); w(0x92800004); movz(5, 0); svc(222); w(0xB140041F); jump("hs", "bad"); str(9, 0, 0); w(0x91404000); end(); at("bad"); error(8); movz(0, 0); end(); },
  VirtualFree() { is(1, 0); isw(2, 0x8000); w(0xD1404000); ldr(1, 0, 0); svc(215); is(0, 0); bool(1); },
  GetStdHandle() { cmpw(0, 0xFFFFFFF6); jump("ne", "out"); movz(0, 0x50); end(); at("out"); isw(0, 0xFFFFFFF5); movz(0, 0x54); end(); },
  GetLastError() { w(0xB9406A40, 0xF2DE01A0); end(); },
  GetCommandLineW() { ldr(0, 18, 8); end(); },
  // the command line stands for the arguments themselves, and the UTF-16 for the UTF-8 that Linux has
  CommandLineToArgvW() { ldr(9, 18, 8); w(0xEB09001F); must(); ldr(10, 9, 0); strw(10, 1, 0); w(0x91002120); end(); },
  WideCharToMultiByte() { isw(0, 65001); isw(1, 0); isw(3, 0xFFFFFFFF); is(6, 0); is(7, 0); movz(0, 0); at("next"); w(0xEB25401F, 0x54000043, BRK, 0x38606849, 0x38206889); w(0x91000400); cmp(9, 0); jump("ne", "next"); w(0xF2DE01A0); end(); } };
const SHIM = 0x160000000, TEB = 0x170000000, LOAD = 0x150000000;                                        // not the address in the file
{ scope = "start:"; w(0xD2A00012 | (TEB / 65536 & 65535) << 5, 0xF2C00012 | TEB / 2 ** 32 << 5); w(0x910003E9); str(9, 18, 8); movz(9, MAGIC); str(9, 18, 0);
  const target = LOAD + PAGE; w(0xD2A00009 | (target / 65536 & 65535) << 5, 0xF2C00009 | target / 2 ** 32 << 5, 0xF2800009 | (target & 65535) << 5); for (let r = 0; r < 8; r++) movz(r, 0xBAD); w(0xD63F0120, BRK); }
for (const name of new Set(slots.values())) { scope = name + ":"; entry.set(name, 4 * words.length); own(); define[name](); }
for (const [i, l] of fixes) { need(labels.has(l), "label " + l); const d = labels.get(l) - i; words[i] = (words[i] >>> 26 === 5 ? words[i] | d & 0x3FFFFFF : words[i] | (d & 0x7FFFF) << 5) >>> 0; }
const code = Buffer.alloc(4 * words.length); words.forEach((x, i) => code.writeUInt32LE(x, 4 * i));
const image = Buffer.from(f); for (const [a, name] of slots) image.writeBigUInt64LE(BigInt(SHIM + entry.get(name)), a);
const ALIGN = 65536, parts = [...sections.map((s, k) => ({ vm: LOAD + s.from, prot: k ? 4 : 5, data: image.subarray(s.from, s.from + s.raw) })), { vm: SHIM, prot: 5, data: code }, { vm: TEB, prot: 6, data: Buffer.alloc(PAGE) }];
const head = Buffer.alloc(64 + 56 * (parts.length + 1)); Buffer.from("7f454c460201010000000000000000000200b70001000000", "hex").copy(head);
head.writeBigUInt64LE(BigInt(SHIM), 24); head.writeBigUInt64LE(64n, 32); head.writeUInt16LE(64, 52); head.writeUInt16LE(56, 54); head.writeUInt16LE(parts.length + 1, 56);
const chunks = [head]; let length = head.length;
parts.forEach((p, i) => { const o = Math.ceil((length - p.vm % ALIGN) / ALIGN) * ALIGN + p.vm % ALIGN, h = 64 + 56 * i; chunks.push(Buffer.alloc(o - length), p.data); length = o + p.data.length;
  head.writeUInt32LE(1, h); head.writeUInt32LE(p.prot, h + 4); [o, p.vm, p.vm, p.data.length, p.data.length, 4096].forEach((v, k) => head.writeBigUInt64LE(BigInt(v), h + 8 + 8 * k)); });
head.writeUInt32LE(0x6474E551, 64 + 56 * parts.length); head.writeUInt32LE(6, 68 + 56 * parts.length);
fs.writeFileSync(linux, Buffer.concat(chunks), { mode: 0o755 });
