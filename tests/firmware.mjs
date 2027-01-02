// The firmware tests: no board, no tools of the chip's maker, Windows or Linux x64. Used by
// tests/esp32/run.mjs and tests/pico2/run.mjs, which say what differs:
//   node tests/CHIP/run.mjs COMPILER CASES [PART/PARTS]
// COMPILER: the native compiler of this host. CASES: made by node tests/armv7/prepare.mjs CASES.
// Every case program is compiled for this host and for the chip. All its inputs go to the chip's
// program as requests of one serial session, in tests/CHIP/chip.hlir, a model of the chip in Tessera;
// each answer must have the host program's exit status and output. Then the largest module that
// fits, every 16th arithmetic record and every 50th floating-point one. Each session also has a damaged
// request, one with a wrong length and one that is too long. PART/PARTS runs every PARTS-th program.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { request, answers, ready } from "../tools/esp32-serial.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// a module that writes over all its n cells, in steps, recurses to its limit, and sums
export const fullModule = (n, step) => `(module full (profile sh2) (entry main) (fuel 200000) (effects bounded_stream) (input 8) (output 8) (depth 60)
 (arena a ${n} (record (v u64)))
 (data d (hex "0102030405060708090a0b"))
 (fn down (params (k u64)) (locals (x u64) (y u64)) (returns u64)
  (block (assign x (mul k (u64 77777))) (assign y (bxor x (u64 255)))
   (if (lt (u64 0) k) (block (assign x (add x (call down (sub k (u64 1)))))) (block))
   (return (add x (mul y k)))))
 (fn main (params) (locals (i u64) (at u64) (s u64)) (returns u64)
  (block
   (for ${n} i (u64 0) (udiv (cap a) (u64 ${step})) (block (assign at (mul i (u64 ${step}))) (require (eq (get a v at) (u64 0)) 12) (put a v at (add i (cast u64 (get d byte (band i (u64 7))))))))
   (assign s (call down (u64 58)))
   (for 1000 i (sub (cap a) (u64 1000)) (cap a) (block (put a v i (add (get a v i) i)) (assign s (add (mul s (u64 3)) (bxor (get a v i) (get a v (sub (sub (cap a) (u64 1)) i)))))))
   (putword output byte (u64 0) s) (return (u64 8)))))
`;
// chip: target, name, cells (more than the largest module has), step (that module writes every step-th
// cell and the last 1000), and wrong(image, build): images the model must stop on, each
// [what, image, halt code]
export function firmware({ target, name: NAME, cells, step, wrong: wrongImages }) {
const [compiler, cases, part = "0/1"] = process.argv.slice(2);
if (!compiler || !cases) { console.error(`usage: node tests/${target}/run.mjs COMPILER CASES [PART/PARTS]`); process.exit(2); }
const [mine, parts] = part.split("/").map(Number);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), target + "-")), exe = process.platform === "win32" ? ".exe" : "";
const big = { maxBuffer: 1 << 28, windowsHide: true };
const run = (file, input) => { const r = spawnSync(file, [], { input, ...big }); if (r.error) throw r.error; return { status: r.status, out: r.stdout }; };
let bad = 0;
const fail = m => { bad++; if (bad <= 20) console.log("FAIL " + m); };
const build = (by, source, name) => {
  const r = run(by, source);
  if (r.status !== 0) return { refused: (r.status >>> 0) & 255 };
  const file = path.join(tmp, name);
  fs.writeFileSync(file, r.out, { mode: 0o755 });
  return { file, bytes: r.out };
};
const must = (r, what) => { if (r.refused) { console.log(`the compiler refused ${what}: ${r.refused}`); process.exit(1); } return r.file; };
const host = path.resolve(compiler);
const esp = must(build(host, fs.readFileSync(path.join(root, `source/${target}-growable-compiler-v1.hlir`)), "chipcc" + exe), `the ${NAME} compiler`);
const chip = must(build(host, fs.readFileSync(path.join(root, `tests/${target}/chip.hlir`)), "chip" + exe), "chip.hlir");

