// Refresh a local source snapshot, reusing verified binaries or taking a new fixed-point pair.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const [outputArg, evidenceArg, coreBase, mode, crossWindowsArg] = process.argv.slice(2);
if (!outputArg || !evidenceArg || !coreBase || ![5, 7].includes(process.argv.length))
  throw new Error("usage: node tools/refresh-local-snapshot.mjs OUT_DIR EVIDENCE_FILE CORE_BASE_REV [--new-core CROSS_WINDOWS_BINARY]");
const outputDir = path.resolve(outputArg);
const manifestPath = path.join(outputDir, "mosaic-compiler-latest-local.json");
const evidencePath = path.resolve(evidenceArg);
const sha256 = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const git = args => {
  const done = spawnSync("git", args, {cwd: root, maxBuffer: 64 << 20, windowsHide: true});
  if (done.error || done.status !== 0)
    throw new Error(`git ${args[0]} failed: ${done.error?.message || done.stderr.toString()}`);
  return done.stdout;
};
assert.ok(fs.statSync(outputDir).isDirectory(), "output directory must exist");
assert.equal(git(["status", "--porcelain"]).length, 0, "commit the worktree before refreshing");
const coreChanged = git(["diff", "--name-only", coreBase, "HEAD", "--", "source"]).length > 0;
assert.equal(Boolean(mode), coreChanged,
  coreChanged ? "compiler source changed; provide --new-core and a cross-host Windows build" :
    "compiler source is unchanged; reuse the prior verified binaries");
if (coreChanged) assert.equal(mode, "--new-core");
const prior = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
assert.equal(prior.schema, "mosaic.compiler-local-snapshot.v1");
assert.equal(prior.publication, "local");
const previousBinary = key => {
  const item = prior.artifacts[key];
  const bytes = fs.readFileSync(path.join(outputDir, item.file));
  assert.equal(sha256(bytes), item.sha256, `prior ${key} hash changed`);
  return bytes;
};
const newBinary = (host, file, source) => {
  const record = JSON.parse(fs.readFileSync(path.join(root, `build/native-bootstrap-${host}.json`), "utf8"));
  const bytes = fs.readFileSync(path.join(root, file));
  assert.equal(record.schema, "mosaic.native-fixedpoint.v1");
  assert.equal(record.host, host);
  assert.equal(record.source, source);
  assert.equal(record.sourceSha256, sha256(fs.readFileSync(path.join(root, source))));
  assert.equal(record.compilerSha256, sha256(bytes));
  assert.equal(record.compilerBytes, bytes.length);
  assert.equal(record.identical, true);
  return bytes;
};
const windows = coreChanged ? newBinary("win32", "build/mosaic-compiler.exe",
  "source/win64-growable-compiler-v1.hlir") : previousBinary("windowsCompiler");
const linux = coreChanged ? newBinary("linux", "build/mosaic-compiler-linux",
  "source/growable-compiler-v1.hlir") : previousBinary("linuxCompiler");
if (coreChanged) assert.equal(sha256(fs.readFileSync(path.resolve(crossWindowsArg))), sha256(windows),
  "Ubuntu and Windows produced different Windows compiler bytes");
const evidence = fs.readFileSync(evidencePath, "utf8").trim();
assert.ok(evidence.length > 0, "evidence must not be empty");
const revision = git(["rev-parse", "--short=7", "HEAD"]).toString().trim();
const fullRevision = git(["rev-parse", "HEAD"]).toString().trim();
const source = git(["archive", "--format=zip", "HEAD"]);
assert.ok(source.length > 0, "source archive must not be empty");
assert.deepEqual(git(["archive", "--format=zip", "HEAD"]), source,
  "source archive did not reproduce byte-for-byte");
const artifacts = {
  sourceZip: {file: `mosaic-compiler-latest-local-${revision}.zip`, sha256: sha256(source)},
  windowsCompiler: {file: `mosaic-compiler-win64-${revision}.exe`, sha256: sha256(windows)},
  linuxCompiler: {file: `mosaic-compiler-linux-${revision}`, sha256: sha256(linux)}
};
for (const [item, bytes] of [[artifacts.sourceZip, source],
  [artifacts.windowsCompiler, windows], [artifacts.linuxCompiler, linux]]) {
  const destination = path.join(outputDir, item.file);
  if (fs.existsSync(destination))
    assert.equal(sha256(fs.readFileSync(destination)), item.sha256,
      `existing ${item.file} has different bytes`);
  else fs.writeFileSync(destination, bytes);
  assert.equal(sha256(fs.readFileSync(destination)), item.sha256);
}
const record = {schema: prior.schema, revision, fullRevision,
  publication: "local", artifacts, evidence};
fs.writeFileSync(manifestPath, JSON.stringify(record, null, 2) + "\n");
assert.equal(JSON.parse(fs.readFileSync(manifestPath, "utf8")).fullRevision, fullRevision);
console.log(`RESULT PASS local snapshot ${revision}, source ${artifacts.sourceZip.sha256}, ` +
  `Windows ${artifacts.windowsCompiler.sha256}, Linux ${artifacts.linuxCompiler.sha256}`);
