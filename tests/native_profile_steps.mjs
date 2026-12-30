// Match the retained checked-integer step bound before any native target emits a program.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import P from "../polyglot/profiles/core.cjs";
import {compileProfile} from "../polyglot/profiles/compile.mjs";
import {compilerEngine, nativeHostTarget} from "../tools/compiler-engine.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const win = process.platform === "win32";
const dir = path.join(root, "build/profile-steps", process.platform);
fs.mkdirSync(dir, {recursive: true});
const pilot = fs.readFileSync(path.join(root, "native/calima_pilot.hlir"));
const build = (target, input) => {
  const engine = compilerEngine(root, target, "native");
  try {
    const result = engine.run(input);
    assert.equal(result.halt, 0);
    return result.output;
  } finally { engine.dispose(); }
};
const frontend = path.join(dir, win ? "pilot.exe" : "pilot");
fs.writeFileSync(frontend, build(nativeHostTarget(), pilot), {mode: 0o700});
const bytes = build("wasm", Buffer.concat([Buffer.from("(target wasm)\n"), pilot]));
const wasm = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
let checks = 0;
function lower(text, mode, halt) {
  const input = Buffer.concat([mode ? Buffer.from([mode]) : Buffer.alloc(0), Buffer.from(text)]);
  const native = spawnSync(frontend, [], {input, windowsHide: true});
  assert.equal(native.status, halt, text);
  const memory = Buffer.from(wasm.memory.buffer);
  input.copy(memory);
  wasm.inputLength.value = BigInt(input.length);
  wasm.fuel.value = 150000000n;
  wasm.halt.value = 0;
  let size = 0;
  try { size = Number(wasm.run()); }
  catch (error) { if (!wasm.halt.value) throw error; }
  assert.equal(wasm.halt.value, halt);
  assert.deepEqual(native.stdout, memory.subarray(131072, 131072 + size));
  checks += 3;
  return native.stdout.toString();
}
// One local, three requirement nodes, a loop costing 4 + 11*n, and two return nodes.
const exact = [
  "function counted(n: i32) -> i32:", "    require n >= 0", "    effects none",
  "    var i: i32 = 0", "    while i < n limit 9090:",
  "        i = i + 1", "        i = i + 1", "    return i"
].join("\n");
const above = exact.replace("    while", "    var spare: i32 = 0\n    while");
const loop = exact.replace("9090", "10000");
const branch = exact.replace("        i = i + 1\n        i = i + 1",
  "        if i < n:\n            i = i + 1\n        else:\n            i = i + 2");
const nested = exact.replace("        i = i + 1\n        i = i + 1",
  "        while i < n limit 10000:\n            i = i + 1");
const cases = [[exact, true], [above, false], [loop, false],
  [branch.replace("9090", "9000"), true], [branch, true], [branch.replace("9090", "9091"), false],
  [nested, false], [nested.replace("9090", "1"), true]];
const routes = [["Go", "go"], ["Rust", "rs"], ["Python", "py"]];
for (const [text, admitted] of cases) {
  const ast = P.parse(text, "Calima");
  const canonical = P.project(ast, "Calima");
  const plain = lower(canonical, 0, 0);
  assert.ok(plain.startsWith("; Tessera"));
  const checked = lower(canonical, 8, admitted ? 0 : 14);
  assert.equal(checked, admitted ? plain : "");
  checks += 2;
  for (const [language] of routes) {
    const source = P.project(ast, language);
    if (admitted) assert.equal(checked, compileProfile(source, language).tessera);
    else assert.throws(() => compileProfile(source, language), /100,000-step profile budget/);
    checks++;
  }
}
function cli(mode, file, ...args) {
  const script = path.join(root, "native", win ? "mosaic.ps1" : "mosaic.sh");
  const prefix = win ? ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File"] : [];
  return spawnSync(win ? "powershell.exe" : "bash", [...prefix, script, mode, file, ...args],
    {cwd: root, encoding: "utf8", windowsHide: true, timeout: 120000});
}
for (const tag of [1, 8, 11, 12, 14, 15, 16, 17, 26, 27, 28]) {
  const raw = path.join(dir, "reserved.calima");
  fs.writeFileSync(raw, String.fromCharCode(tag) + exact);
  const refused = cli("explain", raw);
  assert.equal(refused.status, 1);
  assert.deepEqual(JSON.parse(refused.stderr), {schema: "mosaic.calima-native-diagnostic.v1",
    code: 2, line: 1, column: 1});
  checks += 2;
}
for (const [language, ext] of routes) {
  const file = path.join(dir, "counted." + ext);
  fs.writeFileSync(file, P.project(P.parse(exact, "Calima"), language));
  const ok = cli("check", file);
  assert.equal(ok.status, 0, ok.stderr);
  const source = P.project(P.parse(loop, "Calima"), language);
  fs.writeFileSync(file, source);
  const row = source.split("\n").findIndex(line => /^\s*(for|while) /.test(line));
  assert.ok(row > 0);
  const explained = cli("explain", file);
  assert.equal(explained.status, 1, explained.stderr);
  assert.deepEqual(JSON.parse(explained.stderr), {schema: "mosaic.profile-native-diagnostic.v1",
    language, code: 7, line: row + 1, column: 5, stage: "Calima"});
  const output = path.join(dir, "refused-" + ext + ".wasm");
  fs.writeFileSync(output, "unchanged");
  for (const mode of ["check", "build", "run", "inspect"]) {
    const args = mode !== "build" ? [] : win ? ["-Output", output, "-Target", "wasm"] :
      ["-o", output, "--target", "wasm"];
    const result = cli(mode, file, ...args);
    assert.equal(result.status, 1, language + " " + mode + ": " + result.stderr);
    assert.match(result.stderr, /100000/);
    assert.equal(result.stdout, "");
    checks += 3;
  }
  assert.equal(fs.readFileSync(output, "utf8"), "unchanged");
  checks += 5;
}
console.log("RESULT PASS " + checks + " profile step checks on " + process.platform);
