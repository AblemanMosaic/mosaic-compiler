// Local integration of the user-supplied title source. No game source is copied into Git.
// Usage: node tests/chads_title_system.mjs TITLE.hlir COMPILER
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);
const W = require("../wasm/sh2-wasm-f64-strict.js");
const sourcePath = path.resolve(process.argv[2] || "");
const compiler = path.resolve(process.argv[3] || path.join(root, "build/mosaic-compiler.exe"));
if (!process.argv[2]) throw Error("usage: node tests/chads_title_system.mjs TITLE.hlir COMPILER");
const work = path.join(root, "build/chads-title-system");
fs.mkdirSync(work, {recursive: true});
const adaptedPath = path.join(work, "title-system.hlir");
const made = spawnSync(process.execPath, [path.join(root, "tools/make_chads_title_system.mjs"), sourcePath, adaptedPath]);
if (made.status !== 0) throw Error(made.stderr.toString());
const originalSource = fs.readFileSync(sourcePath, "utf8");
const adaptedSource = fs.readFileSync(adaptedPath, "utf8");
const original = W.compile(originalSource);
const adapted = W.compile(adaptedSource);
const wasm = spawnSync(compiler, [], {input: "(target wasm)\n" + adaptedSource, maxBuffer: 1 << 27});
if (wasm.status !== 0 || !wasm.stdout.equals(Buffer.from(adapted.bytes))) throw Error("adapted WASM differs");
const built = spawnSync(compiler, [], {input: adaptedSource, maxBuffer: 1 << 27});
if (built.status !== 0) throw Error(`native compile refused ${built.status}`);
const executable = path.join(work, "title-system" + (process.platform === "win32" ? ".exe" : ".elf"));
fs.writeFileSync(executable, built.stdout);
if (process.platform !== "win32") fs.chmodSync(executable, 0o755);

function packet(op, key = 0, x = 0, y = 0, panel = 0) {
  const bytes = Buffer.alloc(2832);
  bytes.writeBigUInt64LE(1n, 8 * 8); // camera distance is encoded plus one
  bytes.writeBigUInt64LE(BigInt(op), 222 * 8);
  bytes.writeBigUInt64LE(BigInt(key), 223 * 8);
  bytes.writeBigUInt64LE(BigInt(panel), 226 * 8);
  bytes.writeBigUInt64LE(1n, 241 * 8); // Windows title mode
  bytes.writeDoubleLE(x, 230 * 8);
  bytes.writeDoubleLE(y, 231 * 8);
  return bytes;
}
function decode(record) {
  const word = at => record.readBigUInt64LE(at).toString();
  const op = Number(record.readBigUInt64LE(0));
  const row = [op, word(8), word(16), word(24), word(32)];
  if (op === 1) row.push(word(40), record.subarray(48, 48 + Number(record.readBigUInt64LE(40))).toString("hex"));
  if (op === 2 || op === 3) row.push(word(48));
  return row;
}
function reference(input) {
  let instance;
  const calls = [];
  instance = W.instantiate(original, {mosaic_platform: {
    label(a, b, c, d, at, size) {
      const n = Number(d / 4n);
      if (n > size) throw Error("title label length");
      const text = Buffer.alloc(n);
      for (let i = 0; i < n; i++) text[i] = instance.memory()[at + i * 8];
      calls.push([1, String(a), String(b), String(c), String(d), String(n), text.toString("hex")]);
    },
    fill(a, b, c, d, paint) { calls.push([2, String(a), String(b), String(c), String(d), String(paint)]); },
    frame(a, b, c, d, paint) { calls.push([3, String(a), String(b), String(c), String(d), String(paint)]); },
    setting(a, b) { calls.push([4, String(a), String(b), "0", "0"]); },
    ask(a, b) { calls.push([5, String(a), String(b), "0", "0"]); return 0n; },
  }});
  const result = instance.run(input);
  return {calls, halt: result.halt, output: Buffer.from(result.output)};
}
function adaptedWasm(input) {
  let instance;
  const records = [];
  instance = W.instantiate(adapted, {mosaic_platform: {
    console_read(at, size) {
      if (size < input.length) throw Error("input arena capacity");
      instance.memory().set(input, at);
      return BigInt(input.length);
    },
    console_write(at, size) {
      if (size !== 2608) throw Error("draw record size");
      records.push(Buffer.from(instance.memory().slice(at, at + size)));
      return BigInt(size);
    },
  }});
  const result = instance.run(new Uint8Array());
  return {records, halt: result.halt, output: Buffer.from(result.output)};
}

let checks = 0;
const frames = [["draw", packet(4)], ["enter", packet(1, 1)],
                ["click", packet(2, 0, 360, 100)], ["notice", packet(5)],
                ...Array.from({length: 9}, (_, panel) => [`panel-${panel + 1}`, packet(4, 0, 0, 0, panel + 1)])];
for (const [name, input] of frames) {
  const want = reference(input);
  const web = adaptedWasm(input);
  const native = spawnSync(executable, [], {input, timeout: 10000, maxBuffer: 1 << 24});
  if (want.halt !== 0 || web.halt !== 0 || native.status !== 0) throw Error(`${name}: halt`);
  if (!native.stdout.equals(Buffer.concat([...web.records, web.output]))) throw Error(`${name}: native/WebAssembly bytes`);
  const calls = web.records.map(decode);
  if (JSON.stringify(calls) !== JSON.stringify(want.calls)) {
    const at = calls.findIndex((row, i) => JSON.stringify(row) !== JSON.stringify(want.calls[i]));
    throw Error(`${name}: draw/host calls differ at ${at}; ${calls.length}/${want.calls.length} records; ` +
                JSON.stringify(calls[at]) + " / " + JSON.stringify(want.calls[at]));
  }
  if (!web.output.equals(want.output)) throw Error(`${name}: state differs`);
  checks += 4;
  console.log(`${name}: ${calls.length} calls, 352 state bytes equal`);
}
console.log(`RESULT PASS ${checks} checks: native and WebAssembly title logic from user source on ${process.platform}`);
console.log(`title source sha256 ${crypto.createHash("sha256").update(originalSource).digest("hex")}`);
