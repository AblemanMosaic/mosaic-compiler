// Node test carrier for the Node-free Forth host scripts.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {compileForth} from "../polyglot/forth/compile.mjs";
import {compilerEngine, nativeHostTarget} from "../tools/compiler-engine.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const host = nativeHostTarget();
if (!host) throw new Error("Native Forth pipeline needs Windows or Linux");
const windows = process.platform === "win32";
const W = createRequire(import.meta.url)(path.join(root, "wasm/sh2-wasm-f64-strict.js"));
const work = path.join(root, "build/native-forth-pipeline", process.platform);
fs.mkdirSync(work, {recursive: true});
const script = path.join(root, windows ? "native/build-forth.ps1" : "native/build-forth.sh");
const invoke = (source, output, mode = "native") => spawnSync(windows ? "powershell.exe" : "bash",
  windows ? ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script,
    "-Source", source, "-Output", output, "-Mode", mode] :
    [script, source, output, ...(mode === "native" ? [] : ["--" + (mode === "linux" ? "win64" : mode)])],
  {cwd: root, maxBuffer: 1 << 22});
const sourceText = "5 DUP * 17 +";
const source = path.join(work, "answer.forth");
fs.writeFileSync(source, sourceText);
const lowered = compileForth(sourceText);
const expectedMap = lowered.lineMap.map(e => [e.generatedLine, e.sourceLine, e.sourceColumn]);
const expected = target => {
  const engine = compilerEngine(root, target, "hosted");
  try {
    const result = engine.run(Buffer.from(target === "wasm" ? "(target wasm)\n" + lowered.tessera : lowered.tessera));
    assert.equal(result.halt, 0);
    return Buffer.from(result.output);
  } finally { engine.dispose(); }
};
let checks = 0;
for (const target of [host, host === "win64" ? "linux" : "win64", "wasm"]) {
  const output = path.join(work, target === "wasm" ? "answer.wasm" : target === "win64" ? "answer.exe" : "answer.elf");
  const mode = target === host ? "native" : target === "wasm" ? "wasm" : windows ? "linux" : "win64";
  const made = invoke(source, output, mode);
  if (made.error) throw made.error;
  assert.equal(made.status, 0, made.stderr.toString());
  assert.deepEqual(fs.readFileSync(output), expected(target));
  assert.deepEqual(JSON.parse(fs.readFileSync(output + ".map.json", "utf8")).entries, expectedMap);
  checks += 3;
  if (target === host) {
    const ran = spawnSync(output, [], {input: Buffer.alloc(0)});
    assert.equal(ran.status, 0);
    assert.equal(ran.stdout.readBigUInt64LE(0), 42n);
    checks += 2;
  } else if (target === "wasm") {
    const ran = W.instantiate(W.compile(lowered.tessera)).run(Buffer.alloc(0));
    assert.equal(ran.halt, 0);
    assert.equal(Buffer.from(ran.output).readBigUInt64LE(0), 42n);
    checks += 2;
  }
}
const mapOnly = invoke(source, path.join(work, "unused"), "map");
assert.equal(mapOnly.status, 0, mapOnly.stderr.toString());
assert.deepEqual(JSON.parse(mapOnly.stdout.toString()).entries, expectedMap);
const checked = invoke(source, path.join(work, "unused"), "check");
assert.equal(checked.status, 0, checked.stderr.toString());
checks += 3;
const badSource = path.join(work, "bad.forth");
fs.writeFileSync(badSource, "1 +");
const refused = invoke(badSource, path.join(work, "bad.exe"), "explain");
assert.equal(refused.status, 1);
assert.deepEqual(JSON.parse(refused.stderr.toString()),
  {schema: "mosaic.forth-native-refusal.v1", code: 6, line: 1, column: 3});
checks += 2;
console.log(`RESULT PASS ${checks} Node-free Forth pipeline checks on ${process.platform}`);
