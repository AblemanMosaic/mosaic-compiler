// Local check against the user-supplied title source: a standalone Tessera process
// owns its menu state and accepts compact events without a C/C++ packet host.
// Usage: node tests/chads_title_loop.mjs TITLE.hlir COMPILER
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";

if (!process.argv[2]) throw Error("usage: node tests/chads_title_loop.mjs TITLE.hlir COMPILER");
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const W = createRequire(import.meta.url)("../wasm/sh2-wasm-f64-strict.js");
const titlePath = path.resolve(process.argv[2]);
const compiler = path.resolve(process.argv[3] || path.join(root, "build/mosaic-compiler.exe"));
const work = path.join(root, "build/chads-title-loop");
fs.mkdirSync(work, {recursive: true});
const adaptedPath = path.join(work, "title-loop.hlir");
const maker = spawnSync(process.execPath, [path.join(root, "tools/make_chads_title_system.mjs"),
                                         titlePath, adaptedPath, "--loop"]);
if (maker.status !== 0) throw Error(maker.stderr.toString());
const original = W.compile(fs.readFileSync(titlePath, "utf8"));
const adaptedSource = fs.readFileSync(adaptedPath, "utf8");
const adapted = W.compile(adaptedSource);
const wasm = spawnSync(compiler, [], {input: "(target wasm)\n" + adaptedSource, maxBuffer: 1 << 27});
if (wasm.status !== 0 || !wasm.stdout.equals(Buffer.from(adapted.bytes))) throw Error("adapted WASM differs");
const built = spawnSync(compiler, [], {input: adaptedSource, maxBuffer: 1 << 27});
if (built.status !== 0) throw Error(`native compile refused ${built.status}`);
const executable = path.join(work, "title-loop" + (process.platform === "win32" ? ".exe" : ".elf"));
fs.writeFileSync(executable, built.stdout);
if (process.platform !== "win32") fs.chmodSync(executable, 0o755);

