// Run the portable window gate with one host Mosaic compiler. The OS observers
// use a fresh private desktop on Windows and their own Xvfb servers on Linux.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {defaultNativeCompiler, nativeHostTarget} from "../tools/compiler-engine.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const host = nativeHostTarget();
if (!host || process.argv.length > 3) throw new Error("usage: node tests/window_contract.mjs [HOST_COMPILER]");
const compiler = path.resolve(process.argv[2] || defaultNativeCompiler(root));
const digest = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const binary = digest(compiler);
const app = path.join(root, "apps/window_counter.hlir");
const counter = digest(app);
function check(command, args) {
  const run = spawnSync(command, args, {cwd: root, windowsHide: true, encoding: "utf8",
    env: {...process.env, PYTHONOPTIMIZE: ""}, timeout: 240000});
  if (run.error) throw run.error;
  if (run.stdout) process.stdout.write(run.stdout);
  if (run.stderr) process.stderr.write(run.stderr);
  assert.equal(run.status, 0, args.join(" "));
  assert.match(run.stdout, /^RESULT PASS /m, args.join(" "));
}
for (const name of ["system_window_shapes", "window_counter_wasm", "window_failure_contract"])
  check(process.execPath, ["tests/" + name + ".mjs", compiler]);
if (host === "win64") {
  check("python", ["-B", "tools/run_window_test_isolated.py", "--suite", compiler]);
} else {
  for (const [name, ...args] of [["open"], ["open_bounds"], ["open", "--auth"],
    ["open", "--home-auth"], ["draw"], ["draw", "--long-text"], ["counter"], ["keychar"]])
    check("python3", ["-B", "tests/linux_window_" + name + ".py", compiler, ...args]);
}
assert.equal(digest(compiler), binary);
assert.equal(digest(app), counter);
console.log("RESULT PASS portable window contract", host, "compiler", binary, "counter", counter);
