// Canonical Native Haskell admission and lowering against the retained profile.
import assert from "node:assert/strict";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
let cases = 0;
let canonical = 0;
for (const seed of [20261231, 20270101, 20270102, 20270103]) {
  const result = spawnSync(process.execPath,
    ["tools/haskell-native-admission-differential.mjs", String(seed)],
    {cwd: root, encoding: "utf8", maxBuffer: 1 << 20});
  assert.equal(result.status, 0, `${seed}: ${result.stdout}\n${result.stderr}`);
  const record = JSON.parse(result.stdout.trim());
  assert.equal(record.seed, seed);
  assert.equal(record.bases, 6);
  assert.equal(record.extraAdmission, 0);
  assert.equal(record.missingAdmission, 0);
  assert.equal(record.loweringMismatch, 0);
  assert.equal(record.nativeAccepted, record.canonical);
  assert.ok(record.canonical > 0);
  cases += record.cases;
  canonical += record.canonical;
}
console.log(`RESULT PASS ${cases} edited Native Haskell admission cases, ${canonical} canonical, on ${process.platform}`);
