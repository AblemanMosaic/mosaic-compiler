// The bounded window effect has the same accepted shape on native and WASM.
// Usage: node tests/system_window_shapes.mjs COMPILER
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {windowWasm, W, mosaic} from "./window_compiler.mjs";
import {fileURLToPath} from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const source = fs.readFileSync(path.join(root, "tests/system_window.hlir"), "utf8");
const native = mosaic(source);
assert.equal(native.status, 0, "native window fixture");
assert.ok(native.stdout.length > 4096, "native output");
windowWasm(source);

for (const [width, height, expected] of [
  [1n, 1n, "Y"], [320n, 240n, "Y"], [4096n, 4096n, "Y"],
  [0n, 240n, ""], [320n, 0n, ""], [5000n, 240n, ""],
  [240n, 5000n, ""], [4294967297n, 240n, ""],
  [240n, 4294967297n, ""]
]) {
  const changed = source.replace("(u64 8) (u64 320)", `(u64 8) (u64 ${width})`)
    .replace("(u64 16) (u64 240)", `(u64 16) (u64 ${height})`);
  const output = [];
  let instance;
  instance = W.instantiate(windowWasm(changed), {mosaic_platform: {
    console_read() { throw Error("unused console_read"); },
    console_write(at, length) {
      output.push(Buffer.from(instance.memory().slice(at, at + length)));
      return BigInt(length);
    },
    window_io(commandAt, commandLength, eventAt, eventLength) {
      assert.equal(commandLength, 2608);
      assert.equal(eventLength, 48);
      const view = new DataView(instance.memory().buffer);
      const operation = view.getBigUint64(commandAt, true);
      if (operation === 102n) return 1n;
      assert.equal(operation, 100n);
      assert.equal(view.getBigUint64(commandAt + 8, true), width);
      assert.equal(view.getBigUint64(commandAt + 16, true), height);
      return width >= 1n && width <= 4096n && height >= 1n && height <= 4096n ? 1n : 0n;
    },
  }});
  assert.equal(instance.run(new Uint8Array()).halt, 0);
  assert.equal(Buffer.concat(output).toString(), expected, `${width}x${height}`);
}

const lifecycleSource = fs.readFileSync(path.join(root, "tests/system_window_lifecycle.hlir"), "utf8");
const lifecycleWasm = windowWasm(lifecycleSource);
let lifecycleOpen = false;
let lifecycleCalls = 0;
const lifecycleOutput = [];
let lifecycleInstance;
lifecycleInstance = W.instantiate(lifecycleWasm, {mosaic_platform: {
  console_read() { throw Error("unused console_read"); },
  console_write(at, length) {
    lifecycleOutput.push(Buffer.from(lifecycleInstance.memory().slice(at, at + length)));
    return BigInt(length);
  },
  window_io(commandAt, commandLength, eventAt, eventLength) {
    assert.equal(commandLength, 2608);
    assert.equal(eventLength, 48);
    lifecycleCalls++;
    const view = new DataView(lifecycleInstance.memory().buffer);
    const operation = view.getBigUint64(commandAt, true);
    if (operation === 100n) {
      const width = view.getBigUint64(commandAt + 8, true);
      const height = view.getBigUint64(commandAt + 16, true);
      if (lifecycleOpen || width < 1n || width > 4096n || height < 1n || height > 4096n)
        return 0n;
      lifecycleOpen = true;
      return 1n;
    }
    assert.equal(operation, 102n);
    if (!lifecycleOpen) return 0n;
    lifecycleOpen = false;
    return 1n;
  },
}});
assert.equal(lifecycleInstance.run(new Uint8Array()).halt, 0);
assert.equal(Buffer.concat(lifecycleOutput).toString(), "Y");
assert.equal(lifecycleCalls, 8);
assert.equal(lifecycleOpen, false);

const textLimitSource = fs.readFileSync(path.join(root, "tests/system_window_text_limit.hlir"), "utf8");
const textLimitWasm = windowWasm(textLimitSource);
const textLengths = [];
let textReceipt;
let textInstance;
textInstance = W.instantiate(textLimitWasm, {mosaic_platform: {
  console_read() { throw Error("unused console_read"); },
  console_write(at, length) {
    textReceipt = Buffer.from(textInstance.memory().slice(at, at + length));
    return BigInt(length);
  },
  window_io(commandAt, commandLength, eventAt, eventLength) {
    assert.equal(commandLength, 2608);
    assert.equal(eventLength, 48);
    const view = new DataView(textInstance.memory().buffer);
    const operation = view.getBigUint64(commandAt, true);
    if (operation === 100n || operation === 102n) return 1n;
    assert.equal(operation, 1n);
    const length = view.getBigUint64(commandAt + 40, true);
    textLengths.push(length);
    assert.ok(textInstance.memory().slice(commandAt + 48, commandAt + 48 +
      Number(length <= 2560n ? length : 2560n)).every(byte => byte === 65));
    return length <= 2560n ? 1n : 0n;
  },
}});
assert.equal(textInstance.run(new Uint8Array()).halt, 0);
assert.deepEqual(textLengths, [0n, 255n, 256n, 2560n, 2561n]);
assert.deepEqual(textReceipt, Buffer.from([1, 1, 1, 1, 0]));

const app = fs.readFileSync(path.join(root, "apps/window_counter.hlir"), "utf8");
const appNative = mosaic(app);
assert.equal(appNative.status, 0, "standalone window application");
windowWasm(app);

