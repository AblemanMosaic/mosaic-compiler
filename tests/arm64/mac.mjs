// On a Mac with Apple silicon, with the compiler in build/mosaic-compiler-macos: what the x86-64
// programs did in tests/arm64/run.sh, done again here by macOS programs.
//   node tests/arm64/mac.mjs OUT      OUT of run.sh on Linux: cases, arm64/cases, system, results-macos,
//                                     system-macos and work-arm64-macos/float (the CI job carries them over)
// Each program is compiled by the compiler running here; macOS loads it, so its format, its signature
// and the calls of libSystem are tested too. Output, exit code and written files must be equal.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."), compiler = path.join(root, "build/mosaic-compiler-macos");
if (process.platform !== "darwin" || process.arch !== "arm64") { console.error("this test runs on a Mac with Apple silicon"); process.exit(2); }
const out = path.resolve(process.argv[2]), dir = fs.mkdtempSync(path.join(os.tmpdir(), "mosaic-")), built = new Map();
let bad = 0; const fail = m => { if (++bad <= 20) console.log("FAIL " + m); };
const run = (f, args, input, cwd = dir) => spawnSync(f, args, {input, cwd, maxBuffer: 1 << 27, timeout: 120000});
function program(source) {
  if (built.has(source)) return built.get(source);
  const r = run(compiler, [], fs.readFileSync(source)), file = path.join(dir, path.basename(source, ".hlir"));
  if (r.status !== 0) { fail(`${source}: refused, ${r.status} ${r.signal ?? ""}`); built.set(source, null); return null; }
  fs.writeFileSync(file, r.stdout, {mode: 0o755}); built.set(source, file);
  const s = spawnSync("codesign", ["--verify", "--strict", file], {encoding: "utf8"}); if (s.status !== 0) fail(`${path.basename(file)}: codesign: ${s.stderr}`);
  return file;
}
const folders = [...fs.readdirSync(path.join(out, "cases")).map(d => path.join(out, "cases", d)), path.join(out, "arm64/cases")];
const source = name => folders.map(d => path.join(d, name + ".hlir")).find(f => fs.existsSync(f));
const lines = f => fs.readFileSync(path.join(out, f), "latin1").split("\n").filter(Boolean);
// the case programs: PROGRAM INPUT EXIT OUTPUT
let runs = 0;
for (const l of lines("results-macos")) {
  const [p, input, exit, bytes = ""] = l.split(" "), from = source(path.basename(p, ".arm")), file = program(from); if (!file) continue;
  const r = run(file, [], input === "/dev/null" ? "" : fs.readFileSync(path.join(path.dirname(from), path.basename(input)))); runs++;
  if (r.status !== Number(exit) || r.stdout.toString("hex") !== bytes || r.stderr.length) fail(`${path.basename(input)} of ${path.basename(file)}: exit ${r.status} ${r.signal ?? ""}, not ${exit}, or another output`);
}
console.log(`case programs: ${built.size} programs, ${runs} runs`); if (!runs) fail("no case was run");
// the system programs, in the order of system.sh, in one folder: PROGRAM INPUT EXIT OUTPUT ARGUMENTS, in hex
const work = path.join(dir, "work"), system = path.join(out, "system"); fs.mkdirSync(path.join(work, "tests"), {recursive: true}); fs.mkdirSync(path.join(work, "dir"));
fs.copyFileSync(path.join(system, "system-file-data.txt"), path.join(work, "tests/system-file-data.txt"));
for (const [f, text] of [["short", "short"], ["long", "z".repeat(5000)], ["empty", ""], ["closed", "x"]]) fs.writeFileSync(path.join(work, f), text);
fs.chmodSync(path.join(work, "closed"), 0); let calls = 0;
const files = new Map(), bytes = h => Buffer.from(h === "-" ? "" : h, "hex");
for (const l of lines("system-macos")) {
  const [p, input, exit, want, ...args] = l.split(" "); if (p === "file") { files.set(bytes(input).toString(), exit); continue; }
  const file = program(path.join(system, p + ".hlir")); if (!file) continue;
  const r = run(file, args.map(a => bytes(a).toString()), bytes(input), work); calls++;
  if (r.status !== Number(exit) || !r.stdout.equals(bytes(want))) fail(`${p} ${args.map(a => bytes(a).toString().slice(0, 30))}: exit ${r.status} ${r.signal ?? ""}, not ${exit}, or another output`);
}
fs.chmodSync(path.join(work, "closed"), 0o600);
const found = fs.readdirSync(work, {recursive: true}).map(String).filter(f => fs.statSync(path.join(work, f)).isFile());
if (found.length !== files.size) fail(`${found.length} files, not ${files.size}`);
for (const f of found) if (crypto.createHash("sha256").update(fs.readFileSync(path.join(work, f))).digest("hex") !== files.get(f)) fail("the file " + f);
const now = () => Number(spawnSync("python3", ["-c", "import time; print(time.clock_gettime_ns(time.CLOCK_MONOTONIC) // 1000000)"], {encoding: "utf8"}).stdout);
{ const file = program(path.join(system, "system_clock.hlir")), a = now(), o = run(file, [], "").stdout, b = now(), v = Number(o.readBigUInt64LE(5)); if (!(a > 0 && a <= v && v <= b)) fail(`clock_ms gave ${v}, not between ${a} and ${b}`); }
console.log(`system programs: ${calls} runs, ${files.size} files and the clock`); if (!calls) fail("no system program was run");
// the floating-point records
const float = path.join(out, "work-arm64-macos/float"); let parts = 0;
for (const f of fs.readdirSync(float).filter(f => /^part\.\d+$/.test(f))) {
  const r = run(program(path.join(float, "float.hlir")), [], fs.readFileSync(path.join(float, f))); parts++;
  if (r.status !== 0 || !r.stdout.equals(fs.readFileSync(path.join(float, f + ".x")))) fail(`floating point, ${f}: other bits`);
}
console.log(`floating point: ${parts} parts`); if (!parts) fail("no floating-point records");
fs.rmSync(dir, {recursive: true});
console.log(`macOS ${os.release()}, ${os.cpus()[0]?.model}: ${bad} failures`);
process.exit(bad ? 1 : 0);
