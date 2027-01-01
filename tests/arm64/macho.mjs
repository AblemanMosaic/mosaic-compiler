// An arm64-macos program without a Mac: check the file, and make an ARM64 Linux program of it.
//   node macho.mjs PROGRAM [LINUX_PROGRAM]
// The check reads the Mach-O file by its format: the load commands lie one after another and name
// places inside the file, the segments follow each other, every symbol that dyld would bind is a
// known function of libSystem, and each page has the SHA-256 that the signature gives.
// The Linux program has the same segments at the same addresses. In place of libSystem there are the
// eight functions written here with Linux system calls. They take their arguments as macOS passes
// them, fail as macOS does (-1, the upper half of an int result not zero), and leave every register
// that a function may change with other values. This does not test macOS itself: dyld, the kernel's
// check of the signature and libSystem are tested by running the program on a Mac.
import fs from "node:fs";
import crypto from "node:crypto";
const [program, linux] = process.argv.slice(2), f = fs.readFileSync(program);
const need = (ok, what) => { if (!ok) { console.error(`macho: ${program}: ${what}`); process.exit(1); } };
const u32 = i => f.readUInt32LE(i), u64 = i => Number(f.readBigUInt64LE(i)), be = i => f.readUInt32BE(i);
const text = (i, n) => f.toString("latin1", i, i + n).replace(/\0.*$/s, ""), BASE = 2 ** 32, PAGE = 16384;
need(u32(0) === 0xFEEDFACF && u32(4) === 0x0100000C && u32(8) === 0 && u32(12) === 2, "not an ARM64 program");
need(u32(24) === 0x200085 && u32(28) === 0, "the flags");
const segs = [], sections = []; let at = 32, info, symtab, dysym, sig, main, dylib, dylinker, uuid, build;
for (let i = 0; i < u32(16); i++) {
  const cmd = u32(at), size = u32(at + 4); need(size >= 8 && size % 8 === 0, "a load command's size");
  if (cmd === 0x19) {
    const s = {name: text(at + 8, 16), vm: u64(at + 24), vsize: u64(at + 32), off: u64(at + 40), size: u64(at + 48), prot: u32(at + 60)}; segs.push(s);
    need(u32(at + 56) === s.prot && size === 72 + 80 * u32(at + 64), "a segment");
    for (let k = 0; k < u32(at + 64); k++) { const p = at + 72 + 80 * k, c = {name: text(p, 16), seg: text(p + 16, 16), vm: u64(p + 32), size: u64(p + 40), off: u32(p + 48), align: u32(p + 52), flags: u32(p + 64), r1: u32(p + 68)};
      need(c.seg === s.name && c.vm - s.vm === c.off - s.off && c.off >= s.off && c.off + c.size <= s.off + s.size, "section " + c.name); sections.push(c); }
  } else if (cmd === 0x80000022) info = at; else if (cmd === 2) symtab = at; else if (cmd === 11) dysym = at; else if (cmd === 0x1D) sig = at;
  else if (cmd === 0x80000028) main = at; else if (cmd === 12) dylib = text(at + u32(at + 8), size - u32(at + 8)); else if (cmd === 14) dylinker = text(at + u32(at + 8), size - u32(at + 8));
  else if (cmd === 0x1B) uuid = at; else if (cmd === 0x32) build = at; else need(false, "load command " + cmd);
  at += size;
}
need(at === 32 + u32(20) && at <= 4096, "the size of the load commands");
need(info && symtab && dysym && sig && main && uuid && build && dylib === "/usr/lib/libSystem.B.dylib" && dylinker === "/usr/lib/dyld", "a load command is missing");
need(u32(build + 8) === 1 && u32(build + 12) === 0xB0000, "the platform");
need(segs.map(s => s.name).join() === "__PAGEZERO,__TEXT,__DATA,__LINKEDIT" && segs[0].vsize === BASE && segs[0].prot === 0 && segs[0].size === 0, "the segments");
let vm = BASE, off = 0;
for (const [s, prot] of [[segs[1], 5], [segs[2], 3], [segs[3], 1]]) { need(s.vm === vm && s.off === off && s.prot === prot && s.vsize % PAGE === 0 && s.size <= s.vsize && s.vsize - s.size < PAGE, s.name); vm += s.vsize; off += s.size; }
need(off === f.length, "the end of the file"); need(u64(main + 8) === 4096 && sections[0].off === 4096, "the entry");
// __LINKEDIT, in order and without holes: what dyld binds, symbols, indirect symbols, names, signature
const syms = u32(symtab + 8), nsyms = u32(symtab + 12), strs = u32(symtab + 16), strsize = u32(symtab + 20), ind = u32(dysym + 56), nind = u32(dysym + 60), cs = u32(sig + 8), cssize = u32(sig + 12);
need(u32(info + 16) === segs[3].off && syms === segs[3].off + u32(info + 20) && syms % 8 === 0 && ind === syms + 16 * nsyms && strs === ind + 4 * nind && cs === strs + strsize && cs % 16 === 0 && cs + cssize === f.length, "the order in __LINKEDIT");
need(u32(dysym + 24) === 0 && u32(dysym + 28) === nsyms, "the undefined symbols");
const FUNCTIONS = ["_read", "_write", "_open", "_close", "_clock_gettime", "__exit", "_mmap", "_munmap"], got = sections[1], bound = new Map();
need(got.name === "__got" && got.flags === 6 && got.size === 8 * nind && got.r1 === 0, "the section of addresses");
{ let p = u32(info + 16), symbol = "", address = -1, ordinal = 0, type = 0; const end = p + u32(info + 20);
  for (let done = false; !done;) { need(p < end, "the bind list has no end"); const op = f[p] & 0xF0, v = f[p] & 15; p++;
    if (op === 0) done = true; else if (op === 0x10) ordinal = v; else if (op === 0x40) { need(v === 0, "a weak symbol"); symbol = text(p, 64); p += symbol.length + 1; } else if (op === 0x50) type = v;
    else if (op === 0x70) { let x = 0, sh = 0, c; do { c = f[p++]; x += (c & 127) * 2 ** sh; sh += 7; } while (c & 128); address = segs[v].vm + x; }
    else if (op === 0x90) { need(ordinal === 1 && type === 1 && address >= got.vm && address < got.vm + got.size && FUNCTIONS.includes(symbol), "a binding of " + symbol); bound.set(address, symbol); address += 8; }
    else need(false, "bind operation " + op); } }