const word = (buf, at, value) => buf.writeBigUInt64LE(BigInt(value), at * 8);
const read = (buf, at) => buf.readBigUInt64LE(at * 8);
function event(op, key = 0, ch = 0, x = 0, y = 0) {
  const bytes = Buffer.alloc(48);
  word(bytes, 0, op); word(bytes, 1, key); word(bytes, 2, ch);
  bytes.writeDoubleLE(x, 24); bytes.writeDoubleLE(y, 32);
  return bytes;
}
function decode(record) {
  const op = Number(read(record, 0));
  const row = [op, ...[1, 2, 3, 4].map(k => String(read(record, k)))];
  if (op === 1) row.push(String(read(record, 5)),
                          record.subarray(48, 48 + Number(read(record, 5))).toString("hex"));
  if (op === 2 || op === 3) row.push(String(read(record, 6)));
  return row;
}
function reference(events) {
  const state = Array(44).fill(0n), settings = Array(12).fill(0n), calls = [];
  state[21] = 1n; state[23] = 4n; state[24] = 1n; state[25] = 1n;
  for (const e of events) {
    const input = Buffer.alloc(2832);
    for (let i = 0; i < 12; i++) word(input, 5 + i, settings[i]);
    word(input, 11, settings[6] + 1n);
    word(input, 17, state[2]);
    word(input, 20, state[22]); word(input, 21, state[25]);
    word(input, 22, 3n + 4n * (state[23] % 5n));
    word(input, 23, state[24]); word(input, 24, state[26]);
    word(input, 25, state[20]); word(input, 26, state[21]);
    const count = Number(state[0] === 9n ? state[28] : state[4]);
    word(input, 27, count);
    for (let i = 0; i < count; i++) input[240 + i] = Number(state[(state[0] === 9n ? 29 : 5) + i]);
    word(input, 222, read(e, 0)); word(input, 223, read(e, 1)); word(input, 225, read(e, 2));
    word(input, 226, state[0]); word(input, 227, state[1]); word(input, 228, state[3]);
    e.copy(input, 230 * 8, 24, 40);
    for (let i = 0; i < 7; i++) word(input, 232 + i, state[20 + i]);
    word(input, 241, 1);
    let instance;
    instance = W.instantiate(original, {mosaic_platform: {
      label(a, b, c, d, at, size) {
        const n = Number(d / 4n);
        if (n > size / 8) throw Error("label region too short");
        const text = Buffer.alloc(n);
        for (let i = 0; i < n; i++) text[i] = instance.memory()[at + 8 * i];
        calls.push([1, String(a), String(b), String(c), String(d), String(n), text.toString("hex")]);
      },
      fill(a, b, c, d, paint) { calls.push([2, ...[a, b, c, d, paint].map(String)]); },
      frame(a, b, c, d, paint) { calls.push([3, ...[a, b, c, d, paint].map(String)]); },
      setting(which, value) {
        settings[Number(which)] = value;
        calls.push([4, String(which), String(value), "0", "0"]);
      },
      ask(what, value) { calls.push([5, String(what), String(value), "0", "0"]); return 0n; },
    }});
    const result = instance.run(input);
    if (result.halt !== 0 || result.output.length !== 352) throw Error(`reference halt ${result.halt}`);
    const output = Buffer.from(result.output);
    for (let i = 0; i < 44; i++) state[i] = read(output, i);
  }
  const output = Buffer.alloc(352);
  for (let i = 0; i < 44; i++) word(output, i, state[i]);
  return {calls, output};
}
function adaptedWasm(events) {
  const bytes = Buffer.concat(events);
  let at = 0, instance;
  const records = [];
  instance = W.instantiate(adapted, {mosaic_platform: {
    console_read(offset, size) {
      if (at === bytes.length) return 0n;
      if (size !== 48) throw Error("event size");
      instance.memory().set(bytes.subarray(at, at + 48), offset);
      at += 48;
      return 48n;
    },
    console_write(offset, size) {
      if (size !== 2608) throw Error("record size");
      records.push(Buffer.from(instance.memory().slice(offset, offset + size)));
      return BigInt(size);
    },
  }});
  const result = instance.run(new Uint8Array());
  return {records, output: Buffer.from(result.output), halt: result.halt};
}

const sequences = [
  [event(4), event(1, 6), event(4), event(1, 1), event(4)],
  [event(4), event(2, 0, 0, 360, 100), event(4), event(3, 0, 0, 360, 100), event(4)],
  [event(1, 6), event(1, 6), event(1, 6), event(1, 1), event(4), event(1, 2), event(4)],
  [event(4), event(2, 0, 0, 100, 400), event(4)],
];
let checks = 0;
for (const [index, events] of sequences.entries()) {
  const want = reference(events), web = adaptedWasm(events);
  const native = spawnSync(executable, [], {input: Buffer.concat(events), timeout: 10000, maxBuffer: 1 << 24});
  if (web.halt !== 0 || native.status !== 0) throw Error(`sequence ${index}: halt ${web.halt}/${native.status}`);
  if (!native.stdout.equals(Buffer.concat([...web.records, web.output]))) throw Error(`sequence ${index}: native/WASM bytes`);
  const calls = web.records.map(decode);
  if (JSON.stringify(calls) !== JSON.stringify(want.calls)) {
    const at = calls.findIndex((row, i) => JSON.stringify(row) !== JSON.stringify(want.calls[i]));
    throw Error(`sequence ${index}: call ${at}: ` + JSON.stringify(calls[at]) + " / " + JSON.stringify(want.calls[at]));
  }
  if (!web.output.equals(want.output)) throw Error(`sequence ${index}: final state`);
  checks += 4;
  console.log(`sequence ${index}: ${events.length} events, ${calls.length} draw/effect calls equal`);
}
console.log(`RESULT PASS ${checks} checks: persistent native Tessera title loop on ${process.platform}`);
