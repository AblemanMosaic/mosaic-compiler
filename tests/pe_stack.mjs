// Explicit PE stack reserve on fixed compiler output; no generated-code mutation.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {peStack} from "../tools/pe-stack.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const cli = path.join(root, "tools/mosaic.mjs");
const fixture = path.join(root, "examples/06_loops.hlir");
const dir = path.join(root, "build/pe-stack-cli");
fs.mkdirSync(dir, {recursive: true});
const regular = path.join(dir, "regular.exe"), bounded = path.join(dir, "bounded.exe");
const invoke = (...args) => {
  const result = spawnSync(process.execPath, [cli, ...args], {cwd: root, maxBuffer: 1 << 20});
  if (result.error) throw result.error;
  return result;
};
assert.equal(invoke("build", fixture, "--engine", "native", "--target", "win64", "-o", regular).status, 0);
assert.equal(invoke("build", fixture, "--engine", "native", "--target", "win64",
  "--pe-stack-mib", "2", "-o", bounded).status, 0);
const plain = fs.readFileSync(regular), selected = fs.readFileSync(bounded);
const old = peStack(plain), next = peStack(selected);
assert.equal(next.reserve, 2n * 1024n * 1024n);
assert.equal(next.commit, old.commit);
assert.ok(old.reserve > next.reserve);
assert.deepEqual(plain.subarray(0, old.offset), selected.subarray(0, next.offset));
assert.deepEqual(plain.subarray(old.offset + 8), selected.subarray(next.offset + 8));
if (process.platform === "win32") {
  const input = Buffer.from([1, 2, 3, 0]);
  const a = spawnSync(regular, [], {input}), b = spawnSync(bounded, [], {input});
  assert.equal(a.status, 0);
  assert.equal(b.status, a.status);
  assert.deepEqual(b.stdout, a.stdout);
}
const invalid = invoke("build", fixture, "--target", "win64", "--pe-stack-mib", "0", "-o", bounded);
assert.equal(invalid.status, 2);
assert.match(invalid.stderr.toString(), /pe-stack-mib/);
const wrongTarget = invoke("build", fixture, "--target", "linux", "--pe-stack-mib", "2", "-o", bounded);
assert.equal(wrongTarget.status, 2);
console.log(`RESULT PASS explicit PE stack reserve on ${process.platform}: header, code bytes and host behavior`);
