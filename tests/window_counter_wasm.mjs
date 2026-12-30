// Replay the compiler-owned window app through the declared WebAssembly effect.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {counterReplay} from "./window_compiler.mjs";
import {fileURLToPath} from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const source = fs.readFileSync(path.join(root, "apps/window_counter.hlir"), "utf8");
const counter = counterReplay(source);
function replay(events, count, colours, redraws) {
  const fills = [], calls = [];
  let at = 0, instance;
  instance = counter({mosaic_platform: {
    console_read() { throw Error("unused console_read"); },
    console_write() { throw Error("unused console_write"); },
    window_io(commandAt, commandLength, eventAt, eventLength) {
      assert.equal(commandLength, 2608);
      assert.equal(eventLength, 48);
      const memory = instance.memory();
      const view = new DataView(memory.buffer);
      const word = (offset) => view.getBigUint64(commandAt + offset, true);
      const op = word(0);
      calls.push(op);
      if (op === 100n) assert.deepEqual([word(8), word(16), word(24)], [320n, 240n, 1n]);
      if (op === 100n || op === 102n) return 1n;
      if (op === 104n) return 1n;
      if (op === 101n) {
        assert.ok(at < events.length, "poll after close");
        const event = events[at++];
        if (!event) return 0n;
        for (let i = 0; i < 6; i++) view.setBigUint64(eventAt + 8 * i, event[i] || 0n, true);
        return 48n;
      }
      if (op === 2n) fills.push([word(8), word(16), word(24), word(32), word(48)]);
      if (op === 1n) {
        assert.deepEqual([word(8), word(16), word(24), word(32), word(40)],
          [(20n << 16n) | 80n, 0n, 16777215n, 0n, 6n]);
        assert.equal(Buffer.from(memory.slice(commandAt + 48, commandAt + 54)).toString(), "Mosaic");
      }
      assert.ok(op === 1n || op === 2n, `operation ${op}`);
      return 1n;
    },
  }});
  const result = instance.run(new Uint8Array());
  assert.equal(result.halt, 0);
  assert.equal(result.output.length, 16);
  const output = new DataView(result.output.buffer, result.output.byteOffset);
  assert.equal(output.getBigUint64(0, true), count);
  assert.equal(output.getBigUint64(8, true), BigInt(events.length));
  assert.deepEqual(fills, colours.map(rgb => [0n, 0n, 320n, 240n, rgb]));
  assert.equal(at, events.length);
  const expected = [100n, 2n, 1n];
  for (let i = 0; i < events.length; i++) {
    expected.push(104n, 101n);
    if (redraws.includes(i)) expected.push(2n, 1n);
  }
  assert.deepEqual(calls, [...expected, 102n]);
}
const close = [6n], paint = [4n], down = [1n, 40n], click = [2n, 0n, 0n, 100n, 100n];
replay([paint, down, click, close], 2n, [255n, 255n, 16711680n, 65280n], [0, 1, 2]);
// A poll with no event must not replay a prior key. Character, other
// virtual key and right-click events leave the application count alone.
replay([down, null, [1n, 0n, 65n], [1n, 65n], [3n], paint, close],
  1n, [255n, 16711680n, 16711680n], [0, 5]);
replay([close], 0n, [255n], []);
replay(Array(256).fill(null), 0n, [255n], []);
// The longest possible trace redraws after every poll and fills the replay input.
replay(Array(256).fill(down), 256n,
  [255n, ...Array.from({length: 256}, (_, i) => i % 2 ? 65280n : 16711680n)],
  Array.from({length: 256}, (_, i) => i));
console.log("RESULT PASS five WebAssembly counter traces and Native replays with three controls");
