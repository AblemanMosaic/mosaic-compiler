// On a Mac with Apple silicon or a Windows computer, with the compiler in build: what the x86-64 programs
// did in tests/arm64/run.sh, done again here by programs of this system.
//   node tests/arm64/replay.mjs OUT [COMPILER]
// OUT of run.sh on Linux: cases, arm64/cases, system, results-TARGET, system-TARGET and
// work-arm64-TARGET/float, TARGET macos or windows (the CI jobs carry them over). COMPILER: build/mosaic-compiler-macos
// or build/mosaic-compiler.exe. (To try this script on an x64 computer, name the x64 Windows compiler.
// Two runs of probe differ there: its arg_read leaves other bytes behind when an argument does not fit.)
// Each program is compiled by the compiler running here; the system itself loads it, so its format, a
// Mac's signature and the calls of the system's libraries are tested too. Output, exit code and written
// files must be equal.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."), windows = process.platform === "win32", target = windows ? "windows" : "macos";
if (!windows && (process.platform !== "darwin" || process.arch !== "arm64")) { console.error("this test runs on a Mac with Apple silicon or on Windows"); process.exit(2); }
const compiler = path.resolve(process.argv[3] ?? path.join(root, windows ? "build/mosaic-compiler.exe" : "build/mosaic-compiler-macos"));
const out = path.resolve(process.argv[2]), dir = fs.mkdtempSync(path.join(os.tmpdir(), "mosaic-")), built = new Map();
let bad = 0; const fail = m => { if (++bad <= 20) console.log("FAIL " + m); };
const run = (f, args, input, cwd = dir) => spawnSync(f, args, {input, cwd, maxBuffer: 1 << 27, timeout: 120000});
function program(source) {
  if (built.has(source)) return built.get(source);
  const r = run(compiler, [], fs.readFileSync(source)), file = path.join(dir, path.basename(source, ".hlir") + (windows ? ".exe" : ""));
  if (r.status !== 0) { fail(`${source}: refused, ${r.status} ${r.signal ?? ""}`); built.set(source, null); return null; }
  fs.writeFileSync(file, r.stdout, {mode: 0o755}); built.set(source, file);
  if (windows) return file;
  const s = spawnSync("codesign", ["--verify", "--strict", file], {encoding: "utf8"}); if (s.status !== 0) fail(`${path.basename(file)}: codesign: ${s.stderr}`);
  return file;
}
const folders = [...fs.readdirSync(path.join(out, "cases")).map(d => path.join(out, "cases", d)), path.join(out, "arm64/cases")];
const source = name => folders.map(d => path.join(d, name + ".hlir")).find(f => fs.existsSync(f));
const lines = f => fs.readFileSync(path.join(out, f), "latin1").split("\n").filter(Boolean);
// the case programs: PROGRAM INPUT EXIT OUTPUT
let runs = 0;
for (const l of lines("results-" + target)) {
  const [p, input, exit, bytes = ""] = l.split(" "), from = source(path.basename(p, ".arm")), file = program(from); if (!file) continue;
  const r = run(file, [], input === "/dev/null" ? "" : fs.readFileSync(path.join(path.dirname(from), path.basename(input))), root); runs++;   // from the root, as there: an example reads a file
  if (r.status !== Number(exit) || r.stdout.toString("hex") !== bytes || r.stderr.length) fail(`${path.basename(input)} of ${path.basename(file)}: exit ${r.status} ${r.signal ?? ""}, not ${exit}, or another output`);
}
console.log(`case programs: ${built.size} programs, ${runs} runs`); if (!runs) fail("no case was run");
// the system programs, in the order of system.sh, in one folder: PROGRAM INPUT EXIT OUTPUT ARGUMENTS, in hex
const work = path.join(dir, "work"), system = path.join(out, "system"); fs.mkdirSync(path.join(work, "tests"), {recursive: true}); fs.mkdirSync(path.join(work, "dir"));
fs.copyFileSync(path.join(system, "system-file-data.txt"), path.join(work, "tests/system-file-data.txt"));
for (const [f, text] of [["short", "short"], ["long", "z".repeat(5000)], ["empty", ""], ["closed", "x"]]) fs.writeFileSync(path.join(work, f), text);
fs.chmodSync(path.join(work, "closed"), 0); let calls = 0;
const files = new Map(), bytes = h => Buffer.from(h === "-" ? "" : h, "hex");
for (const l of lines("system-" + target)) {
  const [p, input, exit, want, ...args] = l.split(" "); if (p === "file") { files.set(bytes(input).toString(), exit); continue; }
  const file = program(path.join(system, p + ".hlir")); if (!file) continue;
  if (windows && args.some(a => bytes(a).toString() === "closed")) continue;   // Windows has no file that its owner may not read
  const r = run(file, args.map(a => bytes(a).toString()), bytes(input), work); calls++;
  if (r.status !== Number(exit) || !r.stdout.equals(bytes(want))) fail(`${p} ${args.map(a => bytes(a).toString().slice(0, 30))}: exit ${r.status} ${r.signal ?? ""}, not ${exit}, or another output`);
}
fs.chmodSync(path.join(work, "closed"), 0o600);
const found = fs.readdirSync(work, {recursive: true}).map(f => String(f).replaceAll("\\", "/")).filter(f => fs.statSync(path.join(work, f)).isFile());
if (found.length !== files.size) fail(`${found.length} files, not ${files.size}`);
for (const f of found) if (crypto.createHash("sha256").update(fs.readFileSync(path.join(work, f))).digest("hex") !== files.get(f)) fail("the file " + f);
// the clock: between two readings of it; on Windows, where nothing else reads it so finely, near the time since the start
const now = () => Number(spawnSync("python3", ["-c", "import time; print(time.clock_gettime_ns(time.CLOCK_MONOTONIC) // 1000000)"], {encoding: "utf8"}).stdout);
{ const file = program(path.join(system, "system_clock.hlir")), up = d => os.uptime() * 1000 + d, a = windows ? up(-2000) : now(), o = run(file, [], "").stdout, b = windows ? up(2000) : now(), v = Number(o.readBigUInt64LE(5)); if (!(a > 0 && a <= v && v <= b)) fail(`clock_ms gave ${v}, not between ${a} and ${b}`); }
console.log(`system programs: ${calls} runs, ${files.size} files and the clock`); if (!calls) fail("no system program was run");
// the floating-point records
const float = path.join(out, `work-arm64-${target}/float`); let parts = 0;
for (const f of fs.readdirSync(float).filter(f => /^part\.\d+$/.test(f))) {
  const r = run(program(path.join(float, "float.hlir")), [], fs.readFileSync(path.join(float, f))); parts++;
  if (r.status !== 0 || !r.stdout.equals(fs.readFileSync(path.join(float, f + ".x")))) fail(`floating point, ${f}: other bits`);
}
console.log(`floating point: ${parts} parts`); if (!parts) fail("no floating-point records");
fs.rmSync(dir, {recursive: true});
console.log(`${windows ? "Windows" : "macOS"} ${os.release()}, ${os.cpus()[0]?.model}: ${bad} failures`);
process.exit(bad ? 1 : 0);
