// Node is the test carrier; the guarded CLI and classifier use Native executables.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {compilerEngine, nativeHostTarget} from "../tools/compiler-engine.mjs";
import {declaresNativeExec} from "../tools/profile.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const host = nativeHostTarget();
if (!host) throw new Error("Native trust guard needs Windows or Linux");
const work = path.join(root, "build/native-trust-guard", process.platform);
fs.mkdirSync(work, {recursive: true});
const W = createRequire(import.meta.url)("../wasm/sh2-wasm-f64-strict.js");
const scannerSource = fs.readFileSync(path.join(root, "native/trusted_binding_scan.hlir"));
const engine = compilerEngine(root, host, "compare");
let binary;
try {
  const built = engine.run(scannerSource);
  assert.equal(built.halt, 0);
  binary = Buffer.from(built.output);
} finally { engine.dispose(); }
const scanner = path.join(work, process.platform === "win32" ? "scanner.exe" : "scanner");
fs.writeFileSync(scanner, binary);
if (process.platform !== "win32") fs.chmodSync(scanner, 0o755);
const wasmEngine = compilerEngine(root, "wasm", "compare");
const capacity = 2097168;
let wasm;
try {
  const built = wasmEngine.run(Buffer.concat([Buffer.from("(target wasm)\n"), scannerSource]));
  assert.equal(built.halt, 0);
  wasm = W.instantiate({bytes: built.output, inputCap: capacity, outputBase: capacity,
    outputCap: 24, fuel: 150000000n});
} finally { wasmEngine.dispose(); }
const fixture = fs.readFileSync(path.join(root, "tests/fixtures/accept/data_bytes.hlir"), "ascii");
const trusted = fs.readFileSync(path.join(root, "tests/native_exec_wasm.hlir"), "ascii");
const cases = [
  ["comment", `; (bind native_exec (class source))\n${fixture}`, false],
  ["quote", fixture.replace('" two"', '"(bind native_exec)"'), false],
  ["escaped quote", fixture.replace('" two"', '"\\\"(bind native_exec)"'), false],
  ["other word", fixture.replace("module data_bytes", "module native_exec_extra"), false],
  ["declared", trusted, true],
  ["comment between binding words", trusted.replace("(bind native_exec",
    "(bind ; explanation\n native_exec"), true],
  ["CRLF and tabs", trusted.replace("(bind native_exec", "(bind\n\t native_exec")
    .replace(/\r?\n/g, "\r\n"), true],
];
function location(source) {
  const at = source.indexOf("native_exec", source.indexOf("(bind native_exec") >= 0 ?
    source.indexOf("(bind native_exec") : source.indexOf("(bind "));
  assert.ok(at >= 0);
  return [at, source.slice(0, at).split("\n").length, at - source.lastIndexOf("\n", at)];
}
function expected(source) {
  const frame = Buffer.alloc(24);
  location(source).forEach((value, i) => frame.writeBigUInt64LE(BigInt(value), i * 8));
  return frame;
}
let checks = 2;
for (const [name, source, wanted] of cases) {
  const bytes = Buffer.from(source, "ascii");
  assert.equal(declaresNativeExec(bytes), wanted, name);
  const native = spawnSync(scanner, [], {input: bytes, windowsHide: true});
  assert.equal(native.status, 0, `${name}: ${native.stderr}`);
  assert.deepEqual(native.stdout, wanted ? expected(source) : Buffer.from([0]), name);
  const web = wasm.run(bytes);
  assert.equal(web.halt, 0, name);
  assert.deepEqual(Buffer.from(web.output), native.stdout, name);
  checks += 5;
}
const longSafe = Buffer.from("; native_exec\n" + fixture.padStart(capacity - 14), "ascii");
assert.equal(longSafe.length, capacity);
assert.equal(declaresNativeExec(longSafe), false);
const longScan = spawnSync(scanner, [], {input: longSafe, windowsHide: true});
assert.equal(longScan.status, 0, longScan.stderr.toString());
assert.deepEqual(longScan.stdout, Buffer.from([0]));
const longDeclared = trusted.padStart(capacity);
const late = spawnSync(scanner, [], {input: longDeclared, windowsHide: true});
assert.equal(late.status, 0);
assert.deepEqual(late.stdout, expected(longDeclared));
checks += 6;
const invoke = (source, options = [], mode = "check") => {
  const script = path.join(root, process.platform === "win32" ?
    "native/mosaic.ps1" : "native/mosaic.sh");
  const command = process.platform === "win32" ? "powershell.exe" : "bash";
  const args = process.platform === "win32" ?
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script,
      mode, source, ...options] : [script, mode, source, ...options];
  return spawnSync(command, args, {cwd: root, maxBuffer: 1 << 20, windowsHide: true});
};
const targetOption = process.platform === "win32" ? ["-Target", "wasm"] :
  ["--target", "wasm"];
const trustOption = process.platform === "win32" ? ["-TrustedNativeExec"] :
  ["--trusted-native-exec"];
for (const [name, source, wanted] of cases) {
  const file = path.join(work, name.replaceAll(" ", "-") + ".hlir");
  fs.writeFileSync(file, source);
  const checked = invoke(file, targetOption);
  assert.equal(checked.status, wanted ? 1 : 0, `${name}: ${checked.stderr}`);
  if (wanted) {
    const [at, line, column] = location(source);
    assert.equal(checked.stderr.toString().trim(),
      `native_exec requires ${trustOption[0]} at byte ${at}, line ${line}, column ${column}`);
    const allowed = invoke(file, [...targetOption, ...trustOption]);
    assert.equal(allowed.status, 0, `${name}: ${allowed.stderr}`);
    checks += 3;
  } else checks++;
}
// Keep the run refusal fixture free of calls to the trusted effect.
const declaration = path.join(work, "declaration.hlir");
const inert = trusted.replace("(host native_exec)", "(u64 0)");
fs.writeFileSync(declaration, inert);
const output = path.join(work, "preserved.out");
fs.writeFileSync(output, "unchanged");
const [at, line, column] = location(inert);
for (const mode of ["build", "check", "run", "inspect", "explain"]) {
  const options = mode === "build" ? [process.platform === "win32" ? "-Output" : "-o", output] : [];
  const result = invoke(declaration, options, mode);
  assert.equal(result.status, 1, mode);
  assert.equal(result.stdout.length, 0, mode);
  assert.equal(result.stderr.toString().trim(),
    `native_exec requires ${trustOption[0]} at byte ${at}, line ${line}, column ${column}`, mode);
  checks += 3;
}
assert.equal(fs.readFileSync(output, "ascii"), "unchanged");
const oversized = path.join(work, "oversized.hlir");
fs.writeFileSync(oversized, " " + longDeclared);
const refused = invoke(oversized);
assert.equal(refused.status, 1);
assert.match(refused.stderr.toString(), /Native trust scan exceeds 2097168 bytes/);
checks += 3;
console.log(`RESULT PASS ${checks} Native trust guard checks on ${process.platform}`);