need(bound.size === nind, "the number of bindings");
for (let k = 0; k < nind; k++) { const s = syms + 16 * u32(ind + 4 * k); need(u32(s) < strsize && text(strs + u32(s), 64) === bound.get(got.vm + 8 * k) && f[s + 4] === 1 && f[s + 5] === 0 && f.readUInt16LE(s + 6) === 0x100, "symbol " + k); }
// the signature
const cd = cs + be(cs + 16), slots = be(cd + 28), hashes = cd + be(cd + 16);
need(be(cs) === 0xFADE0CC0 && be(cs + 8) === 1 && be(cs + 12) === 0 && be(cd) === 0xFADE0C02 && be(cs + 4) === be(cs + 16) + be(cd + 4) && be(cs + 4) <= cssize && cssize - be(cs + 4) < 16, "the signature's head");
need(be(cd + 8) === 0x20400 && be(cd + 12) === 0x20002 && be(cd + 24) === 0 && be(cd + 32) === cs && be(cd + 36) === 0x2002000C && text(cd + be(cd + 20), 16) === "mosaic" && hashes + 32 * slots === cd + be(cd + 4), "the code directory");
need(f.readBigUInt64BE(cd + 64) === 0n && f.readBigUInt64BE(cd + 72) === BigInt(segs[1].size) && f.readBigUInt64BE(cd + 80) === 1n, "the executable segment of the signature");
need(slots === Math.ceil(cs / 4096), "the number of pages");
for (let k = 0; k < slots; k++) need(crypto.createHash("sha256").update(f.subarray(k * 4096, Math.min(cs, k * 4096 + 4096))).digest().equals(f.subarray(hashes + 32 * k, hashes + 32 * k + 32)), "the hash of page " + k);
if (!linux) { console.log(`${program}: ${f.length} bytes, ${slots} pages`); process.exit(0); }

