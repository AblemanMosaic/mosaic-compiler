import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const cli = path.join(root, "tools/mosaic.mjs");
const fixture = path.join(root, "examples/06_loops.hlir");
const broken = path.join(root, "examples/broken/b1_reserved_name.hlir");
const work = path.join(root, "build/cli-qualification");
fs.mkdirSync(work, {recursive: true});
const input = path.join(work, "input.bin");
fs.writeFileSync(input, Buffer.from([1, 2, 3, 0]));
const invoke = (...args) => {
  const done = spawnSync(process.execPath, [cli, ...args], {cwd: root, maxBuffer: 4 * 1024 * 1024});
  if (done.error) throw done.error;
  return done;
};
const checked = invoke("check", fixture, "--target", "wasm");
assert.equal(checked.status, 0);
assert.match(checked.stdout.toString(), /^ok:/);
const artifact = path.join(work, "loops.wasm");
const built = invoke("build", fixture, "--target", "wasm", "-o", artifact);
assert.equal(built.status, 0);
assert.ok(fs.readFileSync(artifact).subarray(0, 4).equals(Buffer.from([0, 97, 115, 109])));
const inspected = invoke("inspect", fixture, "--target", "wasm", "--json");
assert.equal(inspected.status, 0);
assert.equal(JSON.parse(inspected.stdout).output_bytes, fs.statSync(artifact).size);
const wasm = invoke("run", fixture, "--target", "wasm", "--input", input);
const native = invoke("run", fixture, "--input", input);
assert.equal(wasm.status, 0);
assert.equal(native.status, 0);
assert.deepEqual(native.stdout, wasm.stdout);
const explained = invoke("explain", broken);
assert.equal(explained.status, 1);
assert.match(explained.stdout.toString(), /line 6, column/);
const refused = invoke("check", broken);
assert.equal(refused.status, 1);
assert.match(refused.stderr.toString(), /refused with code/);
const profile = invoke("check", fixture, "--profile", "core");
assert.equal(profile.status, 1);
assert.match(profile.stderr.toString(), /expected \(depth/);
const trusted = path.join(root, "tests/native_exec_wasm.hlir");
const trustedRefused = invoke("check", trusted, "--target", "wasm");
assert.equal(trustedRefused.status, 1);
assert.match(trustedRefused.stderr.toString(), /pass --trusted-native-exec/);
const trustedAccepted = invoke("check", trusted, "--target", "wasm", "--trusted-native-exec");
assert.equal(trustedAccepted.status, 0);
const trustedProfile = invoke("check", trusted, "--target", "wasm", "--profile", "system", "--trusted-native-exec");
assert.equal(trustedProfile.status, 1);
assert.match(trustedProfile.stderr.toString(), /excludes trusted native_exec/);
const frontends = [
  ["Calima", "calima/examples/gcd.calima", ["1071", "462"], 21n],
  ["C", "polyglot/examples/pure_app.c", [], Buffer.from([55])],
  ["Go", "polyglot/profiles/examples/scale.go", ["7"], 14n],
  ["Python", "polyglot/profiles/examples/scale.py", ["7"], 14n],
  ["Rust", "polyglot/profiles/examples/scale.rs", ["7"], 14n],
  ["Haskell", "polyglot/profiles/examples/scale.hs", ["7"], 14n],
  ["Scheme", "polyglot/scheme/examples/r025.scm", [], 44n],
  ["BASIC", "polyglot/basic/examples/r025.bas", [], 42n],
  ["Forth", "polyglot/forth/examples/r025.forth", [], 42n],
  ["COBOL", "polyglot/cobol/examples/r025.cob", [], 46n],
];
for (const [language, relative, values, expected] of frontends) {
  const file = path.join(root, relative);
  const artifact = path.join(work, `${language}.wasm`);
  const checked = invoke("check", file, "--target", "wasm");
  assert.equal(checked.status, 0, `${language} check: ${checked.stderr}`);
  const built = invoke("build", file, "--target", "wasm", "-o", artifact);
  assert.equal(built.status, 0, `${language} build: ${built.stderr}`);
  assert.ok(fs.readFileSync(artifact).subarray(0, 4).equals(Buffer.from([0, 97, 115, 109])));
  const inspected = invoke("inspect", file, "--target", "wasm", "--json");
  assert.equal(inspected.status, 0, `${language} inspect: ${inspected.stderr}`);
  const locations = JSON.parse(inspected.stdout);
  assert.equal(locations.language, language);
  assert.equal(locations.outputBytes, fs.statSync(artifact).size);
  assert.ok(locations.entries.length);
  if (language === "C") {
    assert.ok(locations.entries.some(e => e.precision === "statement" && e.sourceLine === 9));
    assert.ok(locations.entries.some(e => e.precision === "generated"));
    const fine = invoke("inspect", file, "--target", "wasm", "--fine", "--json");
    assert.equal(fine.status, 0);
    assert.ok(JSON.parse(fine.stdout).entries.some(e => e.kind === "expression"));
  }
  const ran = invoke("run", file, "--target", "wasm", ...values.flatMap(v => ["--arg", v]));
  assert.equal(ran.status, 0, `${language} run: ${ran.stderr}`);
  if (Buffer.isBuffer(expected)) assert.deepEqual(ran.stdout, expected);
  else assert.equal(ran.stdout.readBigUInt64LE(0), expected, `${language} result`);
}
const renamed = path.join(work, "scale.profile");
fs.copyFileSync(path.join(root, "polyglot/profiles/examples/scale.go"), renamed);
assert.equal(invoke("check", renamed, "--language", "Go", "--target", "wasm").status, 0);
const nativeProfile = invoke("run", path.join(root, "polyglot/profiles/examples/scale.go"), "--arg", "7");
assert.equal(nativeProfile.status, 0, nativeProfile.stderr.toString());
assert.equal(nativeProfile.stdout.readBigUInt64LE(0), 14n);
const badC = path.join(work, "bad.c");
fs.writeFileSync(badC, "int main(void) { return unknown; }\n");
const cRefusal = invoke("check", badC);
assert.equal(cRefusal.status, 1);
assert.match(cRefusal.stderr.toString(), /bad\.c:1:\d+:.*unknown/);
const cExplanation = invoke("explain", badC);
assert.equal(cExplanation.status, 1);
assert.match(cExplanation.stderr.toString(), /bad\.c:1:\d+:.*unknown/);
const base = path.join(work, "base.hlir");
fs.writeFileSync(base, "(module base (entry main) (fuel 100) (effects bounded_stream) (input 1) (output 1)\n" +
  " (fn main (params) (locals) (returns u64) (block (return (u64 0)))))\n");
for (const target of ["win64", "linux", "wasm"]) {
  const refusedBase = invoke("check", base, "--target", target);
  assert.equal(refusedBase.status, 1);
  assert.match(refusedBase.stderr.toString(), /requires \(profile sh2\)/);
}
console.log(`RESULT PASS CLI on ${process.platform}: build, check, run, inspect, explain and ten source frontends`);
