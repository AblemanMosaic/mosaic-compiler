// Core v1's public, deterministic source and execution cases.
// Usage: node conformance/core-v1/run.mjs NATIVE_COMPILER
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {checkProfile} from "../../tools/profile.mjs";

const folder = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(path.dirname(folder));
const compiler = process.argv[2] && path.resolve(process.argv[2]);
if (!compiler || !fs.existsSync(compiler) || !["win32", "linux"].includes(process.platform))
  throw new Error("usage: node conformance/core-v1/run.mjs NATIVE_COMPILER (Windows or Linux)");
const W = createRequire(import.meta.url)(path.join(root, "wasm/sh2-wasm-f64-strict.js"));
const manifest = JSON.parse(fs.readFileSync(path.join(folder, "cases.json"), "utf8"));
assert.equal(manifest.schema, "mosaic.core.conformance.v1");
const work = path.join(root, "build", "conformance-core-v1");
fs.mkdirSync(work, {recursive: true});
const compile = source => {
  const result = spawnSync(compiler, [], {input: source, maxBuffer: 32 * 1024 * 1024});
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `compiler refused with ${result.status}`);
  return result.stdout;
};
let checked = 0, runs = 0;
for (const item of manifest.cases) {
  const source = fs.readFileSync(path.join(folder, item.file));
  const error = checkProfile(source, "core");
  if (!item.accept) {
    assert.ok(error, `${item.id}: profile accepted a refusal case`);
    assert.ok(error.message.includes(item.message), `${item.id}: ${error.message}`);
    checked++;
    continue;
  }
  assert.equal(error, null, `${item.id}: ${error?.message}`);
  const strict = W.compile(source.toString("ascii"));
  const wasm = compile(Buffer.concat([Buffer.from("(target wasm)\n"), source]));
  assert.deepEqual(wasm, Buffer.from(strict.bytes), `${item.id}: WebAssembly bytes differ`);
  const native = path.join(work, item.id + (process.platform === "win32" ? ".exe" : ".elf"));
  fs.writeFileSync(native, compile(source));
  if (process.platform === "linux") fs.chmodSync(native, 0o755);
  for (const row of item.runs) {
    const input = Buffer.from(row.input_hex, "hex");
    const expected = Buffer.from(row.output_hex, "hex");
    const web = W.instantiate(strict).run(input);
    const host = spawnSync(native, [], {input, maxBuffer: 1024 * 1024, timeout: 10000});
    if (host.error) throw host.error;
    assert.equal(web.halt, row.halt, `${item.id}: WebAssembly halt`);
    assert.deepEqual(Buffer.from(web.output), expected, `${item.id}: WebAssembly output`);
    assert.equal(host.status, row.halt, `${item.id}: native halt`);
    assert.deepEqual(host.stdout, expected, `${item.id}: native output`);
    runs++;
  }
  checked++;
}
console.log(`RESULT PASS Core v1 conformance on ${process.platform}: ${checked} source cases, ${runs} native/WebAssembly runs`);
