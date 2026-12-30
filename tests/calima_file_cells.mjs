// The Mosaic frontend owns storage accounting and entry-specific checks.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import * as Calima from "../calima/calima.mjs";
import {compilerEngine, nativeHostTarget} from "../tools/compiler-engine.mjs";
import {calimaStage} from "../tools/calima-native-web.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const win = process.platform === "win32";
const dir = path.join(root, "build/calima-file-cells", process.platform);
fs.mkdirSync(dir, {recursive: true});
function compile(target, input, engineName) {
  const engine = compilerEngine(root, target, engineName);
  try {
    const result = engine.run(Buffer.from(input));
    assert.equal(result.halt, 0);
    return Buffer.from(result.output);
  } finally { engine.dispose(); }
}
const pilot = path.join(dir, win ? "pilot.exe" : "pilot");
fs.writeFileSync(pilot, compile(nativeHostTarget(),
  fs.readFileSync(path.join(root, "native/calima_pilot.hlir")), "native"), {mode: 0o700});
const web = calimaStage("calima_pilot");
const options = {cwd: root, windowsHide: true, timeout: 60000};
function stage(input, halt = 0) {
  input = Buffer.from(input);
  const native = spawnSync(pilot, [], {...options, input});
  const wasm = web.run(input);
  assert.equal(native.status, halt, native.error?.message);
  assert.equal(wasm.halt, halt);
  assert.deepEqual(native.stdout, Buffer.from(wasm.output));
  if (halt) assert.equal(native.stdout.length, 0);
  return native.stdout;
}
const reference = s => Calima.toTesseraWithMap(Calima.parse(s));
const single = "# leading\nfunction  main() -> u64:\n    effects input 2000000 output 1999996\n" +
  "    var buf: u64[4] = 0\n    return buf[0]\n";
const helper = "function readat(i: u64) -> u64:\n    effects input 2000000\n" +
  "    var buf: u64[4] = 0\n    return input[i]\n\n";
const entry = "function main() -> u64:\n    effects input 2000000 output 1999996\n    return readat(0)\n";
const multi = helper + entry;
const spare = "function extra() -> u64:\n    effects none\n    var buf: u64[1] = 0\n    return 0\n";
const raised = single.replace("[4]", "[5]");
const inputParam = helper.trimEnd() + "\n";
const floatResult = "function sendbyte(x: u64) -> f64:\n    effects output 4\n    output[0] = x\n    return 1.0\n";
const location = line => ({schema: "mosaic.calima-native-diagnostic.v1", code: 7, line, column: 1});
function rejected(text, line) {
  assert.throws(() => reference(text), e => e.name === "CalimaError" && e.line === line && e.column === 1);
}
for (const [text, line] of [[raised, 2], [inputParam, 1], [floatResult, 1]]) {
  rejected(text, line);
  for (const prefix of ["", "\x01", "\x02", "\x03"]) stage(prefix + text, 13);
  assert.deepEqual(JSON.parse(stage("\x0c" + text)), location(line));
}
assert.equal(stage(single).toString(), reference(single).tessera);
const lateWidth = "function main() -> f64:\n    effects input 255\n    var n: u8 = 1\n    return f64(n)\n";
const loop = "function f() -> u64:\n    effects none\n    var i: u64 = 0\n" +
  "    while i < 2 limit 00000002:\n        i = i + 1\n" +
  "    for i from 0 to 1 limit 000010000:\n        return i\n    return i\n";
const bytes = "function f() -> u8:\n    effects none\n    var xs: u8[255] = 1\n    return length(xs)\n";
const padded = loop.replace("00000002", "0".repeat(65536 - loop.length) + "00000002");
for (const text of [lateWidth, loop, padded, bytes]) {
  assert.equal(stage(text).toString(), reference(text).tessera);
  assert.deepEqual(JSON.parse(stage("\x01" + text)).lineMap, reference(text).lineMap);
}
stage(padded + "\n", 13);
stage("\x01" + padded + "\n", 13);
for (const [text, code] of [
  [lateWidth.replace("255", "256"), 7], [bytes.replace("255", "256"), 5],
  [loop.replace("00000002", "00000000"), 7], [loop.replace("000010000", "9".repeat(2000)), 7],
  [single.replace("[4]", "[00]"), 3], [single.replace("[4]", "[10001]"), 7],
  [single.replace("2000000", "9".repeat(1000)), 7], [single.replace("1999996", "2097169"), 7],
]) {
  let error;
  try { reference(text); } catch (e) { error = e; }
  assert.equal(error?.name, "CalimaError");
  stage(text, 13);
  assert.deepEqual(JSON.parse(stage("\x0c" + text)), {...location(error.line), code, column: error.column});
}
const streams = text => stage("\x0f" + text);
assert.deepEqual(streams(multi + spare.replace("return 0", "return 0 # readat(0)")), Buffer.from([1]));
assert.deepEqual(JSON.parse(streams(multi.replace("input 2000000 output", "output"))), {...location(8), column: 12});
assert.deepEqual(streams(multi.replace("main()", "finalfn()")), Buffer.from([1]));
const count = (tag, text) => stage(String.fromCharCode(tag) + text).subarray(-8);
const a = count(17, helper);
const b = count(27, entry.replace("readat(0)", "0"));
assert.equal(a.readBigUInt64LE(), 4n);
assert.equal(b.readBigUInt64LE(), 3999996n);
assert.equal(count(27, "function f(x: u64, y: u64) -> u64:\n    effects none\n    return x\n")
  .readBigUInt64LE(), 24n);
