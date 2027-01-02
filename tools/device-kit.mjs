// Makes a folder that checks a target of the compiler on a real device (DEVICE-CHECK.md):
//   node tools/device-kit.mjs --target TARGET -o FOLDER [--engine hosted|native] [--compiler PATH]
// TARGET: arm64-linux arm64-object arm64-android armv7-linux riscv64-linux riscv32-linux xtensa-linux
//         esp32 pico2
// The programs are compiled here for the target and for this computer, Windows or Linux on x64. This computer
// runs its own, and the exit codes and outputs go into the folder. There, check.sh (on the device) or
// board.mjs (on a computer with the board on a serial port) repeats every run and compares. The same
// revision gives the same folder, byte for byte, on every computer; the kit number printed here is the
// SHA-256 of its list of files, and the device's result.txt names it.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {compilerEngine} from "./compiler-engine.mjs";
import {link} from "../tests/arm64/objlink.mjs";
import {loader} from "../tests/device/loader.mjs";
import {fullModule} from "../tests/firmware.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LINUX = ["arm64-linux", "armv7-linux", "riscv64-linux", "riscv32-linux", "xtensa-linux"], BOARDS = {esp32: {cells: 41000, step: 8}, pico2: {cells: 66000, step: 64}};
const opt = {"--engine": "hosted"}, args = process.argv.slice(2);
for (let i = 0; i < args.length; i += 2) opt[args[i]] = args[i + 1];
const target = opt["--target"], out = opt["-o"] && path.resolve(opt["-o"]), board = BOARDS[target];
if (args.length % 2 || !out || !(board || LINUX.includes(target) || ["arm64-object", "arm64-android"].includes(target)) || !["hosted", "native"].includes(opt["--engine"]) ||
    Object.keys(opt).some(k => !["--target", "-o", "--engine", "--compiler"].includes(k))) {
  console.error(`usage: node tools/device-kit.mjs --target ${[...LINUX, "arm64-object", "arm64-android", ...Object.keys(BOARDS)].join("|")} -o FOLDER [--engine hosted|native] [--compiler PATH]`);
  process.exit(2);
}
const windows = process.platform === "win32";
if (process.arch !== "x64" || !(windows || process.platform === "linux")) { console.error("device-kit: the results to compare with come from x64: use Windows or Linux on x64"); process.exit(2); }
if (fs.existsSync(out) && fs.readdirSync(out).length) { console.error(`device-kit: ${out} is not empty`); process.exit(2); }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "device-kit-")), sha = b => crypto.createHash("sha256").update(b).digest("hex");
const here = compilerEngine(root, windows ? "win64" : "linux", opt["--engine"], opt["--compiler"] ?? null), there = compilerEngine(root, target, opt["--engine"], opt["--compiler"] ?? null);
process.on("exit", () => { here.dispose(); there.dispose(); fs.rmSync(tmp, {recursive: true, force: true}); });
const text = f => fs.readFileSync(f, "latin1").replaceAll("\r\n", "\n"), swap = (s, from, to) => { if (s.split(from).length !== 2) throw new Error("not once in the program: " + from); return s.replace(from, () => to); };
const write = (name, bytes) => { const f = path.join(out, name); fs.mkdirSync(path.dirname(f), {recursive: true}); fs.writeFileSync(f, bytes); };
const work = path.join(tmp, "work"); fs.mkdirSync(path.join(work, "tests"), {recursive: true});
fs.copyFileSync(path.join(root, "tests/system-file-data.txt"), path.join(work, "tests/system-file-data.txt"));

// both: a program for this computer and for the target, or null when neither or not the target takes it
function both(name, source) {
  const a = here.run(Buffer.from(source, "latin1")), b = there.run(Buffer.from(source, "latin1"));
  if (b.halt === 22 || (board && b.halt === 18)) return null;
  if (a.halt !== b.halt) throw new Error(`${name}: refused with ${a.halt} here and with ${b.halt} for ${target}`);
  if (a.halt) return null;
  const file = path.join(tmp, name + (windows ? ".exe" : "")); fs.writeFileSync(file, a.output, {mode: 0o755});
  return {file, bytes: Buffer.from(b.output)};
}
function reference(file, input, args = []) {
  const r = spawnSync(file, args, {input, cwd: work, maxBuffer: 1 << 28, windowsHide: true});
  if (r.error || r.status === null || r.stderr.length) throw new Error(`${path.basename(file)} did not run here: ${r.error?.message ?? r.signal ?? r.stderr}`);
  return {status: r.status, out: r.stdout};
}

