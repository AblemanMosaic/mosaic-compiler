// The ESP32 firmware tests: see tests/firmware.mjs.
//   node tests/esp32/run.mjs COMPILER CASES [PART/PARTS]
import { firmware } from "../firmware.mjs";

firmware({ target: "esp32", name: "ESP32", cells: 41000, step: 8, wrong: ok => {
  const seal = b => { let s = 0xef; const n = b.readUInt32LE(28); for (let i = 32; i < 32 + n; i++) s ^= b[i]; b[b.length - 1] = s; return b; };
  const begin = (...words) => { const b = Buffer.from(ok); words.forEach((w, i) => b.writeUIntLE(w, 32 + 3 * i, 3)); return seal(b); };
  const cut = Buffer.from(ok); cut[100] ^= 1;
  return [["a damaged image", cut, 17], ["muluh", begin(0xa20000), 12], ["l32r", begin(0x000021), 12],
    ["a misaligned load", begin(0x01a032, 0x002322), 13], ["a store outside data RAM", begin(0x00a432, 0x0133c0, 0x006322), 14],
    ["a byte sent while the watchdogs run", begin(0x00a632, 0x0133c0, 0x006322), 15], ["a division by zero", begin(0x00a032, 0xc22230), 16]];
} });
