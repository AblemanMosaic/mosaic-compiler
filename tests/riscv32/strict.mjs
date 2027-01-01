// A strict RV32IM interpreter for the programs of the riscv32-linux target (any host with Node).
// It stops on what an emulator may forgive: an instruction outside RV32IM, a load or store that is
// not naturally aligned, an address outside the file, the mapping or the stack, a write to the file.
//   node tests/riscv32/strict.mjs DIR RESULTS       every line of RESULTS, its paths from DIR
//   node tests/riscv32/strict.mjs --run PROGRAM < INPUT
// RESULTS: lines "PROGRAM INPUT EXIT HEX" from tests/armv7/difftest.sh, of the x86-64 programs.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const STACK = 1 << 20, STACK_TOP = 0x40800000, MAP = 0x20000000, BASE = 0x10000;
export function run(file, input, limit = 2e9) {
  const code = new DataView(file.buffer, file.byteOffset, file.length);
  if (code.getUint32(0, true) !== 0x464c457f || code.getUint16(18, true) !== 243) throw new Error("not a RISC-V ELF file");
  const stack = new DataView(new ArrayBuffer(STACK)), x = new Int32Array(32), out = [];
  let map = null, pc = code.getUint32(24, true), at = 0, steps = 0;
  x[2] = STACK_TOP - 16;
  const bad = why => { throw new Error(`${why} at pc 0x${pc.toString(16)}`); };
  let off = 0;
  const where = (a, n, store) => {
    if (a & (n - 1)) bad(`misaligned ${store ? "store" : "load"} of ${n} at 0x${a.toString(16)}`);
    if (map && a >= MAP && a + n <= MAP + map.byteLength) { off = a - MAP; return map; }
    if (a >= STACK_TOP - STACK && a + n <= STACK_TOP) { off = a - (STACK_TOP - STACK); return stack; }
    if (!store && a >= BASE && a + n <= BASE + file.length) { off = a - BASE; return code; }
    bad(`${store ? "store" : "load"} outside memory at 0x${a.toString(16)}`);
  };
  for (;;) {
    if (++steps > limit) bad("step limit");
    if (pc & 3 || pc < BASE + 4096 || pc >= BASE + file.length) bad("jump outside the code");
    const w = code.getUint32(pc - BASE, true), op = w & 127, rd = w >>> 7 & 31, f3 = w >>> 12 & 7, f7 = w >>> 25;
    const a = x[w >>> 15 & 31], b = x[w >>> 20 & 31], i = w >> 20;
    let next = pc + 4, v = 0, write = true;
    if (op === 0x13 || op === 0x33) {
      const reg = op === 0x33, c = reg ? b : i;
      if (reg && f7 === 1) {
        const ua = BigInt(a >>> 0), ub = BigInt(b >>> 0), sa = BigInt(a), sb = BigInt(b);
        v = f3 === 0 ? Math.imul(a, b) : f3 === 1 ? Number(BigInt.asIntN(32, sa * sb >> 32n))
          : f3 === 2 ? Number(BigInt.asIntN(32, sa * ub >> 32n)) : f3 === 3 ? Number(BigInt.asIntN(32, ua * ub >> 32n))
          : f3 === 4 ? (b === 0 ? -1 : (a / b) | 0) : f3 === 5 ? (b === 0 ? -1 : ((a >>> 0) / (b >>> 0)) | 0)
          : f3 === 6 ? (b === 0 ? a : (a % b) | 0) : (b === 0 ? a : ((a >>> 0) % (b >>> 0)) | 0);
        if (f3 === 5 && b !== 0) v = Math.floor((a >>> 0) / (b >>> 0)) | 0;
      } else {
        const shift = f3 === 1 || f3 === 5, alt = f7 === 0x20;
        if ((reg || shift) && f7 !== 0 && !(alt && (f3 === 5 || (reg && f3 === 0)))) bad("not RV32IM: 0x" + w.toString(16));
        v = f3 === 0 ? (reg && alt ? a - c : a + c) : f3 === 1 ? a << (c & 31) : f3 === 2 ? +(a < c)
          : f3 === 3 ? +((a >>> 0) < (c >>> 0)) : f3 === 4 ? a ^ c
          : f3 === 5 ? (alt ? a >> (c & 31) : a >>> (c & 31)) : f3 === 6 ? a | c : a & c;
      }
    } else if (op === 0x03) {
      if (f3 > 5 || f3 === 3) bad("not RV32IM: 0x" + w.toString(16));
      const n = 1 << (f3 & 3), m = where((a + i) >>> 0, n, false);
      v = f3 === 0 ? m.getInt8(off) : f3 === 1 ? m.getInt16(off, true) : f3 === 2 ? m.getInt32(off, true)
        : f3 === 4 ? m.getUint8(off) : m.getUint16(off, true);
    } else if (op === 0x23) {
      if (f3 > 2) bad("not RV32IM: 0x" + w.toString(16));
      const m = where((a + (w >> 25 << 5 | rd)) >>> 0, 1 << f3, true); write = false;
      if (f3 === 0) m.setUint8(off, b & 255); else if (f3 === 1) m.setUint16(off, b & 65535, true); else m.setInt32(off, b, true);
    } else if (op === 0x63) {
      if (f3 === 2 || f3 === 3) bad("not RV32IM: 0x" + w.toString(16));
      const less = f3 < 6 ? a < b : (a >>> 0) < (b >>> 0), t = f3 < 2 ? a === b : less; write = false;
      if (f3 & 1 ? !t : t) next = pc + (w >> 31 << 12 | (w >>> 7 & 1) << 11 | (w >>> 25 & 63) << 5 | (w >>> 8 & 15) << 1);
    } else if (op === 0x37) v = w & 0xfffff000;
    else if (op === 0x17) v = pc + (w & 0xfffff000);
    else if (op === 0x6f) { v = next; next = pc + (w >> 31 << 20 | (w >>> 12 & 255) << 12 | (w >>> 20 & 1) << 11 | (w >>> 21 & 1023) << 1); }
    else if (op === 0x67 && f3 === 0) { v = next; next = (a + i) & ~1; }
    else if (w === 0x73) {
      const n = x[17], a0 = x[10], a1 = x[11] >>> 0, a2 = x[12] >>> 0; write = false;
      if (n === 94) return { exit: a0 & 255, out: Buffer.concat(a0 === 0 ? out : []), steps };
      if (n === 222) { if (map) bad("a second mmap2"); map = new DataView(new ArrayBuffer(a1 + 4095 & ~4095)); x[10] = MAP; }
      else if (n === 63 || n === 64) {
        const k = n === 63 ? Math.min(a2, input.length - at, 7) : Math.min(a2, 5);   // short reads and writes
        if (k) { where(a1, 1, true); const s = off; where(a1 + k - 1, 1, true);
          const view = new Uint8Array(map.buffer, s, k);
          if (n === 63) { view.set(input.subarray(at, at + k)); at += k; } else out.push(Buffer.from(view)); }
        x[10] = k;
      } else bad("system call " + n);
    } else bad("not RV32IM: 0x" + w.toString(16));
    if (write) x[rd] = v;
    x[0] = 0;
    pc = next;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === "--run") {
    const r = run(fs.readFileSync(process.argv[3]), fs.readFileSync(0));
    process.stdout.write(r.out); process.exitCode = r.exit;
  } else {
    const [out, results] = process.argv.slice(2);
    let runs = 0, steps = 0, failed = 0; const programs = new Map();
    for (const line of fs.readFileSync(results, "utf8").split("\n")) {
      if (!line) continue;
      const [program, input, exit, hex = ""] = line.split(" ");
      if (!programs.has(program)) programs.set(program, fs.readFileSync(path.resolve(out, program)));
      runs++;
      let got;
      try { got = run(programs.get(program), input === "/dev/null" ? Buffer.alloc(0) : fs.readFileSync(path.resolve(out, input))); }
      catch (e) { got = { exit: e.message, out: Buffer.alloc(0), steps: 0 }; }
      steps += got.steps;
      if (got.exit !== Number(exit) || got.out.toString("hex") !== hex) { if (failed++ < 20) console.log(`FAIL ${program} ${input}: x86 exit ${exit}, strict ${got.exit}`); }
    }
    console.log(`strict RV32IM: ${programs.size} programs, ${runs} runs, ${steps} instructions, ${failed} failures`);
    process.exitCode = failed || !runs ? 1 : 0;
  }
}
