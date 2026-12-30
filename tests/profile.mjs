import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {checkProfile, declaresNativeExec} from "../tools/profile.mjs";
import {compileWith, wasmCompiler} from "../tools/bootstrap.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const compiler = wasmCompiler(root);
const source = file => fs.readFileSync(path.join(root, file), "ascii");
const bounded = text => text.replace(/\(output (\d+)\)/, "(output $1) (depth 8)");
const cases = [
  ["core", source("examples/20_depth.hlir")],
  ["core-f64", bounded(source("examples/12_f64.hlir"))],
  ["platform", bounded(source("tests/modules/platform_demo.hlir"))],
  ["system", bounded(source("examples/24_system_file.hlir"))],
];
for (const [profile, text] of cases) {
  assert.equal(checkProfile(text, profile), null, profile);
  const result = compileWith(compiler, Buffer.from(text));
  assert.equal(result.halt, 0, `${profile} compiler refused at ${result.offset}`);
}
assert.match(checkProfile(cases[1][1], "core").message, /bounded_stream|f64/);
assert.match(checkProfile(cases[2][1], "core").message, /effects bounded_stream/);
assert.match(checkProfile(source("examples/12_f64.hlir"), "core-f64").message, /depth/);
assert.match(checkProfile(cases[0][1].replace("\n (depth 5)", "\n (depth 33)"), "core").message, /1\.\.32/);
assert.match(checkProfile("(module x (profile sh2)", "core").message, /complete/);
assert.match(checkProfile(cases[0][1].replace("(arena at 1", "(arena at 200000"), "core").message, /body exceeds/);
assert.match(checkProfile(cases[0][1] + ";".repeat(32769), "core").message, /source exceeds/);
const trusted = source("tests/native_exec_wasm.hlir");
assert.equal(declaresNativeExec(trusted), true);
assert.equal(declaresNativeExec(cases[0][1]), false);
for (const [profile, text] of cases) {
  const declaration = trusted.split("\n").find(line => line.includes("(bind native_exec "));
  assert.ok(declaration);
  const declared = text.replace("(fn ", declaration + "\n (fn ");
  assert.match(checkProfile(declared, profile).message, /excludes trusted native_exec/, profile);
}
assert.match(checkProfile(trusted, "system").message, /excludes trusted native_exec/);
console.log("RESULT PASS four conformance profiles, resource refusals and trusted binding exclusion");
