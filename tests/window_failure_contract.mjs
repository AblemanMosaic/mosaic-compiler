// Fixed failure responses for the compiler-owned window application's declared effect.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {windowWasm, W, mosaic, counterReplay} from "./window_compiler.mjs";
import {fileURLToPath} from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const source = fs.readFileSync(path.join(root, "apps/window_counter.hlir"), "ascii");
const counter = counterReplay(source);
const failures = [[100n, 24], [2n, 28], [1n, 29], [104n, 25], [102n, 26]];
let checks = 0;
for (const [failedOperation, expectedHalt] of failures) {
  const called = [];
  let instance;
  instance = counter({mosaic_platform: {
    console_read() { throw new Error("unused console_read"); },
    console_write() { throw new Error("unused console_write"); },
    window_io(commandAt, commandLength, eventAt, eventLength) {
      assert.equal(commandLength, 2608);
      assert.equal(eventLength, 48);
      const memory = instance.memory();
      const view = new DataView(memory.buffer);
      const operation = view.getBigUint64(commandAt, true);
      called.push(operation);
      if (operation === failedOperation) return 0n;
      if (operation === 101n) {
        view.setBigUint64(eventAt, 6n, true); // close event
        return 48n;
      }
      return 1n;
    },
  }});
  const result = instance.run(new Uint8Array());
  assert.equal(result.halt, expectedHalt);
  assert.equal(result.output.length, 0);
  const order = [100n, 2n, 1n, 104n, 101n, 102n];
  assert.deepEqual(called, order.slice(0, order.indexOf(failedOperation) + 1));
  checks += 3;
}
const portableSource = fs.readFileSync(path.join(root, "tests/system_window_portable.hlir"), "ascii");
let opened = false;
let portableInstance;
let portableOutput = Buffer.alloc(0);
portableInstance = W.instantiate(windowWasm(portableSource), {mosaic_platform: {
  console_read() { throw new Error("unused console_read"); },
  console_write(at, length) {
    portableOutput = Buffer.from(portableInstance.memory().slice(at, at + length));
    return BigInt(length);
  },
  window_io(commandAt, commandLength, eventAt, eventLength) {
    assert.equal(commandLength, 2608);
    assert.equal(eventLength, 48);
    const view = new DataView(portableInstance.memory().buffer);
    const field = (offset) => view.getBigUint64(commandAt + offset, true);
    const operation = field(0);
    if (operation === 100n) {
      if (opened || field(8) < 1n || field(8) > 4096n || field(16) < 1n || field(16) > 4096n) return 0n;
      opened = true;
      return 1n;
    }
    if (operation === 102n) {
      if (!opened) return 0n;
      opened = false;
      return 1n;
    }
    if (!opened) return 0n;
    if (operation === 2n) return 1n;
    if (operation === 3n) return field(24) >= 1n && field(24) <= 4096n &&
      field(32) >= 1n && field(32) <= 4096n ? 1n : 0n;
    if (operation === 1n) return field(40) <= 2560n ? 1n : 0n;
    return 0n;
  },
}});
const portableResult = portableInstance.run(new Uint8Array());
assert.equal(portableResult.halt, 0);
assert.deepEqual(portableOutput, Buffer.from([0, 1, 0, 1, 0, 0, 1, 1, 1, 0, 0, 0, 1, 1]));
assert.equal(opened, false);
checks += 3;
if (process.platform === "linux") {
  const made = mosaic(source);
  assert.equal(made.status, 0);
  const program = path.join(root, "build/window-failure-no-display");
  fs.writeFileSync(program, made.stdout);
  fs.chmodSync(program, 0o700);
  const executed = spawnSync(program, [], {input: Buffer.alloc(0),
    env: {...process.env, DISPLAY: ":65535", XAUTHORITY: path.join(root, "build/no-xauthority-file")},
    timeout: 10000});
  assert.equal(executed.status, 24);
  assert.equal(executed.stdout.length, 0);
  assert.equal(executed.stderr.length, 0);
  checks += 4;
}
console.log(`RESULT PASS ${checks} window failure checks including Native counter replay on ${process.platform}`);
