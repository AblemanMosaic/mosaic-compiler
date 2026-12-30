// Deterministic WebAssembly embedder for the declared native file example.
export function makeHost() {
  let instance;
  const calls = [];
  let output = new Uint8Array();
  const data = new TextEncoder().encode("Mosaic file read\n");
  const imports = {mosaic_platform: {
    console_read() { throw Error("unused console_read"); },
    clock_ms() { throw Error("unused clock_ms"); },
    file_read(pathAt, pathSize, at, size) {
      const name = instance.memory().subarray(pathAt, pathAt + pathSize);
      if (name.at(-1) !== 0 || new TextDecoder().decode(name.subarray(0, -1)) !== "tests/system-file-data.txt")
        throw Error("wrong declared path");
      const count = Math.min(data.length, size);
      instance.memory().set(data.subarray(0, count), at);
      calls.push("file_read " + count);
      return BigInt(count);
    },
    console_write(at, size) {
      output = instance.memory().slice(at, at + size);
      calls.push("console_write " + size);
      return BigInt(size);
    },
  }};
  return {imports, calls, attach(x) { instance = x; }, get output() { return output; }};
}
