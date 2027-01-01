// The serial protocol of esp32 and pico2 programs (ESP32-TARGET.md), for a host: bytes only, no port.
const sum = b => { let s = 1; for (const x of b) s = (Math.imul(s, 31) + x) >>> 0; return s; };
const u32 = (...n) => { const b = Buffer.alloc(4 * n.length); n.forEach((v, i) => b.writeUInt32LE(v >>> 0, 4 * i)); return b; };

// the request for one run with these input bytes
export function request(input) {
  const body = Buffer.concat([u32(input.length, ~input.length), input]);
  return Buffer.concat([Buffer.from("MOS>"), body, u32(sum(body))]);
}
// the start message at or after the beginning of b: its limits, and the length up to its end; or null
export function ready(b) {
  const at = b.indexOf("MOS!");
  if (at < 0 || b.length < at + 16 || sum(b.subarray(at + 4, at + 12)) !== b.readUInt32LE(at + 12)) return null;
  return { input: b.readUInt32LE(at + 4), output: b.readUInt32LE(at + 8), length: at + 16 };
}
// the first answer in b: {status, out, length}, null while it is not complete; throws on a wrong sum
export function answer(b) {
  const at = b.indexOf("MOS<");
  if (at < 0 || b.length < at + 12) return null;
  const n = b.readUInt32LE(at + 8), end = at + 12 + n;
  if (b.length < end + 4) return null;
  if (sum(b.subarray(at + 4, end)) !== b.readUInt32LE(end)) throw new Error("a damaged answer");
  return { status: b.readUInt32LE(at + 4), out: b.subarray(at + 12, end), length: end + 4 };
}
// every answer in b
export function answers(b) {
  const all = [];
  for (let a; (a = answer(b)); b = b.subarray(a.length)) all.push(a);
  return all;
}
