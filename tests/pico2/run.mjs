// The Pico 2 firmware tests: see tests/firmware.mjs.
//   node tests/pico2/run.mjs COMPILER CASES [PART/PARTS]
import { firmware } from "../firmware.mjs";

firmware({ target: "pico2", name: "Pico 2", cells: 66000, step: 64, wrong: ok => {
  // at: a place in the image, in the file 32 bytes into its block; start: where the program starts
  const at = k => 512 * (k >> 8) + 32 + (k & 255), start = ok.readUInt32LE(at(4)) - 0x20000001;
  const word = (k, v) => { const b = Buffer.from(ok); b.writeUInt32LE(v >>> 0, at(k)); return b; };
  // Thumb-2 instructions, as pairs of halfwords, over the start
  const begin = (...halves) => { const b = Buffer.from(ok); halves.forEach((h, i) => b.writeUInt16LE(h, at(start + 2 * i))); return b; };
  const file = (k, v) => { const b = Buffer.from(ok); b.writeUInt32LE(v >>> 0, k); return b; };
  return [["a wrong family", file(28, 0xe48bff56), 17], ["a block for flash memory", file(12, 0x10000000), 17],
    ["a cut file", ok.subarray(0, ok.length - 512), 17], ["no image block", word(64, 0), 17], ["an even entry", word(4, 0x20000000 + start), 17],
    ["udiv", begin(0xfbb0, 0xf0f1), 12], ["a store of sp", begin(0xf8c0, 0xd000), 12], ["a branch after it", begin(0xbf08, 0xe7fe), 12],
    ["a store outside RAM", begin(0xf04f, 0x0000, 0xf8c0, 0x0000), 14], ["a store over the program", begin(0xf04f, 0x5000, 0xf8c0, 0x0000), 14],
    ["a misaligned stack", begin(0xf2ad, 0x0d02), 12], ["a byte sent before the start is done", begin(0xf240, 0x0000, 0xf2c4, 0x0007, 0xf8c0, 0x0000), 15]];
} });
