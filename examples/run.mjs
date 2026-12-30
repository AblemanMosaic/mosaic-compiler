// run: check every example against examples/EXPECTED.json.
//
//   node examples/run.mjs [COMPILER.exe] [WORK_DIR]
//
// Always, with the JS target (wasm/sh2-wasm-f64-strict.js) alone:
//   - every example compiles, and every case gives the expected output or halt code and spends
//     the expected fuel (a fresh instance for each case);
//   - the platform example runs with its host (14_platform.host.mjs) and makes the expected calls;
//   - the sources in broken/ are refused;
//   - LANGUAGE.json and tools/refusals.json agree with the JS target (tools/check_language_json.mjs).
// With a compiler (the first argument, else build/mosaic-compiler.exe on Windows if it exists):
//   - with a first line (target wasm) the compiler gives the JS target's module, byte for byte;
//   - without it the compiler gives a Windows program; run with the case's input on stdin it
//     writes the expected output to stdout and exits with the halt code (0 = ok). A native
//     program does not report fuel, so fuel is checked on the JS target only;
//   - the platform example has no host when run by itself, so its first host call halts 11:
//     that exit code is what is checked. Its real native run needs a C host (native/), which
//     this script does not build;
//   - tools/explain.mjs --json reports the expected category, line and column for broken/.
// Native programs are run on Windows only. They are written to WORK_DIR (default
// build/examples); files there are overwritten, never deleted.
// Prints RESULT PASS n checks and exits 0, or the failures and RESULT FAIL and exits 1.
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath, pathToFileURL} from "node:url";
import {checkLanguageJson} from "../tools/check_language_json.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(HERE);
const W = createRequire(import.meta.url)(path.join(ROOT, "wasm", "sh2-wasm-f64-strict.js"));
const expected = JSON.parse(fs.readFileSync(path.join(HERE, "EXPECTED.json"), "utf8"));
const built = path.join(ROOT, "build", "mosaic-compiler.exe");
const compiler = process.argv[2] ? path.resolve(process.argv[2]) :
  process.platform === "win32" && fs.existsSync(built) ? built : null;
const work = process.argv[3] ? path.resolve(process.argv[3]) : path.join(ROOT, "build", "examples");

let checks = 0;
const failures = [];
function check(ok, label, detail) {
  checks++;
  if (!ok) failures.push(`${label}: ${detail}`);
  return ok;
}
const hex = bytes => Buffer.from(bytes).toString("hex");
const unhex = text => Uint8Array.from(Buffer.from(text, "hex"));
const outcome = (halt, output) => halt ? `halt ${halt}` : `output ${output}`;
function compileWith(exe, text, wasm) {
  const done = spawnSync(exe, [], {input: Buffer.from((wasm ? "(target wasm)\n" : "") + text, "latin1"), maxBuffer: 1 << 28, windowsHide: true});
  if (done.status === null) throw new Error(`the compiler did not run: ${done.error ? done.error.message : done.signal}`);
  return {exit: done.status >>> 0, bytes: done.stdout};
}

// The files on disk are the files of the table.
const onDisk = fs.readdirSync(HERE).filter(n => n.endsWith(".hlir")).sort();
check(JSON.stringify(onDisk) === JSON.stringify(expected.examples.map(e => e.file).sort()), "table", `examples on disk: ${onDisk.join(" ")}`);
const brokenOnDisk = fs.readdirSync(path.join(HERE, "broken")).filter(n => n.endsWith(".hlir")).sort().map(n => "broken/" + n);
check(JSON.stringify(brokenOnDisk) === JSON.stringify(expected.broken.map(e => e.file).sort()), "table", `broken sources on disk: ${brokenOnDisk.join(" ")}`);

const native = compiler !== null && process.platform === "win32";
if (compiler !== null && !fs.existsSync(compiler)) { console.log(`no compiler at ${compiler}`); process.exit(1); }
if (compiler !== null) fs.mkdirSync(work, {recursive: true});

