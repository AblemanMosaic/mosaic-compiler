// The Native, Hosted and Compare compiler routes, including cross-target writers.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {compilerEngine, nativeHostTarget} from "../tools/compiler-engine.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const cli = path.join(root, "tools/mosaic.mjs");
const fixture = path.join(root, "examples/06_loops.hlir");
const broken = path.join(root, "examples/broken/b1_reserved_name.hlir");
const c = path.join(root, "polyglot/examples/pure_app.c");
const run = (file, ...args) => {
  const done = spawnSync(process.execPath, [file, ...args], {cwd: root, maxBuffer: 1 << 22});
  if (done.error) throw done.error;
  return done;
};
const bootstrap = run(path.join(root, "tools/build-native.mjs"));
assert.equal(bootstrap.status, 0, bootstrap.stderr.toString());
const record = JSON.parse(bootstrap.stdout);
assert.equal(record.identical, true);
assert.equal(record.compilerSha256.length, 64);

const source = fs.readFileSync(fixture);
const refusal = fs.readFileSync(broken);
const magic = {win64: Buffer.from("MZ"), linux: Buffer.from([0x7f, 0x45, 0x4c, 0x46]),
  wasm: Buffer.from([0, 97, 115, 109])};
let checks = 3;
for (const target of ["win64", "linux", "wasm"]) {
  const engine = compilerEngine(root, target, "compare");
  try {
    const input = target === "wasm" ? Buffer.concat([Buffer.from("(target wasm)\n"), source]) : source;
    const accepted = engine.run(input);
    assert.equal(accepted.halt, 0);
    assert.ok(Buffer.from(accepted.output).subarray(0, magic[target].length).equals(magic[target]));
    const bad = target === "wasm" ? Buffer.concat([Buffer.from("(target wasm)\n"), refusal]) : refusal;
    const rejected = engine.run(bad);
    assert.equal(rejected.halt, 13);
    assert.ok(rejected.offset > 0);
    checks += 4;
  } finally { engine.dispose(); }
  const native = compilerEngine(root, target, "native");
  try {
    const bad = target === "wasm" ? Buffer.concat([Buffer.from("(target wasm)\n"), refusal]) : refusal;
    const rejected = native.run(bad);
    assert.equal(rejected.halt, 13);
    assert.ok(rejected.offset > 0, `${target}: native refusal offset missing`);
    if (process.platform === "linux") assert.equal(rejected.stderr.subarray(0, 8).toString(), "MCDIAG01");
    checks += process.platform === "linux" ? 3 : 2;
  } finally { native.dispose(); }
  const checked = run(cli, "check", fixture, "--engine", "native", "--target", target);
  assert.equal(checked.status, 0, checked.stderr.toString());
  checks++;
}
const inspected = run(cli, "inspect", c, "--engine", "native", "--target", "linux", "--fine", "--json");
assert.equal(inspected.status, 0, inspected.stderr.toString());
const mapped = JSON.parse(inspected.stdout);
assert.equal(mapped.language, "C");
assert.ok(mapped.entries.some(entry => entry.kind === "expression" && entry.precision === "expression"));
checks += 3;
for (const relative of [
  "calima/examples/gcd.calima", "polyglot/examples/pure_app.c",
  "polyglot/profiles/examples/scale.go", "polyglot/profiles/examples/scale.py",
  "polyglot/profiles/examples/scale.rs", "polyglot/profiles/examples/scale.hs",
  "polyglot/scheme/examples/r025.scm", "polyglot/basic/examples/r025.bas",
  "polyglot/forth/examples/r025.forth", "polyglot/cobol/examples/r025.cob",
]) {
  const compared = run(cli, "check", path.join(root, relative), "--target", "wasm", "--engine", "compare");
  assert.equal(compared.status, 0, `${relative}: ${compared.stderr}`);
  checks++;
}
const explained = run(cli, "explain", broken, "--engine", "native");
assert.equal(explained.status, 1);
assert.match(explained.stderr.toString(), /refused with code 13/);
assert.match(explained.stdout.toString(), /line 6, column/);
checks += 3;
if (process.platform === "linux") {
  const direct = run(path.join(root, "tools/explain.mjs"), "--compiler",
    path.join(root, "build/mosaic-compiler-linux"), broken);
  assert.equal(direct.status, 1);
  assert.match(direct.stdout.toString(), /line 6, column 29/);
  checks += 2;
  const ordinaryHalt = Buffer.from("(module ordinary_halt (profile sh2) (entry main) (fuel 100000) " +
    "(effects bounded_stream) (input 1) (output 8) " +
    "(fn main (params) (locals) (returns u64) " +
    "(block (require false 13) (return (u64 0)))))\n");
  const compiled = compilerEngine(root, "linux", "native");
  let halted;
  try { halted = compiled.run(ordinaryHalt); }
  finally { compiled.dispose(); }
  assert.equal(halted.halt, 0);
  assert.equal(crypto.createHash("sha256").update(halted.output).digest("hex"),
    "0aa00290fe9dac888f744c4df7104f278157658dbc4d0fb5ee694a431ea010c6");
  const program = path.join(root, "build/ordinary-halt-linux");
  fs.writeFileSync(program, halted.output);
  fs.chmodSync(program, 0o755);
  const executed = spawnSync(program, [], {input: Buffer.alloc(0)});
  assert.equal(executed.status, 13);
  assert.equal(executed.stdout.length, 0);
  assert.equal(executed.stderr.length, 0);
  checks += 5;
}
const absent = run(cli, "check", fixture, "--engine", "native", "--compiler", path.join(root, "build/missing-compiler"));
assert.equal(absent.status, 2);
assert.match(absent.stderr.toString(), /native compiler missing/);
checks += 2;
const hostWriter = compilerEngine(root, nativeHostTarget(), "native");
let unrelated;
try { unrelated = hostWriter.run(source); }
finally { hostWriter.dispose(); }
assert.equal(unrelated.halt, 0);
const wrongCompiler = path.join(root, "build", process.platform === "win32" ?
  "unrelated-program.exe" : "unrelated-program");
fs.writeFileSync(wrongCompiler, unrelated.output);
if (process.platform === "linux") fs.chmodSync(wrongCompiler, 0o700);
const selected = compilerEngine(root, nativeHostTarget(), "native", wrongCompiler);
try {
  assert.throws(() => selected.run(Buffer.alloc(0)), /empty output/);
  assert.throws(() => selected.run(Buffer.from("x")), /wrong output format/);
} finally { selected.dispose(); }
checks += 3;
console.log(`RESULT PASS ${checks} engine-mode checks on ${process.platform}: native, hosted parity and explicit refusal`);
