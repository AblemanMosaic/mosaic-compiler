// The host of examples/23_multi_bind.hlir: two JavaScript functions the module imports.
//
// After its declared arguments a function gets, for every reads region in the order of the bind
// form and then for every writes region, the region's byte offset in the module's memory and
// its byte length, as plain numbers. load writes two regions; its result is a plain number
// (how many pairs), not a count of bytes. Use as examples/14_platform.host.mjs.
export function makeHost(message) {
  const bytes = new TextEncoder().encode(message);
  const calls = [];
  let instance = null;
  const hex = view => Array.from(view, b => b.toString(16).padStart(2, "0")).join("");
  const imports = {mosaic_platform: {
    // (bind load (class source) (params (limit u64)) (returns u64) (writes keys vals))
    load(limit, keysOffset, keysLength, valsOffset, valsLength) {
      const memory = instance.memory();
      const count = Math.min(bytes.length, Number(limit), keysLength, valsLength / 8);
      const vals = new DataView(memory.buffer, valsOffset, valsLength);
      for (let k = 0; k < count; k++) {
        memory[keysOffset + k] = bytes[k];
        vals.setBigUint64(8 * k, BigInt(k + 1), true);       // a u64 record: 8 bytes, low byte first
      }
      calls.push("load " + limit + " -> " + count);
      return BigInt(count);
    },
    // (bind store (class sink) (params (count u64)) (reads title keys sums))
    store(count, titleOffset, titleLength, keysOffset, keysLength, sumsOffset, sumsLength) {
      const memory = instance.memory(), n = Number(count);
      const view = (offset, length, bytes) => memory.subarray(offset, offset + Math.min(bytes, length));
      calls.push("store " + count + " " + hex(view(titleOffset, titleLength, titleLength)) + " " +
                 hex(view(keysOffset, keysLength, n)) + " " + hex(view(sumsOffset, sumsLength, 8 * n)));
    },
  }};
  return {imports, calls, attach(x) { instance = x; }};
}
