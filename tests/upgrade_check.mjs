// tools/upgrade-check.mjs: each answer it can give, and its exit status.
//   node tests/upgrade_check.mjs
// The other revision is a folder that stands in for a checkout: this one's tools, with one fault put in.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath, pathToFileURL} from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
fs.mkdirSync(path.join(root, "build"), {recursive: true});
const work = fs.mkdtempSync(path.join(root, "build", "upgrade-check-"));
const url = name => JSON.stringify(pathToFileURL(path.join(root, name)).href);
// fault: a statement on r, what the compiler gave for input; runs: a statement on q, what a program gave
function standIn(name, fault, runs = "") {
  const folder = path.join(work, name);
  fs.mkdirSync(path.join(folder, "tools"), {recursive: true}); fs.mkdirSync(path.join(folder, "wasm"));
  fs.writeFileSync(path.join(folder, "CHANGELOG.md"), "# Log\n\n## r900\n");
  for (const t of ["frontend.mjs", "profile.mjs"]) fs.writeFileSync(path.join(folder, "tools", t), `export * from ${url("tools/" + t)};\n`);
  fs.writeFileSync(path.join(folder, "tools/compiler-engine.mjs"), `import * as E from ${url("tools/compiler-engine.mjs")};
export * from ${url("tools/compiler-engine.mjs")};
export const TARGETS = ["wasm"];
export function compilerEngine(root, target) {
  const e = E.compilerEngine(${JSON.stringify(root)}, target);
  return {...e, run: input => { const r = {...e.run(input)}; r.output = Buffer.from(r.output); ${fault}; return r; }};
}
`);
  fs.writeFileSync(path.join(folder, "wasm/sh2-wasm-f64-strict.js"), `const W = require(${JSON.stringify(path.join(root, "wasm/sh2-wasm-f64-strict.js"))});
module.exports = {...W, instantiate: c => { const i = W.instantiate(c); return {run: b => { const q = {...i.run(b)}; ${runs}; return q; }}; }};
`);
  return folder;
}
const module_ = body => `(module t (profile sh2) (entry main)
 (fuel 1000) (effects bounded_stream) (input 8) (output 8)
 (fn main (params) (locals) (returns u64)
  (block ${body})))
`;
const sources = path.join(work, "sources");
fs.mkdirSync(sources);
fs.writeFileSync(path.join(sources, "good.hlir"), module_("(put output byte (u64 0) (u8 65)) (return (u64 1))"));
fs.writeFileSync(path.join(sources, "bad.hlir"), module_("(return nothing)"));
fs.writeFileSync(path.join(sources, "gcd.calima"), fs.readFileSync(path.join(root, "calima/examples/gcd.calima")));
fs.writeFileSync(path.join(sources, "notes.txt"), "not a source\n");
const input = path.join(work, "input.bin");
fs.writeFileSync(input, "abc");

let checks = 0;
function check(label, args, status, count) {
  const r = spawnSync(process.execPath, [path.join(root, "tools/upgrade-check.mjs"), ...args], {cwd: root, encoding: "utf8", windowsHide: true});
  assert.equal(r.status, status, `${label}: ${r.stdout}${r.stderr}`); checks++;
  if (!count) { assert.equal(r.stdout, "", label); assert.match(r.stderr, /^upgrade-check: /, label); return r.stderr; }
  const answer = JSON.parse(r.stdout);
  assert.deepEqual(answer.count, count, label); assert.equal(answer.status, status, label);
  return answer;
}
const compare = (label, fault, runs, more, status, count) =>
  check(label, ["--old", root, "--new", standIn(label.replaceAll(" ", "-"), fault, runs), "--target", "wasm", "--json", ...more, sources], status, count);

try {
  const same = check("same", ["--old", root, "--target", "wasm", "--json", sources], 0, {same: 3});
  assert.deepEqual(same.rows.map(r => path.posix.basename(r.file)), ["bad.hlir", "gcd.calima", "good.hlir"]);
  const byte = "if (!r.halt) r.output = Buffer.concat([r.output, Buffer.from([0])])";
  assert.equal(compare("changed", byte, "", [], 3, {same: 1, changed: 2}).new, "r900");
  const ran = compare("changed and run", byte, "", ["--input", input], 3, {same: 1, changed: 2});
  assert.ok(ran.rows.filter(r => r.outcome === "changed").every(r => r.detail.endsWith("same result on 1 input")));
  compare("other exit", byte, "q.halt = 9", ["--input", input], 1, {same: 1, "behaves differently": 2});
  compare("other output", byte, "q.output = Buffer.from('x')", ["--input", input], 1, {same: 1, "behaves differently": 2});
  compare("not run without input", byte, "q.halt = 9", [], 3, {same: 1, changed: 2});
  compare("refused now", "if (!r.halt) { r.halt = 13; r.output = Buffer.alloc(0); }", "", [], 1, {same: 1, "refused now": 2});
  compare("other refusal", "if (r.halt) r.halt = 30", "", [], 3, {same: 2, "other refusal": 1});
  compare("accepted now", "if (r.halt) { r.halt = 0; r.output = Buffer.from('x'); }", "", [], 3, {same: 2, "accepted now": 1});
  const other = standIn("targets", "");
  assert.match(check("missing target", ["--old", root, "--new", other, "--target", "linux", sources], 2), /r900 .* has no target linux/);
  assert.match(check("not a checkout", ["--old", work, sources], 2), /is not a checkout/);
  check("no old", [sources], 2); check("no source", ["--old", root], 2); check("no such source", ["--old", root, path.join(work, "none")], 2);
  check("no value", ["--old"], 2); check("unknown option", ["--old", root, "--fast", sources], 2);
  // and as text
  const text = spawnSync(process.execPath, [path.join(root, "tools/upgrade-check.mjs"), "--old", root, "--target", "wasm", sources], {cwd: root, encoding: "utf8", windowsHide: true});
  assert.equal(text.status, 0); assert.match(text.stdout, /^r\d+ -> r\d+: 3 sources, wasm: 3 same\n$/); checks++;
} finally { fs.rmSync(work, {recursive: true, force: true}); }
console.log(`RESULT PASS ${checks} upgrade checks: the same, changed, run, refused, accepted, wrong use`);
