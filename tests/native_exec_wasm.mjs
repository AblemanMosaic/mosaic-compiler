import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);
const Strict = require("../wasm/sh2-wasm-f64-strict.js");
const Plain = require("../wasm/sh2-wasm-f64.js");
const source = fs.readFileSync(path.join(root, "tests/native_exec_wasm.hlir"), "utf8");
const compiler = process.argv[2] || path.join(root, "build/mosaic-compiler.exe");
const strict = Strict.compile(source), plain = Plain.compile(source);
if (!Buffer.from(strict.bytes).equals(Buffer.from(plain.bytes))) throw Error("JS targets differ");
const self = spawnSync(compiler, [], {input: "(target wasm)\n" + source, maxBuffer: 1 << 24});
if (self.status !== 0 || !self.stdout.equals(Buffer.from(strict.bytes))) {
  throw Error("self-hosted WebAssembly differs");
}
for (const [target, compiled] of [[Strict, strict], [Plain, plain]]) {
  let instance, written;
  instance = target.instantiate(compiled, {mosaic_platform: {
    console_read() { throw Error("console_read unused"); },
    console_write(at, length) {
      written = Buffer.from(instance.memory().slice(at, at + length));
      return BigInt(length);
    },
    native_exec(imageAt, imageLength, stateAt, stateLength) {
      if (imageLength !== 32 || stateLength !== 48 || instance.memory()[imageAt] !== 7) {
        throw Error("native_exec region ABI differs");
      }
      const view = new DataView(instance.memory().buffer);
      if (view.getBigUint64(stateAt, true) !== 16n ||
          view.getBigUint64(stateAt + 24, true) !== 0n) {
        throw Error("native_exec state ABI differs");
      }
      view.setBigUint64(stateAt, 4n, true);
      view.setBigUint64(stateAt + 16, 12n, true);
      return 1n;
    },
  }});
  const result = instance.run(new Uint8Array());
  if (result.halt !== 0 || !written || written.length !== 24 ||
      written.readBigUInt64LE(0) !== 1n ||
      written.readBigUInt64LE(8) !== 4n ||
      written.readBigUInt64LE(16) !== 12n) throw Error("native_exec result differs");
}
for (const altered of [
  source.replace("(arena state 6 (record (word u64)))", "(arena state 6 (bytes))"),
  source.replace("(arena state 6 (record (word u64)))", "(arena state 6 (record (word f64)))"),
  source.replace("(arena state 6 (record (word u64)))", "(arena state 6 (record (lo u32) (hi u32)))"),
  source.replace("(arena image 32 (bytes))", "(arena image 1572865 (bytes))"),
  source.replace("(bind native_exec (class source) (params)", "(bind native_exec (class source) (params (x u64))"),
]) {
  for (const target of [Strict, Plain]) {
    let refused = false;
    try { target.compile(altered); } catch { refused = true; }
    if (!refused) throw Error("JS accepted malformed native_exec");
  }
  const native = spawnSync(compiler, [], {input: altered, maxBuffer: 1 << 24});
  if (native.status === 0 || (native.status & 255) !== 20) {
    throw Error("native compiler accepted malformed native_exec");
  }
}
console.log("RESULT PASS native_exec WebAssembly contract and five refusal shapes");
