// Canonical restricted Haskell view through Tessera-authored Haskell and Calima stages.
import {expandedHaskell, booleanBranch, booleanInputs} from "./fixtures/haskell-branches.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import * as Calima from "../calima/calima.mjs";
import {compileProfile} from "../polyglot/profiles/compile.mjs";
import {compilerEngine, nativeHostTarget} from "../tools/compiler-engine.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);
const P = require("../polyglot/profiles/core.cjs");
const W = require("../wasm/sh2-wasm-f64-strict.js");
const host = nativeHostTarget();
if (!host) throw new Error("Native Haskell profile pilot needs Windows or Linux");
const build = (target, source) => {
  const engine = compilerEngine(root, target, "compare");
  try { return engine.run(Buffer.from(source)); }
  finally { engine.dispose(); }
};
const frontend = fs.readFileSync(path.join(root, "native/haskell_profile_frontend.hlir"));
const calimaFrontend = fs.readFileSync(path.join(root, "native/calima_pilot.hlir"));
const frontBuild = build(host, frontend);
const calimaBuild = build(host, calimaFrontend);
assert.equal(frontBuild.halt, 0);
assert.equal(calimaBuild.halt, 0);
const ext = process.platform === "win32" ? ".exe" : "";
const dir = path.join(root, "build/native-haskell-pilot", process.platform);
fs.mkdirSync(dir, {recursive: true});
const frontExe = path.join(dir, "frontend" + ext);
const calimaExe = path.join(dir, "calima" + ext);
fs.writeFileSync(frontExe, frontBuild.output);
fs.writeFileSync(calimaExe, calimaBuild.output);
if (process.platform !== "win32") {
  fs.chmodSync(frontExe, 0o755);
  fs.chmodSync(calimaExe, 0o755);
}
const webBuild = W.compile(frontend.toString("ascii"));
const wasmBuild = build("wasm", Buffer.concat([Buffer.from("(target wasm)\n"), frontend]));
assert.equal(wasmBuild.halt, 0);
assert.deepEqual(Buffer.from(wasmBuild.output), Buffer.from(webBuild.bytes));
let checks = 4;
const cases = [
  [1, ["9007199254740993"]], [2, ["-7"]], [4, ["21"]],
  [5, ["-7", "3"]], [6, ["5", "3"]],
  [8, ["-1"]], [8, ["0"]],
];
for (const [index, args] of cases) {
  const profile = P.parse(P.SAMPLES[index].src, "Calima");
  const source = P.project(profile, "Haskell");
  const canonical = P.project(profile, "Calima");
  const retained = compileProfile(source, "Haskell");
  assert.equal(retained.calima, canonical);
  const native = spawnSync(frontExe, [], {input: source});
  assert.equal(native.status, 0);
  assert.equal(native.stdout.toString(), canonical);
  const web = W.instantiate(webBuild).run(Buffer.from(source));
  assert.equal(web.halt, 0);
  assert.equal(Buffer.from(web.output).toString(), canonical);
  const lowered = spawnSync(calimaExe, [], {input: native.stdout});
  assert.equal(lowered.status, 0);
  assert.equal(lowered.stdout.toString(), retained.tessera);
  const product = build(host, lowered.stdout);
  assert.equal(product.halt, 0);
  const file = path.join(dir, "product" + ext);
  fs.writeFileSync(file, product.output);
  if (process.platform !== "win32") fs.chmodSync(file, 0o755);
  const input = Buffer.from(Calima.inputOf(retained.ast, args).input);
  const executed = spawnSync(file, [], {input});
  assert.equal(executed.status, 0);
  assert.equal(executed.stdout.length, 8);
  const actual = retained.program.type === "i32" ?
    executed.stdout.readBigInt64LE(0) : executed.stdout.readBigUInt64LE(0);
  assert.equal(actual.toString(), P.execute(retained.program, args).value);
  checks += 11;
}
const verifyCanonical = (calimaSource, argumentSets) => {
  const profile = P.parse(calimaSource, "Calima");
  const source = P.project(profile, "Haskell");
  const retained = compileProfile(source, "Haskell");
  const canonical = P.project(profile, "Calima");
  assert.equal(retained.calima, canonical);
  const native = spawnSync(frontExe, [], {input: source});
  assert.equal(native.status, 0);
  assert.equal(native.stdout.toString(), canonical);
  const web = W.instantiate(webBuild).run(Buffer.from(source));
  assert.equal(web.halt, 0);
  assert.equal(Buffer.from(web.output).toString(), canonical);
  const lowered = spawnSync(calimaExe, [], {input: native.stdout});
  assert.equal(lowered.status, 0);
  assert.equal(lowered.stdout.toString(), retained.tessera);
  const product = build(host, lowered.stdout);
  assert.equal(product.halt, 0);
  const file = path.join(dir, "extended-product" + ext);
  fs.writeFileSync(file, product.output);
  if (process.platform !== "win32") fs.chmodSync(file, 0o755);
  checks += 8;
  for (const args of argumentSets) {
    const input = Buffer.from(Calima.inputOf(retained.ast, args).input);
    const executed = spawnSync(file, [], {input});
    assert.equal(executed.status, 0);
    assert.equal(executed.stdout.length, 8);
    const actual = retained.program.type === "i32" ?
      executed.stdout.readBigInt64LE(0) : executed.stdout.readBigUInt64LE(0);
    assert.equal(actual.toString(), P.execute(retained.program, args).value);
    checks += 3;
  }
};
verifyCanonical(P.project(P.parse(expandedHaskell, "Haskell"), "Calima"), [["-11"], ["0"], ["21"]]);
const manyParams = Array.from({length: 12}, (_, i) => `p${i}: i32`).join(", ");
const manyLocals = Array.from({length: 32}, (_, i) =>
  `    var l${i}: i32 = ${i ? `l${i - 1}` : "p0"}`).join("\n");
