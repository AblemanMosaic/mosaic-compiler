// Compare parsed refusal sites with the retained Calima checker. Only Mosaic
// builds the two frontends under test. Reuse the same WebAssembly instance.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import * as Calima from "../calima/calima.mjs";
import {compilerEngine, nativeHostTarget} from "../tools/compiler-engine.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const win = process.platform === "win32";
const dir = path.join(root, "build/calima-type-locations", process.platform);
fs.mkdirSync(dir, {recursive: true});
const pilot = fs.readFileSync(path.join(root, "native/calima_pilot.hlir"));
function build(target) {
  const engine = compilerEngine(root, target, "native");
  try {
    const request = target === "wasm" ? Buffer.concat([Buffer.from("(target wasm)\n"), pilot]) : pilot;
    const result = engine.run(request);
    assert.equal(result.halt, 0);
    return result.output;
  } finally { engine.dispose(); }
}
const exe = path.join(dir, win ? "types.exe" : "types");
fs.writeFileSync(exe, build(nativeHostTarget()), {mode: 0o700});
const web = new WebAssembly.Instance(new WebAssembly.Module(build("wasm"))).exports;
function run(input, halt) {
  const native = spawnSync(exe, [], {input, windowsHide: true, timeout: 15000});
  const memory = Buffer.from(web.memory.buffer);
  input.copy(memory);
  web.inputLength.value = BigInt(input.length);
  web.fuel.value = 150000000n;
  web.halt.value = 0;
  let length = 0;
  try { length = Number(web.run()); }
  catch (error) { if (!web.halt.value) throw error; }
  assert.equal(native.status, halt, input.toString());
  assert.equal(web.halt.value, halt, input.toString());
  assert.deepEqual(native.stdout, memory.subarray(131072, 131072 + length));
  return native.stdout.toString();
}
let located = 0, explained = 0;
const callee = "function floatvalue(x: f64) -> f64:\n    effects none\n    return x\n\n";
// A ten-byte callee name inserts a literal LF byte in the signature.
const signature = [1, 10, ...Buffer.from("floatvalue"), 6, 0, 1, 6];
function check(source, cli = false) {
  const multi = source.includes("floatvalue(");
  const text = (multi ? callee : "") + source;
  let reference;
  try { Calima.check(Calima.parse(text)); } catch (error) { reference = error; }
  assert.equal(reference?.name, "CalimaError", text);
  const record = {schema: "mosaic.calima-native-diagnostic.v1", code: 5,
    line: reference.line, column: reference.column};
  const input = mode => Buffer.concat([Buffer.from(multi ? [4 + mode, ...signature] :
    mode ? [mode] : []), Buffer.from(source)]);
  assert.equal(run(input(0), 13), "");
  const diagnostic = JSON.parse(run(input(12), 0));
  if (multi) diagnostic.line += 4;
  assert.deepEqual(diagnostic, record, text + "\n" + reference.message);
  located++;
  if (cli) {
    const file = path.join(dir, "invalid.calima");
    fs.writeFileSync(file, text);
    const script = path.join(root, "native", win ? "mosaic.ps1" : "mosaic.sh");
    const flags = win ? ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File"] : [];
    const result = spawnSync(win ? "powershell.exe" : "bash", [...flags, script, "explain", file],
      {encoding: "utf8", windowsHide: true, timeout: 60000});
    assert.equal(result.status, 1, result.stderr);
    assert.deepEqual(JSON.parse(result.stderr), record, text);
    explained++;
  }
}
const fn = (body, effects = "none") => "# original\n\nfunction main(n: u64, z: f64) -> u64:\n" +
  "    effects " + effects + "\n    " + body.replaceAll("\n", "\n    ") + "\n";
for (const expr of ["z", "((z + 1.0))", "n + z", "z * (n + 1)", "n / n",
  "quotient(z, z)", "remainder(n, z)", "f64(z)", "u64(n)", "fsqrt(n)",
  "ffma(n,z,z)", "ffma(z,n,z)", "ffma(z,z,n)", "floatvalue(n * (n + 2))",
  "floatvalue(floatvalue(n))", "floatvalue(quotient(z, z))", "floatvalue(fsqrt(n))"]) {
  check(fn("return " + expr), expr === "floatvalue(floatvalue(n))");
}
for (const body of ["var x: u64 = z", "var x: u64 = 0\nx = z + 0.5",
  "var a: u64[2] = [0, z]", "var a: u64[2] = 0\na[z] = n",
  "var a: u64[2] = 0\na[0] = z", "var i: u64 = 0\nfor i from z to n limit 2:\n    return n",
  "var i: u64 = 0\nfor i from n to z limit 2:\n    return n",
  "if n == z:\n    return n", "while z < n limit 1:\n    return n"]) {
  check(fn(body + "\nreturn n"));
}
for (const expr of ["a[z]", "a[fsqrt(z)]", "floatvalue(a[z + 0.5])", "floatvalue(a[n] + 1)"]) {
  check(fn("var a: u64[2] = 0\nreturn " + expr).replaceAll("\n", "\r\n"), expr === "a[fsqrt(z)]");
}
check(fn("output[z] = n\nreturn n", "output 8"));
check(fn("output[0] = z\nreturn n", "output 8"));
check("function main() -> u64:\n    effects input 8\n    return input[1.5]");
check("function main() -> i32:\n    effects none\n    return 2147483648");
check("function main() -> f64:\n    effects none\n    return 2");
check("function main() -> u64:\n    effects none\n    return -1", true);
for (const literal of ["1e999", "-1e-999", "1.0e9999999999", "0." + "1".repeat(41),
  "2.2250738585072011e-308", "1.7976931348623159e308"]) {
  check(fn("return floatvalue(fsqrt(" + literal + "))"), literal === "1e999");
}
const valid = Buffer.from("function main(z: f64) -> f64:\n    effects none\n    return floatvalue(z)\n");
const mapped = JSON.parse(run(Buffer.concat([Buffer.from([5, ...signature]), valid]), 0));
assert.deepEqual(mapped.lineMap.map(row => row.sourceLine), [1, 3]);
assert.equal(run(Buffer.concat([Buffer.from([16, ...signature]), valid]), 13), "");
console.log(`RESULT PASS ${located} parsed type locations, ${explained} CLI comparisons and signature line map on ${process.platform}`);