const frame = Buffer.concat([Buffer.from([14]), a, b]);
for (const malformed of [frame.subarray(0, 1), frame.subarray(0, 10),
  Buffer.concat([frame, Buffer.alloc(8, 255)])]) stage(malformed, 13);
assert.deepEqual(stage(Buffer.concat([frame, a])), Buffer.from([0]));
assert.deepEqual(stage(frame), Buffer.from([1]));

const source = path.join(dir, "cells.calima");
const output = path.join(dir, win ? "cells.exe" : "cells");
function invoke(cli, args, status = 0) {
  const script = "native/" + (cli ? "mosaic" : "build-calima");
  const result = win ? spawnSync("powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script + ".ps1", ...args], options) :
    spawnSync("bash", [script + ".sh", ...args], options);
  if (result.error) throw result.error;
  assert.equal(result.status, status, result.stderr.toString());
  return result;
}
function lower(text) {
  fs.writeFileSync(source, text);
  const expected = reference(text);
  invoke(false, win ? ["-Source", source, "-Output", output, "-Mode", "lower"] : [source, output, "--lower"]);
  assert.equal(fs.readFileSync(output, "utf8"), expected.tessera);
  return expected;
}
lower(multi);
const over = ("# leading\n" + multi + spare).replaceAll("\n", "\r\n");
rejected(over, 7);
fs.writeFileSync(source, over);
fs.writeFileSync(output, "preserve");
for (const action of ["check", "inspect", "run", "build", "explain"]) {
  const flags = action === "build" ? [win ? "-Output" : "-o", output] : [];
  const result = invoke(true, [action, source, ...flags], 1);
  if (action === "explain") assert.deepEqual(JSON.parse(result.stderr), location(7));
  assert.equal(fs.readFileSync(output, "utf8"), "preserve");
}
const example = helper.replace("2000000", "4") + floatResult + "\n" +
  "function main() -> u64:\n    effects input 4 output 4\n    return u64(sendbyte(readat(0)))\n";
const {tessera, lineMap} = lower(example);
invoke(true, ["inspect", source, win ? "-Spans" : "--spans"]);
if (win) {
  // Resolve only the host shell. The Calima run must find Mosaic directly.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(path|comspec)$/i.test(k)));
  const shell = path.join(process.env.SystemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe");
  const file = path.join(dir, "raw input.bin");
  fs.writeFileSync(file, Buffer.from([255]));
  const result = spawnSync(shell, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
    "native/mosaic.ps1", "run", source, "-InputFile", file],
    {...options, env: {...env, PATH: "", ComSpec: ""}});
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr.toString());
  assert.deepEqual(result.stdout, Buffer.from([255]));
}
for (const target of ["win64", "linux", "wasm"]) {
  const mode = target === nativeHostTarget() ? "native" : target;
  const product = path.join(dir, "example-" + target + (target === "win64" ? ".exe" : ""));
  invoke(false, win ? ["-Source", source, "-Output", product, "-Mode", mode] :
    [source, product, ...(mode === "native" ? [] : ["--" + mode])]);
  const bytes = fs.readFileSync(product);
  assert.deepEqual(JSON.parse(fs.readFileSync(product + ".map.json")).lineMap, lineMap);
  const input = Buffer.from([42]);
  if (target === "wasm") {
    const instance = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
    new Uint8Array(instance.memory.buffer).set(input);
    instance.inputLength.value = 1n;
    instance.fuel.value = 1000000n;
    assert.equal(instance.run(), 1n);
    assert.equal(new Uint8Array(instance.memory.buffer)[4], 42);
  } else {
    assert.ok(bytes.equals(compile(target, tessera, "hosted")), target);
    if (target === nativeHostTarget()) {
      const result = spawnSync(product, [], {...options, input});
      assert.equal(result.status, 0);
      assert.deepEqual(result.stdout, input);
    }
  }
}
console.log("RESULT PASS Calima 4000000/4000001 cells, entry rules, five CLI refusals and three targets on " +
  process.platform);
