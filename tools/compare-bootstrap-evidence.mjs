// Join the two host bootstrap records and compare them with this source snapshot.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {fileURLToPath} from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const sha256 = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const [windowsPath, linuxPath, windowsShaPath] = process.argv.slice(2);
if (!windowsPath || !linuxPath || !windowsShaPath) {
  console.error("usage: node tools/compare-bootstrap-evidence.mjs WINDOWS.json LINUX.json WINDOWS.sha256");
  process.exit(2);
}
try {
  const windows = JSON.parse(fs.readFileSync(windowsPath));
  const linux = JSON.parse(fs.readFileSync(linuxPath));
  for (const [record, host, source] of [
    [windows, "win32", "source/win64-growable-compiler-v1.hlir"],
    [linux, "linux", "source/growable-compiler-v1.hlir"],
  ]) {
    assert.equal(record.schema, "mosaic.native-fixedpoint.v1");
    assert.equal(record.host, host);
    assert.equal(record.identical, true);
    assert.equal(record.source, source);
    assert.equal(record.sourceSha256, sha256(fs.readFileSync(path.join(root, source))));
    assert.equal(record.seed, "wasm/sh2-wasm-f64-strict.js");
    assert.equal(record.seedSha256, sha256(fs.readFileSync(path.join(root, record.seed))));
    assert.match(record.compilerSha256, /^[0-9a-f]{64}$/);
  }
  assert.equal(windows.seedSha256, linux.seedSha256);
  const expectedWindows = fs.readFileSync(windowsShaPath, "utf8").trim().split(/\s+/)[0];
  assert.equal(windows.compilerSha256, expectedWindows);
  const joined = {schema: "mosaic.native-bootstrap-pair.v1", sourceSeedSha256: windows.seedSha256,
    windows: {sourceSha256: windows.sourceSha256, compilerSha256: windows.compilerSha256,
      compilerBytes: windows.compilerBytes, fixedPoint: true},
    linux: {sourceSha256: linux.sourceSha256, compilerSha256: linux.compilerSha256,
      compilerBytes: linux.compilerBytes, fixedPoint: true}};
  console.log(JSON.stringify(joined));
} catch (error) { console.error("bootstrap evidence: " + error.message); process.exitCode = 1; }
