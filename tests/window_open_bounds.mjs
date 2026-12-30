// Exercise the native Win32 window-open dimension contract with hidden windows.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

assert.equal(process.platform, "win32");
assert.ok(process.env.MOSAIC_ISOLATED_DESKTOP,
  "Run via tools/run_window_test_isolated.py");
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const probe = spawnSync(process.env.MOSAIC_TEST_PYTHON || "python",
  ["-B", path.join(root, "tools/run_window_test_isolated.py"), "--descendant"],
  {windowsHide: true, timeout: 10000});
assert.equal(probe.status, 0, "Windows did not confirm the private desktop");
const compiler = path.resolve(process.argv[2] || path.join(root, "build/mosaic-compiler.exe"));
const source = fs.readFileSync(path.join(root, "tests/system_window.hlir"), "ascii");
const cases = [
  [1, 1, "Y"], [320, 240, "Y"], [4096, 4096, "Y"],
  [0, 240, ""], [320, 0, ""], [5000, 240, ""],
  [240, 5000, ""], [4294967297n, 240, ""],
  [240, 4294967297n, ""]
];
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "mosaic-window-bounds-"));
try {
  for (const [width, height, expected] of cases) {
    const input = source.replace("(u64 8) (u64 320)", `(u64 8) (u64 ${width})`)
      .replace("(u64 16) (u64 240)", `(u64 16) (u64 ${height})`);
    const made = spawnSync(compiler, [], {windowsHide: true, input, timeout: 30000});
    assert.equal(made.status, 0, `compile ${width}x${height}: ${made.stderr}`);
    const program = path.join(scratch, "window.exe");
    fs.writeFileSync(program, made.stdout);
    const run = spawnSync(program, [], {windowsHide: true, input: Buffer.alloc(0), timeout: 10000});
    assert.equal(run.status, 0, `execute ${width}x${height}: ${run.stderr}`);
    assert.equal(run.stdout.toString(), expected, `${width}x${height}`);
    assert.equal(run.stderr.length, 0, `${width}x${height}`);
  }
  const lifecycle = fs.readFileSync(path.join(root, "tests/system_window_lifecycle.hlir"));
  const made = spawnSync(compiler, [], {windowsHide: true, input: lifecycle, timeout: 30000});
  assert.equal(made.status, 0, `compile lifecycle: ${made.stderr}`);
  const program = path.join(scratch, "lifecycle.exe");
  fs.writeFileSync(program, made.stdout);
  const run = spawnSync(program, [], {windowsHide: true, input: Buffer.alloc(0), timeout: 10000});
  assert.equal(run.status, 0, `execute lifecycle: ${run.stderr}`);
  assert.equal(run.stdout.toString(), "Y", "lifecycle output");
  assert.equal(run.stderr.length, 0, "lifecycle stderr");
  const portable = fs.readFileSync(path.join(root, "tests/system_window_portable.hlir"));
  const portableMade = spawnSync(compiler, [], {windowsHide: true, input: portable, timeout: 30000});
  assert.equal(portableMade.status, 0, `compile portable: ${portableMade.stderr}`);
  const portableProgram = path.join(scratch, "portable.exe");
  fs.writeFileSync(portableProgram, portableMade.stdout);
  const portableRun = spawnSync(portableProgram, [], {windowsHide: true, input: Buffer.alloc(0), timeout: 10000});
  assert.equal(portableRun.status, 0, `execute portable: ${portableRun.stderr}`);
  assert.deepEqual(portableRun.stdout, Buffer.from([0, 1, 0, 1, 0, 0, 1, 1, 1, 0, 0, 0, 1, 1]));
  assert.equal(portableRun.stderr.length, 0, "portable stderr");
  const textLimit = fs.readFileSync(path.join(root, "tests/system_window_text_limit.hlir"));
  const textMade = spawnSync(compiler, [], {windowsHide: true, input: textLimit, timeout: 30000});
  assert.equal(textMade.status, 0, `compile text limit: ${textMade.stderr}`);
  const textProgram = path.join(scratch, "text-limit.exe");
  fs.writeFileSync(textProgram, textMade.stdout);
  const textRun = spawnSync(textProgram, [], {windowsHide: true, input: Buffer.alloc(0), timeout: 10000});
  assert.equal(textRun.status, 0, `execute text limit: ${textRun.stderr}`);
  assert.deepEqual(textRun.stdout, Buffer.from([1, 1, 1, 1, 0]));
  assert.equal(textRun.stderr.length, 0, "text limit stderr");
} finally {
  fs.rmSync(scratch, {recursive: true, force: true});
}
console.log(`RESULT PASS ${cases.length} Win32 window-open bounds, lifecycle, portable trace and text limit`);