const drawSource = fs.readFileSync(path.join(root, "tests/system_window_draw.hlir"), "utf8");
const operations = [];
const fills = [];
let drawEvents = 0;
let drawInstance;
drawInstance = W.instantiate(windowWasm(drawSource), {mosaic_platform: {
  console_read() { throw Error("unused console_read"); },
  console_write() { throw Error("unused console_write"); },
  window_io(commandAt, commandLength, eventAt, eventLength) {
    assert.equal(commandLength, 2608);
    assert.equal(eventLength, 48);
    const view = new DataView(drawInstance.memory().buffer);
    const word = (at) => view.getBigUint64(commandAt + at, true);
    const op = word(0);
    operations.push(op);
    if (op === 2n) fills.push([word(8), word(16), word(24), word(32), word(48)]);
    if (op === 104n) return 1n;
    if (op === 101n) {
      view.setBigUint64(eventAt, drawEvents++ === 0 ? 4n : 1n, true);
      return 48n;
    }
    if (op === 3n) {
      assert.deepEqual([word(8), word(16), word(48)], [170n, 20n, 65280n]);
      return word(24) > 0n && word(24) <= 4096n &&
             word(32) > 0n && word(32) <= 4096n ? 1n : 0n;
    }
    return 1n;
  },
}});
const drawResult = drawInstance.run(new Uint8Array());
assert.equal(drawResult.halt, 0);
assert.equal(drawResult.output.length, 16);
assert.equal(new DataView(drawResult.output.buffer).getBigUint64(0, true), 1n);
const colours = [[160n, 0n, 270n, 120n, 16777215n], [0n, 0n, 64n, 64n, 16711680n],
  [80n, 0n, 160n, 64n, 0n]];
assert.deepEqual(fills, [...colours, ...colours]);
const drawOps = [2n, 2n, 2n, 1n, 3n, 3n, 3n, 3n, 3n];
assert.deepEqual(operations, [100n, ...drawOps, 104n, 101n, ...drawOps, 104n, 101n, 102n]);

const keySource = fs.readFileSync(path.join(root, "tests/system_window_keychar.hlir"), "utf8");
const keyWasm = windowWasm(keySource);
for (const character of [97n, 65n]) {
  const keyRecords = [];
  const events = [[1n, 65n, 0n], [1n, 0n, character]];
  let keyInstance;
  keyInstance = W.instantiate(keyWasm, {mosaic_platform: {
    console_read(at, length) {
      assert.equal(length, 1);
      keyInstance.memory()[at] = 120;
      return 1n;
    },
    console_write(at, length) {
      assert.equal(length, 48);
      keyRecords.push(Buffer.from(keyInstance.memory().slice(at, at + length)));
      return 48n;
    },
    window_io(commandAt, commandLength, eventAt, eventLength) {
      assert.equal(commandLength, 2608);
      assert.equal(eventLength, 48);
      const view = new DataView(keyInstance.memory().buffer);
      const op = view.getBigUint64(commandAt, true);
      if (op === 100n || op === 102n) return 1n;
      assert.equal(op, 101n);
      const next = events.shift();
      assert.ok(next, "unexpected extra event poll");
      for (let k = 0; k < 6; k++) view.setBigUint64(eventAt + 8 * k, next[k] || 0n, true);
      return 48n;
    },
  }});
  assert.equal(keyInstance.run(new Uint8Array()).halt, 0);
  assert.equal(events.length, 0);
  assert.deepEqual(keyRecords.map(bytes => {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return [0, 8, 16, 24, 32, 40].map(at => view.getBigUint64(at, true));
  }),
    [[1n, 65n, 0n, 0n, 0n, 0n], [1n, 0n, character, 0n, 0n, 0n]]);
}

const pointerSource = fs.readFileSync(path.join(root, "tests/system_window_event.hlir"), "utf8");
const pointerWasm = windowWasm(pointerSource);
for (const [operation, x, y] of [[2n, -1n, -2n], [3n, -32768n, 32767n]]) {
  const records = [];
  let pointerInstance;
  pointerInstance = W.instantiate(pointerWasm, {mosaic_platform: {
    console_read(at, length) {
      assert.equal(length, 1);
      pointerInstance.memory()[at] = 120;
      return 1n;
    },
    console_write(at, length) {
      assert.equal(length, 48);
      records.push(Buffer.from(pointerInstance.memory().slice(at, at + length)));
      return 48n;
    },
    window_io(commandAt, commandLength, eventAt, eventLength) {
      assert.equal(commandLength, 2608);
      assert.equal(eventLength, 48);
      const view = new DataView(pointerInstance.memory().buffer);
      const op = view.getBigUint64(commandAt, true);
      if (op === 100n || op === 102n) return 1n;
      assert.equal(op, 101n);
      for (const [index, value] of [operation, 0n, 0n, x, y, 0n].entries())
        view.setBigUint64(eventAt + index * 8, BigInt.asUintN(64, value), true);
      return 48n;
    },
  }});
  assert.equal(pointerInstance.run(new Uint8Array()).halt, 0);
  assert.equal(records.length, 1);
  const view = new DataView(records[0].buffer, records[0].byteOffset);
  assert.deepEqual([0, 8, 16, 24, 32, 40].map(at => view.getBigUint64(at, true)),
    [operation, 0n, 0n, BigInt.asUintN(64, x), BigInt.asUintN(64, y), 0n]);
}

for (const [oldText, newText] of [
  ["(arena window_command 2608", "(arena window_command 2607"],
  ["(arena window_event 48", "(arena window_event 47"],
  ["(bind window_io (class source)", "(bind window_io (class sink)"],
]) {
  assert.ok(source.includes(oldText));
  const bad = source.replace(oldText, newText);
  const result = mosaic(bad);
  assert.notEqual(result.status, 0, newText);
  assert.equal(result.stdout.length, 0, newText);
  assert.throws(() => W.compile(bad), /refused/, newText);
}
console.log("RESULT PASS window binding, bounds/lifecycle, frame and input-event WASM parity");
