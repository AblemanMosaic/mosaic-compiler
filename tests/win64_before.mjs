// Pins of x64 Windows programs made by r038 and before stay as they are. Since then five bytes of
// every console program have changed on purpose: the checks of what GetStdHandle, ReadFile,
// GetLastError and WriteFile give (tests/win64_returns.mjs). win64Before puts the old five back, so
// a pin still finds any other difference. The runtime comes first in the code, so each byte has one
// place in every console program. Bytes that do not have all five are returned as they are.
const CHANGED = [[4276, 0x8e, 0x84], [4306, 0x40, 0x48], [4334, 0x40, 0x48], [4397, 0x8e, 0x84], [4427, 0x40, 0x48]];
export function win64Before(bytes) {
  if (bytes.toString("latin1", 0, 2) !== "MZ" || CHANGED.some(([at, now]) => bytes[at] !== now)) return bytes;
  const out = Buffer.from(bytes);
  for (const [at, , then] of CHANGED) out[at] = then;
  return out;
}
