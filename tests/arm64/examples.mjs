// On an ARM64 Linux computer, with the native compiler in build/: every example is compiled for it and
// gives the output or halt code recorded in examples/EXPECTED.json. With a folder FLOAT made by
// tests/arm64/run.sh on x86-64 (work-arm64-linux/float), the floating-point records too: this
// processor gives the bits the x86-64 program gave.
//   node tests/arm64/examples.mjs [FLOAT]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."), compiler = path.join(root, "build/mosaic-compiler-linux");
if (process.platform !== "linux" || process.arch !== "arm64") { console.error("this test runs on ARM64 Linux"); process.exit(2); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arm64-")), run = (f, input, cwd = root) => spawnSync(f, [], {input, cwd, maxBuffer: 1 << 26});
let runs = 0, bad = 0; const fail = m => { bad++; console.log("FAIL " + m); };
for (const e of JSON.parse(fs.readFileSync(path.join(root, "examples/EXPECTED.json"), "utf8")).examples) {
  const built = run(compiler, fs.readFileSync(path.join(root, "examples", e.file)));
  if (built.status !== 0) { fail(`${e.file}: refused, ${built.status}`); continue; }
  const program = path.join(dir, e.file); fs.writeFileSync(program, built.stdout, {mode: 0o755});
  for (const c of e.cases) {
    const r = run(program, Buffer.from(c.input || "", "hex")), want = c.native_standalone_exit ?? c.halt ?? 0; runs++;
    if (r.status !== want || (!want && r.stdout.toString("hex") !== c.output)) fail(`${e.file}, ${c.what}: exit ${r.status}, not ${want}, or another output`);
  }
}
if (process.argv[2]) {
  const float = path.resolve(process.argv[2]); let parts = 0, program = run(compiler, fs.readFileSync(path.join(float, "float.hlir"))).stdout;
  const file = path.join(dir, "float"); fs.writeFileSync(file, program, {mode: 0o755});
  for (const f of fs.readdirSync(float).filter(f => /^part\.\d+$/.test(f))) {
    const r = run(file, fs.readFileSync(path.join(float, f))); parts++;
    if (r.status !== 0 || !r.stdout.equals(fs.readFileSync(path.join(float, f + ".x")))) fail(`floating point, ${f}: other bits`);
  }
  if (!parts) fail("no floating-point records"); console.log(`floating point: ${parts} parts`);
}
fs.rmSync(dir, {recursive: true});
console.log(`examples on ${os.cpus()[0]?.model || "ARM64"}: ${runs} runs, ${bad} failures`);
process.exit(bad ? 1 : 0);
