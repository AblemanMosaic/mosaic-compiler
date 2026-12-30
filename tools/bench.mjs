// Reproducible small-program compilation and execution measurements.
// node tools/bench.mjs [--iterations N] [--native-compiler PATH]
// One JSON object on stdout. Timings are observations, not pass thresholds.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {performance} from "node:perf_hooks";
import {wasmCompiler, compileWith, SOURCE} from "./bootstrap.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const W = createRequire(import.meta.url)(path.join(root, "wasm/sh2-wasm-f64-strict.js"));
const fixture = "examples/06_loops.hlir";
const source = fs.readFileSync(path.join(root, fixture));
const input = Buffer.from([1, 2, 3, 0]);
const digest = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const samples = (count, fn) => {
  const values = [];
  let result;
  for (let i = 0; i < count; i++) {
    const start = performance.now();
    result = fn();
    values.push(Number((performance.now() - start).toFixed(3)));
  }
  return {values, result};
};
const summary = values => {
  const sorted = [...values].sort((a, b) => a - b);
  return {median_ms: sorted[Math.floor(sorted.length / 2)], min_ms: sorted[0],
    max_ms: sorted[sorted.length - 1]};
};
const fail = message => { throw new Error(message); };

let iterations = 5, nativeCompiler;
for (let i = 2; i < process.argv.length; i++) {
  const option = process.argv[i];
  if (option === "--iterations" && i + 1 < process.argv.length) {
    iterations = Number(process.argv[++i]);
    if (!Number.isInteger(iterations) || iterations < 1 || iterations > 30) fail("iterations must be 1..30");
  } else if (option === "--native-compiler" && i + 1 < process.argv.length) {
    nativeCompiler = path.resolve(process.argv[++i]);
  } else fail(`unknown option ${option}`);
}

const bootstrap = samples(1, () => wasmCompiler(root, SOURCE));
const compiler = bootstrap.result;
const targetCompile = samples(iterations, () => W.compile(source.toString("ascii")));
const strict = targetCompile.result;
const hostedCompile = samples(iterations, () => compileWith(compiler,
  Buffer.concat([Buffer.from("(target wasm)\n"), source])));
const hosted = hostedCompile.result;
if (hosted.halt || !Buffer.from(hosted.output).equals(Buffer.from(strict.bytes)))
  fail("hosted compiler and strict JavaScript target disagree on fixture bytes");
const wasmRun = samples(iterations, () => W.instantiate(strict).run(input));
const wasmResult = wasmRun.result;
if (wasmResult.halt) fail(`WebAssembly fixture halted ${wasmResult.halt}`);

const report = {schema: "mosaic.benchmark.v1", node: process.version, platform: process.platform,
  arch: process.arch, cpu_count: os.availableParallelism(), cpu_model: os.cpus()[0]?.model,
  compiler_source_sha256: digest(fs.readFileSync(path.join(root, SOURCE))), iterations,
  fixture: {path: fixture, source_sha256: digest(source), input_hex: input.toString("hex"),
    wasm_sha256: digest(strict.bytes), wasm_bytes: strict.bytes.length,
    output_sha256: digest(wasmResult.output), output_bytes: wasmResult.output.length},
  bootstrap: summary(bootstrap.values), js_compile: summary(targetCompile.values),
  hosted_compile: summary(hostedCompile.values), wasm_run: summary(wasmRun.values),
  node_rss_bytes: process.memoryUsage().rss};

// A fixed source-shape sweep gives a capacity baseline without searching for a
// machine-dependent failure point or storing large generated fixtures.
report.capacity = [];
for (const count of [16, 64, 128, 256]) {
  const helpers = Array.from({length: count}, (_, i) =>
    ` (fn bench_fn_${i} (params) (locals) (returns u64) (block (return (u64 ${i}))))`).join("\n");
  const capacitySource = Buffer.from(`(module capacity (profile sh2) (entry main)\n` +
    ` (fuel 1000) (effects bounded_stream) (input 1) (output 1)\n` +
    ` (fn main (params) (locals) (returns u64) (block (return (u64 0))))\n` +
    helpers + `)\n`, "ascii");
  const timed = samples(1, () => compileWith(compiler,
    Buffer.concat([Buffer.from("(target wasm)\n"), capacitySource])));
  const result = timed.result;
  const row = {functions: count + 1, source_bytes: capacitySource.length,
    source_sha256: digest(capacitySource), compile_ms: timed.values[0], halt: result.halt,
    output_bytes: result.output.length};
  if (!result.halt) {
    const target = W.compile(capacitySource.toString("ascii"));
    if (!Buffer.from(result.output).equals(Buffer.from(target.bytes))) fail(`capacity ${count} bytes differ`);
    row.output_sha256 = digest(result.output);
  }
  report.capacity.push(row);
}

if (nativeCompiler) {
  report.native_compiler_sha256 = digest(fs.readFileSync(nativeCompiler));
  const nativeCompile = samples(iterations, () => {
    const p = spawnSync(nativeCompiler, [], {input: source, maxBuffer: 64 * 1024 * 1024});
    if (p.error || p.status !== 0 || !p.stdout.length) fail(`native compiler failed: ${p.error || p.status}`);
    return p.stdout;
  });
  const binary = nativeCompile.result;
  const destination = path.join(root, "build", process.platform === "win32" ? "benchmark-program.exe" : "benchmark-program");
  fs.mkdirSync(path.dirname(destination), {recursive: true});
  fs.writeFileSync(destination, binary);
  if (process.platform !== "win32") fs.chmodSync(destination, 0o755);
  const nativeRun = samples(iterations, () => {
    const p = spawnSync(destination, [], {input, maxBuffer: 1024 * 1024});
    if (p.error || p.status !== 0) fail(`native program failed: ${p.error || p.status}`);
    if (!Buffer.from(p.stdout).equals(Buffer.from(wasmResult.output))) fail("native and WebAssembly output disagree");
    return p.stdout;
  });
  report.fixture.native_sha256 = digest(binary);
  report.fixture.native_bytes = binary.length;
  report.native_compile = summary(nativeCompile.values);
  report.native_run = summary(nativeRun.values);
}
process.stdout.write(JSON.stringify(report) + "\n");