// the cases of the cross-target tests
const made = spawnSync(process.execPath, [path.join(root, "tests/armv7/prepare.mjs"), path.join(tmp, "cases")], {encoding: "utf8"});
if (made.status) throw new Error("prepare.mjs: " + made.stderr);
const C = path.join(tmp, "cases"), pieces = (b, size) => Array.from({length: Math.ceil(b.length / size)}, (_, i) => b.subarray(size * i, size * (i + 1)));
// the arithmetic program for many records in one run, for those that do not halt
const one = text(path.join(C, "arith/arith.hlir")), many = (input, output) => swap(swap(swap(swap(swap(swap(swap(one, "(fuel 100000)", "(fuel 150000000)"), "(input 17) (output 8)", `(input ${input}) (output ${output})`),
  "(fn main (params)", "(fn single (params (at u64) (to u64))"), "   (require (eq (len input) (u64 17)) 13)\n", ""), "(get input byte (u64 0))", "(get input byte at)"),
  "(call rd (u64 1))", "(call rd (add at (u64 1)))"), "(call rd (u64 9))", "(call rd (add at (u64 9)))").replace("(put output byte i ", "(put output byte (add to i) ").replace(/\)\s*$/, `
 (fn main (params) (locals (at u64) (to u64) (z u64)) (returns u64)
  (block
   (while ${Math.ceil(input / 17)} (lt at (len input)) (block
    (assign z (call single at to)) (assign at (add at (u64 17))) (assign to (add to (u64 8)))))
   (return to))))
`);
const float = (input, output) => swap(text(path.join(C, "float/float.hlir")), "(input 2000000) (output 1000000)", `(input ${input}) (output ${output})`);
const arithmetic = pieces(fs.readFileSync(path.join(C, "arith/arith.records")), 17), floats = fs.readFileSync(path.join(C, "float/float.records"));
// Which records halt (5 a result that does not fit, 6 a division by zero, 7 a shift too wide): worked out
// here; the run of the others below must complete, and each halting one that is used is run alone.
const halts = new Map(), good = [], single = both("arith", one);
for (const r of arithmetic) {
  const type = Math.floor(r[0] / 20), op = r[0] % 20, bits = [8, 32, 64, 32, 64][type], signed = type > 2, as = v => signed ? BigInt.asIntN(bits, v) : BigInt.asUintN(bits, v);
  let halt = 0;
  if (type < 5) {
    const a = as(r.readBigUInt64LE(1)), b = as(r.readBigUInt64LE(9)), exact = op === 3 ? a + b : op === 4 ? a - b : op === 5 ? a * b : op === 13 && b ? a / b : 0n;
    halt = op === 13 || op === 14 ? b === 0n ? 6 : 0 : op === 10 || op === 15 ? BigInt.asUintN(64, b) >= BigInt(bits) ? 7 : 0 : 0;
    if (!halt && exact !== as(exact)) halt = 5;
  }
  if (!halt) good.push(r); else { const key = `${r[0]} ${halt}`; if (!halts.has(key)) halts.set(key, []); halts.get(key).push(r); }
}
const halting = [...halts.values()].flatMap(l => l.slice(0, board ? 1 : 2));