// the functions, and a start that calls the program as dyld does
const words = [], w = (...v) => v.forEach(x => words.push(x >>> 0)), here = () => 4 * words.length;
const movz = (r, v) => w(0xD2800000 | v << 5 | r), svc = n => { movz(8, n); w(0xD4000001); };
const spoil = () => { for (let r = 1; r < 18; r++) { movz(r, 0xBAD); w(0xF2E00000 | 0xDEAD << 5 | r); } for (let r = 0; r < 8; r++) w(0x9E670020 | r); for (let r = 16; r < 32; r++) w(0x9E670020 | r); };
const start = here(); w(0xF94003E0, 0x910023E1); movz(30, 0);                         // ldr x0, [sp]; add x1, sp, 8
const toMain = words.length; w(0, 0xD4200000);                                       // bl main; brk
const address = new Map();
// after the system call: an error is -1; of an int result the upper half is not zero
const finish = int => { w(0xB140041F, 0x54000043, 0x92800000); if (int) w(0xF2F7D5A0); spoil(); w(0xD65F03C0); };
for (const name of FUNCTIONS) { address.set(name, here());
  if (name === "_read") { svc(63); finish(false); }
  if (name === "_write") { svc(64); finish(false); }
  if (name === "_open") { // the flags of macOS: 0, or write only 1, create 0x200, truncate 0x400; the mode is on the stack
    w(0xAA0003E9, 0xAA0103EA, 0xF94003E3); movz(2, 0); w(0xB40000AA); movz(2, 577); w(0xF118055F, 0x54000040, 0xD4200000); w(0xAA0903E1, 0x92800C60); svc(56); finish(true); }
  if (name === "_close") { svc(57); finish(true); }
  if (name === "_clock_gettime") { w(0xF100181F, 0x54000040, 0xD4200000); movz(0, 1); svc(113); finish(true); }
  if (name === "__exit") svc(94);
  if (name === "_mmap") { movz(9, 0x1002); w(0xEB09007F, 0x54000040, 0xD4200000); movz(3, 34); svc(222); finish(false); }
  if (name === "_munmap") { svc(215); finish(true); } }
const SHIM = vm + PAGE * 4;
words[toMain] = (0x94000000 | ((BASE + u64(main + 8) - (SHIM + 4 * toMain)) / 4 & 0x3FFFFFF)) >>> 0;
const code = Buffer.alloc(4 * words.length); words.forEach((x, i) => code.writeUInt32LE(x, 4 * i));
const image = Buffer.from(f); for (const [a, name] of bound) image.writeBigUInt64LE(BigInt(SHIM + address.get(name)), a - segs[2].vm + segs[2].off);
const ALIGN = 65536, parts = [...segs.slice(1).map(s => ({vm: s.vm, prot: s.prot, data: image.subarray(s.off, s.off + s.size)})), {vm: SHIM, prot: 5, data: code}];
const head = Buffer.alloc(64 + 56 * (parts.length + 1)); Buffer.from("7f454c460201010000000000000000000200b70001000000", "hex").copy(head);
head.writeBigUInt64LE(BigInt(SHIM + start), 24); head.writeBigUInt64LE(64n, 32); head.writeUInt16LE(64, 52); head.writeUInt16LE(56, 54); head.writeUInt16LE(parts.length + 1, 56);
const chunks = [head]; let length = head.length;
parts.forEach((p, i) => { const o = Math.ceil((length - p.vm % ALIGN) / ALIGN) * ALIGN + p.vm % ALIGN, h = 64 + 56 * i; chunks.push(Buffer.alloc(o - length), p.data); length = o + p.data.length;
  head.writeUInt32LE(1, h); head.writeUInt32LE((p.prot & 1) << 2 | p.prot & 2 | p.prot >> 2 & 1, h + 4); [o, p.vm, p.vm, p.data.length, p.data.length, 4096].forEach((v, k) => head.writeBigUInt64LE(BigInt(v), h + 8 + 8 * k)); });
head.writeUInt32LE(0x6474E551, 64 + 56 * parts.length); head.writeUInt32LE(6, 68 + 56 * parts.length);
fs.writeFileSync(linux, Buffer.concat(chunks), {mode: 0o755});