for (const example of expected.examples) {
  const name = example.file;
  const text = fs.readFileSync(path.join(HERE, name), "latin1");
  check(/^[\t\n\r\x20-\x7e]*$/.test(text), name, "the source is not ASCII");
  check(text.startsWith("; " + name.slice(0, 2) + " "), name, "no header comment '; NN name: ...'");
  let compiled = null;
  try { compiled = W.compile(text); } catch (error) { check(false, name, `the JS target refused it: ${error.message}`); }
  if (!compiled) continue;
  const host = example.host ? await import(pathToFileURL(path.join(HERE, example.host)).href) : null;

  let exe = null;
  if (compiler !== null) {
    const asWasm = compileWith(compiler, text, true);
    check(asWasm.exit === 0 && Buffer.compare(asWasm.bytes, Buffer.from(compiled.bytes)) === 0, name,
      asWasm.exit ? `(target wasm): the compiler exits ${asWasm.exit} (code ${asWasm.exit & 255} at offset ${asWasm.exit >>> 8})`
        : `(target wasm): ${asWasm.bytes.length} bytes that differ from the JS target's ${compiled.bytes.length}`);
    const asNative = compileWith(compiler, text, false);
    if (check(asNative.exit === 0 && asNative.bytes.length > 0, name, `native: the compiler exits ${asNative.exit}`) && native) {
      exe = path.join(work, name.replace(/\.hlir$/, ".exe"));
      fs.writeFileSync(exe, asNative.bytes);
    }
  }

  example.cases.forEach((c, k) => {
    const label = `${name} case ${k + 1} (${c.what})`;
    const wantHalt = c.halt || 0, wantOutput = c.halt ? "" : c.output;
    const platform = host ? host.makeHost(example.host_message) : null;
    let run = null;
    try {
      const instance = W.instantiate(compiled, platform ? platform.imports : undefined);
      if (platform) platform.attach(instance);
      run = instance.run(unhex(c.input));
    } catch (error) { check(false, label, `the run threw: ${error.message}`); }
    if (run) {
      const observed = compiled.effects === "system" ? platform.output : run.output;
      check(run.halt === wantHalt && hex(observed) === wantOutput, label, `JS target: ${outcome(run.halt, hex(observed))}, expected ${outcome(wantHalt, wantOutput)}`);
      check(Number(run.used) === c.fuel, label, `JS target: fuel ${run.used}, expected ${c.fuel}`);
      if (platform) check(JSON.stringify(platform.calls) === JSON.stringify(c.host_calls), label, `host calls ${JSON.stringify(platform.calls)}`);
    }
    if (exe) {
      const done = spawnSync(exe, [], {input: Buffer.from(c.input, "hex"), maxBuffer: 1 << 28, timeout: 60000, windowsHide: true});
      if (platform && compiled.effects !== "system") check(done.status === c.native_standalone_exit && done.stdout.length === 0, label, `native, without a host: exit ${done.status}, expected ${c.native_standalone_exit}`);
      else check(done.status === wantHalt && hex(done.stdout) === wantOutput, label, `native: exit ${done.status}, output ${hex(done.stdout || [])}; expected ${outcome(wantHalt, wantOutput)}`);
    }
  });
}

for (const broken of expected.broken) {
  const file = path.join(HERE, broken.file);
  const text = fs.readFileSync(file, "latin1");
  let refused = false;
  try { W.compile(text); } catch { refused = true; }
  check(refused, broken.file, "the JS target accepts it");
  if (compiler === null) continue;
  const done = spawnSync(process.execPath, [path.join(ROOT, "tools", "explain.mjs"), "--compiler", compiler, "--json", file], {encoding: "utf8"});
  let v = null;
  try { v = JSON.parse(done.stdout); } catch { v = null; }
  if (!check(v !== null && done.status === 1, broken.file, `explain: exit ${done.status}, ${(done.stdout + done.stderr).slice(0, 200)}`)) continue;
  check(v.category === broken.category, broken.file, `explain: category ${v.category}, expected ${broken.category}`);
  check(v.line === broken.line && v.column === broken.column, broken.file, `explain: line ${v.line} column ${v.column}, expected ${broken.line}:${broken.column}`);
  check(Array.isArray(v.hints) && v.hints.length > 0, broken.file, "explain: no hint");
}

const language = checkLanguageJson(ROOT);
checks += language.checks;
for (const f of language.failures) failures.push("language tables: " + f);

console.log(compiler === null ? "compiler: none (JS target only; give a compatible compiler path to check native output)"
  : `compiler: ${path.relative(ROOT, compiler) || compiler}${native ? "" : " (not Windows: native programs are compiled but not run)"}`);
for (const f of failures) console.log("FAIL " + f);
console.log(failures.length ? `RESULT FAIL ${failures.length} of ${checks} checks` : `RESULT PASS ${checks} checks`);
process.exit(failures.length ? 1 : 0);