const manyCanonical = `function many(${manyParams}) -> i32:\n    effects none\n` +
  `${manyLocals}\n    return l31`;
verifyCanonical(manyCanonical, [Array.from({length: 12}, (_, i) => String(i + 1))]);
const deepRows = ["function deep(n: i32) -> i32:", "    effects none"];
for (let depth = 0; depth < 15; depth++)
  deepRows.push(" ".repeat(4 + 4 * depth) + "if (n >= 0):");
deepRows.push(" ".repeat(64) + "return n");
for (let depth = 14; depth >= 0; depth--)
  deepRows.push(" ".repeat(4 + 4 * depth) + "else:",
    " ".repeat(8 + 4 * depth) + "return -1");
verifyCanonical(deepRows.join("\n"), [["-1"], ["3"]]);
verifyCanonical(booleanBranch, booleanInputs);
const manyRequires = Array.from({length: 16}, () => "    require (n >= 0)").join("\n");
const requirementsCanonical = "function requirements(n: i32) -> i32:\n" +
  manyRequires + "\n    effects none\n    return n";
verifyCanonical(requirementsCanonical, [["3"]]);
const operatorsCanonical = "function operators(a: i32, b: i32) -> i32:\n" +
  "    require (not (a == -2147483648))\n" +
  "    require (not (b == 0))\n" +
  "    effects none\n" +
  "    if (((a < b) and (a != b)) or (a == b)):\n" +
  "        return remainder((a * b), 3)\n" +
  "    else:\n" +
  "        return quotient((-a), b)";
verifyCanonical(operatorsCanonical, [["2", "3"], ["4", "2"], ["1", "1"]]);
const deepProfile = P.parse(P.SAMPLES[4].src, "Calima");
let deepExpression = {k: "var", n: "x"};
for (let depth = 0; depth < 48; depth++)
  deepExpression = {k: "neg", args: [deepExpression]};
deepProfile.body = [{k: "return", e: deepExpression}];
verifyCanonical(P.project(deepProfile, "Calima"),
  [["-100"], ["0"], ["21"], ["1073741823"]]);
