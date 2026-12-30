// Node test carrier for the Node-free Scheme build scripts.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {compileScheme} from "../polyglot/scheme/compile.mjs";
import {compilerEngine, nativeHostTarget} from "../tools/compiler-engine.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const host = nativeHostTarget();
if (!host) throw new Error("Native Scheme pipeline needs Windows or Linux");
const windows = process.platform === "win32";
const W = createRequire(import.meta.url)(path.join(root, "wasm/sh2-wasm-f64-strict.js"));
const work = path.join(root, "build/native-scheme-pipeline", process.platform);
fs.mkdirSync(work, {recursive: true});
const script = path.join(root, windows ? "native/build-scheme.ps1" : "native/build-scheme.sh");
const invoke = (source, output, mode = "native") => spawnSync(windows ? "powershell.exe" : "bash",
  windows ? ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script,
    "-Source", source, "-Output", output, "-Mode", mode] :
    [script, source, output, ...(mode === "native" ? [] : ["--" + (mode === "linux" ? "win64" : mode)])],
  {cwd: root, maxBuffer: 1 << 22});
const source = path.join(root, "polyglot/scheme/examples/r025.scm");
const sourceText = fs.readFileSync(source, "ascii");
const lowered = compileScheme(sourceText);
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
    assert.equal(ran.stdout.readBigUInt64LE(0), 44n);
    checks += 2;
  } else if (target === "wasm") {
    const ran = W.instantiate(W.compile(lowered.tessera)).run(Buffer.alloc(0));
    assert.equal(ran.halt, 0);
    assert.equal(Buffer.from(ran.output).readBigUInt64LE(0), 44n);
    checks += 2;
  }
}
const mapOnly = invoke(source, path.join(work, "unused"), "map");
assert.equal(mapOnly.status, 0, mapOnly.stderr.toString());
assert.deepEqual(JSON.parse(mapOnly.stdout.toString()).entries, expectedMap);
const checked = invoke(source, path.join(work, "unused"), "check");
assert.equal(checked.status, 0, checked.stderr.toString());
checks += 3;
const badSource = path.join(work, "bad.scm");
fs.writeFileSync(badSource, "(define (mosaic-main) (let () (+ 1)))");
const refused = invoke(badSource, path.join(work, "bad.exe"), "native");
assert.equal(refused.status, 1);
assert.match(refused.stderr.toString(), /Native Scheme refused/);
const explained = invoke(badSource, path.join(work, "bad.exe"), "explain");
assert.equal(explained.status, 1);
assert.match(explained.stderr.toString(), /mosaic.scheme-native-diagnostic.v1/);
checks += 4;
const oversizedSource = path.join(work, "oversized.scm");
fs.writeFileSync(oversizedSource, " ".repeat((2 << 20) + 1));
const oversizedExplain = invoke(oversizedSource, path.join(work, "oversized.exe"), "explain");
assert.equal(oversizedExplain.status, 1);
assert.deepEqual(JSON.parse(oversizedExplain.stderr.toString()),
  {schema: "mosaic.scheme-native-diagnostic.v1", code: 1, line: 1, column: 1});
checks += 2;
console.log(`RESULT PASS ${checks} Node-free Scheme pipeline checks on ${process.platform}`);