// one session on the model: the status of the model (8: more instructions than it can run), the
// instructions, what the program sent
function session(image, serial) {
  const h = Buffer.alloc(16);
  h.writeBigUInt64LE(BigInt(image.length)); h.writeBigUInt64LE(BigInt(serial.length), 8);
  const r = run(chip, Buffer.concat([h, image, serial]));
  return r.status !== 0 ? { stopped: r.status } : { steps: Number(r.out.readBigUInt64LE(0)), sent: r.out.subarray(8) };
}
let programs = 0, runs = 0, refusedBoth = 0, steps = 0;
const outside = [], small = [];
const files = [];
for (const d of fs.readdirSync(cases, { withFileTypes: true })) if (d.isDirectory())
  for (const f of fs.readdirSync(path.join(cases, d.name))) if (f.endsWith(".hlir")) files.push(path.join(cases, d.name, f));
files.sort();
files.forEach((file, index) => {
  if (index % parts !== mine) return;
  const source = fs.readFileSync(file), name = path.basename(file, ".hlir"), dir = path.dirname(file);
  if (/\(target /.test(source.toString("latin1"))) return;
  const a = build(host, source, name + exe), b = build(esp, source, name + ".bin");
  if (a.refused) { if (a.refused !== b.refused) fail(`${name}: refused ${a.refused} for the host, ${b.refused} for the ${NAME}`); else refusedBoth++; return; }
  if (b.refused === 22) { outside.push(name); return; }
  if (b.refused === 18) { small.push(name); return; }
  if (b.refused) { fail(`${name}: refused ${b.refused}`); return; }
  programs++;
  const limit = Number(/\(input (\d+)\)/.exec(source.toString("latin1"))[1]), output = Number(/\(output (\d+)\)/.exec(source.toString("latin1"))[1]);
  const inputs = fs.readdirSync(dir).filter(f => f.startsWith(name + ".") && f.endsWith(".in")).sort().map(f => fs.readFileSync(path.join(dir, f)));
  // want: status and output; the three wrong requests stand between the good ones
  const good = inputs.map(i => { const r = run(a.file, i); return { frame: request(i), status: r.status, out: r.status === 0 ? r.out : Buffer.alloc(0) }; });
  const damaged = request(Buffer.from([1, 2, 3])); damaged[13] ^= 4;
  const wrong = request(Buffer.alloc(0)).subarray(0, 12); wrong[8] ^= 1;
  const none = Buffer.alloc(0);
  const wants = [...good.slice(0, 1), { frame: damaged, status: 1, out: none }, { frame: wrong, status: 1, out: none },
    { frame: request(Buffer.alloc(limit + 1, 7)), status: 2, out: none }, ...good.slice(1), ...good.slice(0, 1)];
  // a few requests a session, fewer when the model cannot run so many instructions
  for (let i = 0, size = 6; i < wants.length;) {
    const some = wants.slice(i, i + size), r = session(b.bytes, Buffer.concat([Buffer.from("noise MOS"), ...some.map(w => w.frame)]));
    if (r.stopped === 8 && some.length > 1) { size = some.length >> 1; continue; }
    const first = i; i += some.length;
    if (r.stopped) { fail(`${name}: the model stopped with ${r.stopped}`); continue; }
    steps += r.steps;
    const hello = ready(r.sent), got = hello && answers(r.sent.subarray(hello.length));
    if (!hello || hello.input !== limit || hello.output !== output) { fail(`${name}: no start message`); continue; }
    if (!got || got.length !== some.length) { fail(`${name}: ${got ? got.length : "damaged"} answers for ${some.length} requests`); continue; }
    some.forEach((w, k) => { runs++; if (got[k].status !== w.status || !got[k].out.equals(w.out)) fail(`${name}, request ${first + k}: status ${got[k].status} and ${got[k].out.length} bytes, not ${w.status} and ${w.out.length}`); });
  }
});
if (mine === 0) { // the model itself must stop on wrong images
  const ok = build(esp, fs.readFileSync(path.join(root, "examples/02_bytes.hlir")), "m.bin").bytes;
  for (const [name, image, want] of wrongImages(ok)) {
    const r = session(image, Buffer.alloc(0));
    if (r.stopped !== want) fail(`the model on ${name}: ${r.stopped}, not ${want}`);
  }
}
if (mine === 1 % parts) { // the largest module that fits: it writes over all its cells, recurses to its limit, and sums
  let low = 1000, high = cells;
  if (build(esp, fullModule(low, step), "x.bin").refused || build(esp, fullModule(high, step), "x.bin").refused !== 18) fail("the memory limit is not where it should be");
  while (high - low > 1) { const n = (low + high) >> 1, b = build(esp, fullModule(n, step), "x.bin"); if (b.refused && b.refused !== 18) fail("memory: refused " + b.refused); if (b.refused) high = n; else low = n; }
  const a = run(build(host, fullModule(low, step), "full" + exe).file, Buffer.alloc(0));
  const r = session(build(esp, fullModule(low, step), "full.bin").bytes, Buffer.concat([request(Buffer.alloc(0)), request(Buffer.alloc(0))]));
  const got = r.stopped ? [] : answers(r.sent);
  if (a.status !== 0 || got.length !== 2 || got.some(g => g.status !== 0 || !g.out.equals(a.out))) fail(`the largest module, ${low} cells: ${r.stopped ?? got.map(g => g.status)}`);
  else { runs += 2; console.log(`the largest module: ${low} cells of 8 bytes and 60 calls deep`); }
}
{ // the arithmetic records, every 16th: the same exit status and bytes
  const source = fs.readFileSync(path.join(cases, "../arith/arith.hlir")), records = fs.readFileSync(path.join(cases, "../arith/arith.records"));
  const a = build(host, source, "arith" + exe).file, b = build(esp, source, "arith.bin").bytes, list = [];
  for (let i = 16 * mine; (i + 1) * 17 <= records.length; i += 16 * parts) list.push(records.subarray(i * 17, i * 17 + 17));
  for (let i = 0; i < list.length; i += 250) {
    const some = list.slice(i, i + 250), r = session(b, Buffer.concat(some.map(request))), got = r.stopped ? [] : answers(r.sent);
    if (got.length !== some.length) { fail(`arithmetic: ${r.stopped ?? got.length}`); continue; }
    steps += r.steps;
    some.forEach((x, k) => { const w = run(a, x); runs++; if (got[k].status !== w.status || (w.status === 0 && !got[k].out.equals(w.out))) fail(`arithmetic record ${x.toString("hex")}: ${got[k].status}, not ${w.status}`); });
  }
}
{ // the floating-point records, every 50th, 20 to a request: the results of the host's processor
  const source = Buffer.from(fs.readFileSync(path.join(cases, "../float/float.hlir"), "latin1").replace("(input 2000000) (output 1000000)", "(input 500) (output 200)"));
  const records = fs.readFileSync(path.join(cases, "../float/float.records")), a = build(host, source, "float" + exe).file, b = build(esp, source, "float.bin").bytes, list = [];
  for (let i = 50 * mine; (i + 1) * 25 <= records.length; i += 50 * parts) list.push(records.subarray(i * 25, i * 25 + 25));
  const requests = []; for (let i = 0; i < list.length; i += 20) requests.push(Buffer.concat(list.slice(i, i + 20)));
  for (let i = 0; i < requests.length; i += 10) {
    const some = requests.slice(i, i + 10), r = session(b, Buffer.concat(some.map(request))), got = r.stopped ? [] : answers(r.sent);
    if (got.length !== some.length) { fail(`floating point: ${r.stopped ?? got.length}`); continue; }
    steps += r.steps;
    some.forEach((x, k) => { const w = run(a, x); runs++; if (w.status !== 0 || got[k].status !== 0 || !got[k].out.equals(w.out)) fail(`floating-point request ${i + k}: ${got[k].status}`); });
  }
  console.log(`floating point: ${list.length} records on the chip`);
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`${NAME}: ${programs} programs, ${runs} requests, ${steps} instructions, refused by both ${refusedBoth}, not in the target ${outside.length} (${outside.join(" ")}), too large for the chip ${small.length} (${small.join(" ")}), failures ${bad}`);
process.exit(bad || !programs ? 1 : 0);
}
