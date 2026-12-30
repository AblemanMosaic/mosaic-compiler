// Focused Node-free Calima composer capacity beyond its former 80-function cap.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import * as Calima from "../calima/calima.mjs";
import {compilerEngine, nativeHostTarget} from "../tools/compiler-engine.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const W = createRequire(import.meta.url)("../wasm/sh2-wasm-f64-strict.js");
const work = path.join(root, "build/calima-multi-capacity", process.platform);
fs.mkdirSync(work, {recursive: true});
const invoke = (source, output, mode = "native") => {
  const command = process.platform === "win32" ? "powershell.exe" : "bash";
  const script = path.join(root, process.platform === "win32" ?
    "native/build-calima.ps1" : "native/build-calima.sh");
  const args = process.platform === "win32" ?
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script,
      "-Source", source, "-Output", output, "-Mode", mode] :
    [script, source, output, ...(mode === "native" ? [] : ["--" + mode])];
  const result = spawnSync(command, args, {cwd: root, windowsHide: true, maxBuffer: 1 << 20});
  if (result.error) throw result.error;
  return result;
};
if (process.argv.length > 3 ||
  (process.argv.length === 3 && process.argv[2] !== "--ceiling"))
  throw new Error("usage: node tests/calima_multi_capacity.mjs [--ceiling]");
if (process.argv[2] === "--ceiling") {
  const ceilingSource = Array.from({length: 256}, (_, i) =>
    `function pad${i}() -> u8:\n    effects none\n    return 0\n`).join("") +
    "function main() -> u8:\n    effects none\n    var acc: u8 = 0\n" +
    Array.from({length: 256}, (_, i) => `    acc = acc + pad${i}()\n`).join("") +
    "    return acc\n";
  assert.ok(Buffer.byteLength(ceilingSource) <= 65536);
  const ceilingExpected = Calima.toTessera(Calima.parse(ceilingSource));
  const web = W.compile(ceilingExpected);
  assert.ok(web.bytes.length > 0);
  const engine = compilerEngine(root, nativeHostTarget(), "compare");
  try {
    const core = engine.run(Buffer.from(ceilingExpected));
    assert.equal(core.halt, 0);
    assert.ok(core.output.length > 0);
  } finally { engine.dispose(); }
  const ceilingFile = path.join(work, "ceiling.calima");
  const ceilingLower = path.join(work, "ceiling.hlir");
  fs.writeFileSync(ceilingFile, ceilingSource);
  const result = invoke(ceilingFile, ceilingLower, "lower");
  assert.equal(result.status, 0, result.stderr.toString());
  assert.equal(fs.readFileSync(ceilingLower, "utf8"), ceilingExpected);
  const product = path.join(work, process.platform === "win32" ?
    "ceiling.exe" : "ceiling");
  const built = invoke(ceilingFile, product);
  assert.equal(built.status, 0, built.stderr.toString());
  const native = spawnSync(product, [], {input: Buffer.alloc(0)});
  assert.equal(native.status, 0, native.stderr.toString());
  const expectedRun = W.instantiate(web).run(new Uint8Array());
  assert.equal(expectedRun.halt, 0);
  assert.deepEqual(native.stdout, Buffer.from(expectedRun.output));
  const spansFile = path.join(work, "ceiling.exprspans");
  const spans = invoke(ceilingFile, spansFile, "exprspans");
  assert.equal(spans.status, 0, spans.stderr.toString());
  const lastCall = ceilingSource.lastIndexOf("pad255()");
  assert.ok(fs.readFileSync(spansFile, "utf8").trimEnd().split("\n").slice(1)
    .some(row => {
      const [, source, start, end] = row.split(",").map(Number);
      return source === lastCall && start === lastCall && end === lastCall + 8;
    }));
  console.log(`RESULT PASS 12 Native Calima 257-function and 256-callee checks on ${process.platform}`);
  process.exit(0);
}
const names = Array.from({length: 80}, (_, i) => i < 26 ?
  String.fromCharCode(97 + i) :
  ["q", "v", "w"][Math.floor((i - 26) / 26)] +
  String.fromCharCode(97 + (i - 26) % 26));
const sourceText = names.map(name =>
  `function ${name}() -> u8:\n    effects none\n    return 0\n`).join("") +
  "function main() -> u8:\n    effects none\n    return 7\n";
assert.ok(Buffer.byteLength(sourceText) > 4096 &&
  Buffer.byteLength(sourceText) <= 65536);
const source = path.join(work, "eighty-one.calima");
fs.writeFileSync(source, sourceText);
const expected = Calima.toTessera(Calima.parse(sourceText));
const loweredPath = path.join(work, "eighty-one.hlir");
const lowered = invoke(source, loweredPath, "lower");
assert.equal(lowered.status, 0, lowered.stderr.toString());
assert.equal(fs.readFileSync(loweredPath, "utf8"), expected);
const product = path.join(work, process.platform === "win32" ?
  "eighty-one.exe" : "eighty-one");
const built = invoke(source, product);
assert.equal(built.status, 0, built.stderr.toString());
const run = spawnSync(product, [], {input: Buffer.alloc(0)});
assert.equal(run.status, 0, run.stderr.toString());
assert.equal(run.stdout.toString("hex"), "0700000000000000");
const webPath = path.join(work, "eighty-one.wasm");
const webBuilt = invoke(source, webPath, "wasm");
assert.equal(webBuilt.status, 0, webBuilt.stderr.toString());
assert.deepEqual(fs.readFileSync(webPath), Buffer.from(W.compile(expected).bytes));
console.log(`RESULT PASS 8 Native Calima 81-function capacity checks on ${process.platform}`);
