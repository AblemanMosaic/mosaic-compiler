// Node is the test carrier; the checked script rebuilds with the Native compiler alone.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const windows = process.platform === "win32";
if (!windows && process.platform !== "linux") throw new Error("Native fixed point needs Windows or Linux");
const compiler = path.join(root, "build", windows ? "mosaic-compiler.exe" : "mosaic-compiler-linux");
const script = path.join(root, windows ? "native/check-fixedpoint.ps1" : "native/check-fixedpoint.sh");
const run = executable => spawnSync(windows ? "powershell.exe" : "bash",
  windows ? ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "-Compiler", executable] :
    [script, executable], {cwd: root, encoding: "utf8", maxBuffer: 1 << 20});
const expected = crypto.createHash("sha256").update(fs.readFileSync(compiler)).digest("hex");
const accepted = run(compiler);
if (accepted.error) throw accepted.error;
assert.equal(accepted.status, 0, accepted.stderr);
assert.equal(accepted.stdout.trim(), `Native fixed point PASS ${windows ? "win32" : "linux"} ${expected}`);
const missing = run(path.join(root, "build", "compiler-absent"));
assert.notEqual(missing.status, 0);
console.log(`RESULT PASS 3 Node-free fixed-point script checks on ${process.platform}`);