fs.mkdirSync(out, {recursive: true});
const revision = /^## (r\d+)/m.exec(fs.readFileSync(path.join(root, "CHANGELOG.md"), "utf8"))[1];
const folders = [...fs.readdirSync(path.join(C, "cases")).sort().map(d => path.join(C, "cases", d)), path.join(C, "arm64/cases")];
const programs = folders.flatMap(d => fs.readdirSync(d).filter(f => f.endsWith(".hlir")).sort().map(f => {
  const name = f.slice(0, -5), inputs = fs.readdirSync(d).filter(i => i.startsWith(name + ".") && i.endsWith(".in")).sort((a, b) => a.length - b.length || (a < b ? -1 : 1)).map(i => fs.readFileSync(path.join(d, i)));
  return {name, source: text(path.join(d, f)), inputs: inputs.length ? inputs : [Buffer.alloc(0)]};
})).filter(p => !/\(target /.test(p.source));
let count = 0;
if (!board) {
  const lines = [], known = new Map(), names = new Map();
  const input = b => { const h = sha(b); if (!known.has(h)) { known.set(h, `${known.size}.in`); write("inputs/" + known.get(h), b); } return known.get(h); };
  const put = (name, bytes) => {
    if (names.has(name)) { if (!names.get(name).equals(bytes)) throw new Error("two programs " + name); return; }
    names.set(name, bytes); write(target === "arm64-android" ? `programs/${name}/libmosaiccompiler.so` : `programs/${name}`, target === "arm64-object" ? link(bytes, name === "hosted" ? ["host"] : []) : bytes);
  };
  const line = (...l) => { lines.push(l.join(" ")); count++; };
  // one run; on Android both ways into a library
  const run = (group, name, p, bytes, args = []) => {
    const r = reference(p.file, bytes, args); put(name, p.bytes);
    for (const [g, how, file] of target === "arm64-android" ? [[group, "load", name], [group + "-as-a-program", "run", name + "/libmosaiccompiler.so"]] : [[group, "run", name]])
      line(g, how, file, input(bytes), r.status, sha(r.out), ...args);
  };
  for (const p of programs) { const b = both(p.name, p.source); if (b) for (const i of p.inputs) run("cases", p.name, b, i); }
  const records = both("arithmetic", many(17 * 40000, 8 * 40000)); run("arithmetic", "arithmetic", records, Buffer.concat(good));
  for (const r of halting) run("arithmetic-halts", "arith", single, r);
  const f = both("float", float(2000000, 1000000)); for (const p of pieces(floats, 1000000)) run("floating-point", "float", f, p);
  // the compiler for the target, run there on its own source: what the one here gives
  const own = Buffer.from(text(path.join(root, `source/${target.replace(/^(armv7|riscv32|riscv64|xtensa)-linux$/, "$1")}-growable-compiler-v1.hlir`)), "latin1"), compiler = target === "arm64-object" ? {halt: 22} : there.run(own);
  if (!compiler.halt) {
    const itself = Buffer.from(compiler.output); put("compiler", itself);
    for (const [g, how, file] of target === "arm64-android" ? [["compiler", "load", "compiler"], ["compiler-as-a-program", "run", "compiler/libmosaiccompiler.so"]] : [["compiler", "run", "compiler"]]) {
      line(g, how, file, input(own), 0, sha(itself)); line(g, LINUX.includes(target) ? "refuse" : how, file, input(Buffer.from("(module x (oops")), here.run(Buffer.from("(module x (oops")).halt, sha(Buffer.alloc(0)));
    }
  } else if (compiler.halt !== 22) throw new Error("the compiler does not compile itself: " + compiler.halt);
  if (LINUX.includes(target)) {
    const S = path.join(C, "system"), none = Buffer.alloc(0), system = (name, args = [], bytes = none) => { const p = both(name, text(path.join(S, name + ".hlir"))); if (p) run("system", name, p, bytes, args); return p; };
    system("system_console", [], Buffer.from("J")); system("system_console"); system("system_file"); system("system_args", ["one"]); system("system_args");
    system("system_save", ["saved"]); system("system_save"); system("probe", ["echo"], fs.readFileSync(path.join(S, "probe.hlir")).subarray(0, 2501));
    system("probe", ["args", "b", "c".repeat(39)]); system("probe", ["open"]); system("probe"); system("probe", ["read", "tests/system-file-data.txt"]); system("probe", ["read", "absent"]);
    if (system("probe", ["write", "new"])) for (const f of ["saved", "new"]) line("system", "file", f, "-", 0, sha(fs.readFileSync(path.join(work, f))));
  }
  if (target === "arm64-object") { // the arguments a routine must accept or refuse
    const object = Buffer.from(there.run(Buffer.from(text(path.join(C, "object/display.hlir")), "latin1")).output), row = input(fs.readFileSync(path.join(C, "object/display.in"))), pixels = sha(fs.readFileSync(path.join(C, "object/display.out")));
    text(path.join(C, "object/arguments.txt")).trimEnd().split("\n").forEach((l, i) => {
      const [code, ...change] = l.trim().split(" ").filter(Boolean); write(`programs/arguments${i}`, link(object, change)); line("arguments", "run", `arguments${i}`, row, code, code === "0" ? pixels : sha(Buffer.alloc(0)));
    });
    const hosted = Buffer.from(there.run(Buffer.from(text(path.join(C, "object/host.hlir")), "latin1")).output), b = v => { const x = Buffer.alloc(8); x.writeBigUInt64LE(v); return x; }; put("hosted", hosted);
    line("host-call", "run", "hosted", input(b(21n)), 0, sha(b(42n)));
  }
  if (target === "arm64-android") write("programs/loader", loader("/system/bin/linker64"));
  write("inputs/system-file-data.txt", text(path.join(root, "tests/system-file-data.txt")));
  // group by group, so that the result counts each part once
  const order = [...new Set(lines.map(l => l.split(" ")[0]))]; write("RUNS", order.flatMap(g => lines.filter(l => l.startsWith(g + " "))).join("\n") + "\n");
  write("COUNT", count + "\n"); write("check.sh", text(path.join(root, "tests/device/check.sh")));
} else {
  const images = [], add = (name, source, inputs) => {
    const p = both(name, source); if (!p) throw new Error(`${name} does not fit the ${target}`);
    const file = name + (target === "pico2" ? ".uf2" : ".bin"); write("images/" + file, p.bytes);
    const runs = inputs.map(i => { const r = reference(p.file, i); return [i.toString("base64"), r.status, (r.status ? Buffer.alloc(0) : r.out).toString("base64")]; });
    images.push({name, file: "images/" + file, input: Number(/\(input (\d+)\)/.exec(source)[1]), output: Number(/\(output (\d+)\)/.exec(source)[1]), runs}); count += runs.length;
  };
  const router = programs.find(p => p.name === "observe1"); add("observe1", router.source, router.inputs.filter((_, i) => i % 8 === 0 || i >= 288));
  add("arithmetic", many(1700, 800), pieces(Buffer.concat(good), 1700)); add("arith", one, halting);
  add("float", float(500, 200), pieces(Buffer.concat(pieces(floats, 25).filter((_, i) => i % 50 === 0)), 500));
  let low = 1000, high = board.cells; const fits = n => there.run(Buffer.from(fullModule(n, board.step))).halt === 0;
  if (!fits(low) || fits(high)) throw new Error("the memory limit is not where it should be");
  while (high - low > 1) { const n = (low + high) >> 1; if (fits(n)) low = n; else high = n; }
  add("full", fullModule(low, board.step), [Buffer.alloc(0), Buffer.alloc(0)]);
  write("cases.json", JSON.stringify({target, images}, null, 1) + "\n");
  for (const [from, to] of [["tests/device/board.mjs", "board.mjs"], ["tools/esp32-serial.mjs", "esp32-serial.mjs"]]) write(to, text(path.join(root, from)));
}
write("KIT", `target ${target}\nrevision ${revision}\n`);
const files = []; (function walk(d) { for (const f of fs.readdirSync(path.join(out, d))) { const n = d + f; if (fs.statSync(path.join(out, n)).isDirectory()) walk(n + "/"); else files.push(n); } })("");
const sums = files.sort().map(f => `${sha(fs.readFileSync(path.join(out, f)))}  ${f}\n`).join(""); write("SHA256SUMS", sums);
console.log(`${target}, ${revision}: ${count} runs, ${files.length + 1} files in ${out}\nkit ${sha(sums)}`);
