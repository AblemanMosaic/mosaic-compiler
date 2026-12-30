// Compare builds from two paths and two controlled environment settings.
// Usage: node tools/repro-check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const listed = spawnSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
  {cwd: root, maxBuffer: 4 * 1024 * 1024});
// A Windows linked worktree has a .git pointer with a Windows path that Ubuntu
// under WSL cannot read. Source archives also have no .git. In those cases copy
// the source tree, excluding generated folders, instead of losing the check.
const excluded = new Set([".git", "build", "qualification", "node_modules", "__pycache__", ".pytest_cache"]);
const walk = (folder, relative = "") => fs.readdirSync(folder, {withFileTypes: true}).flatMap(entry => {
  if (excluded.has(entry.name)) return [];
  const name = path.join(relative, entry.name), absolute = path.join(folder, entry.name);
  if (entry.isDirectory()) return walk(absolute, name);
  return entry.isFile() ? [name] : [];
});
const inventory = !listed.error && listed.status === 0 ? "git" : "source-tree";
const files = inventory === "git" ? listed.stdout.toString("utf8").split("\0").filter(Boolean) : walk(root);
if (!files.length) throw new Error("no source files found");
const base = path.join(root, "build");
fs.mkdirSync(base, {recursive: true});
const variants = [
  {label: "short-utc", prefix: "repro-a-", env: {TZ: "UTC", LANG: "C", LC_ALL: "C", SOURCE_DATE_EPOCH: "1"}},
  {label: "long-pacific", prefix: "repro-a-longer-source-directory-name-", env:
    {TZ: "Pacific/Auckland", LANG: "en_US.UTF-8", LC_ALL: "en_US.UTF-8", SOURCE_DATE_EPOCH: "1893456000"}},
];
const results = [];
for (const variant of variants) {
  const copy = fs.mkdtempSync(path.join(base, variant.prefix));
  for (const name of files) {
    const source = path.join(root, name), destination = path.join(copy, name);
    fs.mkdirSync(path.dirname(destination), {recursive: true});
    fs.copyFileSync(source, destination);
  }
  const run = spawnSync(process.execPath, [path.join(copy, "tools/repro-build.mjs")],
    {cwd: copy, env: {...process.env, ...variant.env}, encoding: "utf8", timeout: 120000,
      maxBuffer: 2 * 1024 * 1024});
  if (run.error) throw run.error;
  if (run.status !== 0) throw new Error(`${variant.label}: ${run.stderr || run.stdout}`);
  results.push({label: variant.label, path_length: copy.length, env: variant.env,
    hashes: JSON.parse(run.stdout.trim())});
}
assert.deepEqual(results[0].hashes, results[1].hashes, "build outputs depend on path or environment");
console.log(JSON.stringify({schema: "mosaic.repro-check.v1", platform: process.platform,
  node: process.version, inventory, files: files.length, variants: results, equal: true}));