deepExpression = {k: "neg", args: [deepExpression]};
deepProfile.body = [{k: "return", e: deepExpression}];
const beyondSource = P.project(deepProfile, "Haskell");
assert.throws(() => compileProfile(beyondSource, "Haskell"));
const beyondStage = spawnSync(frontExe, [], {input: beyondSource});
assert.equal(beyondStage.status, 13);
assert.equal(beyondStage.stdout.length, 0);
// Test the downstream ceiling independently of the original-source refusal.
assert.equal(spawnSync(calimaExe, [], {input: P.project(deepProfile, "Calima")}).status, 13);
checks++;
checks += 3;
const manyHaskell = P.project(P.parse(manyCanonical, "Calima"), "Haskell");
const requirementsHaskell = P.project(P.parse(requirementsCanonical, "Calima"), "Haskell");
for (const changed of [
  manyHaskell.replace("\n-- @mosaic effects none", " -> Int32\n-- @mosaic effects none"),
  manyHaskell.replace("    l31", "    let !extra = p0 in\n    l31"),
  requirementsHaskell.replace("-- @mosaic effects none",
    "-- @mosaic require (n >= (0))\n-- @mosaic effects none"),
]) {
  const native = spawnSync(frontExe, [], {input: changed});
  const web = W.instantiate(webBuild).run(Buffer.from(changed));
  assert.equal(native.status, 13);
  assert.equal(native.stdout.length, 0);
  assert.equal(web.halt, 13);
  assert.equal(Buffer.from(web.output).length, 0);
  checks += 4;
}
const source = P.project(P.parse(P.SAMPLES[4].src, "Calima"), "Haskell");
for (const changed of [source.replace("-- @mosaic checked-integer.v0.1\n", ""),
  source.replace("mosaic_mul", "unadmitted"),
  source.replace("-- @mosaic evaluation strict-left-to-right\n", ""),
  source.replace("Int32", "Int16"),
  source.replace("mosaic_mul x", "mosaic_mul 6"),
  source.replace("mosaic_mul x", "mosaic_mul (x)")]) {
  const native = spawnSync(frontExe, [], {input: changed});
  const web = W.instantiate(webBuild).run(Buffer.from(changed));
  assert.equal(native.status, 13);
  assert.equal(native.stdout.length, 0);
  assert.equal(web.halt, 13);
  assert.equal(Buffer.from(web.output).length, 0);
  checks += 4;
}
for (const index of [0, 3, 7]) {
  const profile = P.parse(P.SAMPLES[index].src, "Calima");
  const unsupported = P.project(profile, "Haskell");
  assert.equal(P.editableFor(profile).includes("Haskell"), false);
  assert.equal(spawnSync(frontExe, [], {input: unsupported}).status, 13);
  checks += 2;
}
const pinnedGhc = process.env.MOSAIC_GHC || "ghc";
const ghcVersion = process.platform === "linux" ?
  spawnSync(pinnedGhc, ["--numeric-version"], {encoding: "utf8"}) : null;
if (process.env.MOSAIC_GHC && (ghcVersion?.status !== 0 || ghcVersion.stdout.trim() !== "9.4.7"))
  throw new Error("MOSAIC_GHC must select GHC 9.4.7");
if (ghcVersion?.status === 0 && ghcVersion.stdout.trim() === "9.4.7") {
  const reference = spawnSync(process.execPath,
    [path.join(root, "tests/haskell_ghc_reference.mjs")],
    {cwd: root, maxBuffer: 1 << 20, env: {...process.env, MOSAIC_GHC: pinnedGhc}});
  assert.equal(reference.status, 0, reference.stderr.toString());
  assert.match(reference.stdout.toString(), /RESULT PASS 24 defined-input GHC 9\.4\.7 comparisons/);
  checks += 2;
}
console.log(`RESULT PASS ${checks} Native Haskell profile pilot checks on ${process.platform}`);
