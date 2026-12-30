// The WebAssembly side of native/typed_demo.c: the same host functions in JavaScript, the same text.
//   node native/typed_demo.mjs <platform_demo.wasm> <fuel> <input capacity> [trace.json] [cells.bin] [total cells]
import fs from "node:fs";
const [file, fuel, given, tracePath, cellsPath, totalCells] = process.argv.slice(2);
const lines = [], cell = new DataView(new ArrayBuffer(8)), M64 = (1n << 64n) - 1n;
const trace = [];
let x, frame = 0;
const bytes = (at, n) => new Uint8Array(x.memory.buffer, at, n);
const fold = (at, n) => { let h = 0xcbf29ce484222325n; for (const b of bytes(at, n)) h = (h ^ BigInt(b)) * 0x100000001b3n & M64; return h.toString(16).padStart(16, "0"); };
const bits = v => { cell.setFloat64(0, v); return cell.getBigUint64(0).toString(16).padStart(16, "0"); };
const rawBits = v => { cell.setFloat64(0, v); return cell.getBigUint64(0).toString(); };
const note = (index, scalar, read, written, result) =>
  trace.at(-1).push([index, scalar, read, written, result]);
x = new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(file)), { mosaic_platform: {
  gfx_upload: (slot, count, at, n) => {
    note(0, [slot.toString(), count.toString()], Buffer.from(bytes(at, n)).toString("hex"), null, "0");
    lines.push(`gfx_upload ${slot} ${count} ${fold(at, n)} ${n}`);
  },
  gfx_draw: (first, count, scale) => {
    note(1, [first.toString(), count.toString(), rawBits(scale)], null, null, "0");
    lines.push(`gfx_draw ${first} ${count} ${bits(scale)}`);
  },
  text_draw: (px, py, n, at, length) => {
    note(2, [rawBits(px), rawBits(py), n.toString()], Buffer.from(bytes(at, length)).toString("hex"), null, "0");
    lines.push(`text_draw ${bits(px)} ${bits(py)} ${n} ${fold(at, length)} ${length}`);
  },
  clock_ms: () => {
    const value = 16.5 * frame + 0.25;
    note(3, [], null, null, rawBits(value));
    return value;
  },
  input_poll: (limit, at, length) => {
    const n = frame * 7 % (Number(limit) + 1), view = new DataView(x.memory.buffer, at, length);
    for (let k = 0; k < n; k++) { view.setBigUint64(16 * k, BigInt(frame + k), true); view.setFloat64(16 * k + 8, (frame * 3 + k) / 8, true); }
    const value = BigInt(16 * n);
    note(4, [limit.toString()], null, Buffer.from(bytes(at, Number(value))).toString("hex"), value.toString());
    return value;
  },
  store_get: (key, label, labelLength, at, length) => {
    const to = bytes(at, length);
    for (let k = 0; k < length; k++) to[k] = Number(key) * 5 + k;
    note(5, [key.toString()], Buffer.from(bytes(label, labelLength)).toString("hex"),
         Buffer.from(to).toString("hex"), BigInt(length).toString());
    lines.push(`store_get ${key} ${fold(label, labelLength)}`);
    return BigInt(length);
  } } }).exports;
for (frame = 0; frame < 200; frame++) {
  trace.push([]);
  new DataView(x.memory.buffer).setBigUint64(0, BigInt(frame), true);
  x.inputLength.value = 8n; x.fuel.value = BigInt(fuel); x.halt.value = 0;
  let n;
  try { n = Number(x.run()); } catch (error) { if (!x.halt.value) throw error; n = -x.halt.value; }
  lines.push(`run ${n} ${x.fuel.value} ${n > 0 ? Buffer.from(bytes(Number(given), n)).toString("hex") : ""}`);
}
if (tracePath) fs.writeFileSync(tracePath, JSON.stringify(trace));
if (cellsPath) fs.writeFileSync(cellsPath, Buffer.from(bytes(0, Number(totalCells) * 8)));
process.stdout.write(lines.join("\n") + "\n");
