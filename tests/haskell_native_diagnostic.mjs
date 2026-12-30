// Original-source locations for the bounded Haskell profile-stage refusals.
import {calimaStage} from "../tools/calima-native-web.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {compilerEngine, nativeHostTarget} from "../tools/compiler-engine.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);
const P = require("../polyglot/profiles/core.cjs");
const host = nativeHostTarget();
if (!host) throw new Error("Haskell diagnostic needs Windows or Linux");
const build = source => {
  const engine = compilerEngine(root, host, "compare");
  try { return engine.run(Buffer.from(source)); }
  finally { engine.dispose(); }
};
const frontSource = fs.readFileSync(path.join(root, "native/haskell_profile_frontend.hlir"), "ascii");
const diagnosticSource = fs.readFileSync(path.join(root, "native/haskell_profile_diagnostic.hlir"), "ascii");
const frontBuild = build(frontSource);
const diagnosticBuild = build(diagnosticSource);
assert.equal(frontBuild.halt, 0);
assert.equal(diagnosticBuild.halt, 0);
const work = path.join(root, "build/haskell-native-diagnostic", process.platform);
fs.mkdirSync(work, {recursive: true});
const ext = process.platform === "win32" ? ".exe" : "";
const front = path.join(work, "frontend" + ext);
const diagnostic = path.join(work, "diagnostic" + ext);
fs.writeFileSync(front, frontBuild.output);
fs.writeFileSync(diagnostic, diagnosticBuild.output);
if (process.platform !== "win32") {
  fs.chmodSync(front, 0o755);
  fs.chmodSync(diagnostic, 0o755);
}
const frontWeb = calimaStage("haskell_profile_frontend");
const diagnosticWeb = calimaStage("haskell_profile_diagnostic");
let checks = 2;
const run = (source, expectedStage, line, column) => {
  const primary = spawnSync(front, [], {input: source});
  assert.equal(primary.status, expectedStage);
  const primaryWeb = frontWeb.run(Buffer.from(source));
  assert.equal(primaryWeb.halt, expectedStage);
  const expected = {schema: "mosaic.profile-native-diagnostic.v1",
    language: "Haskell", code: 13, line, column, stage: "Haskell"};
  const located = spawnSync(diagnostic, [], {input: source});
  assert.equal(located.status, 0, located.stderr.toString());
  assert.deepEqual(JSON.parse(located.stdout.toString()), expected);
  const locatedWeb = diagnosticWeb.run(Buffer.from(source));
  assert.equal(locatedWeb.halt, 0);
  assert.deepEqual(JSON.parse(Buffer.from(locatedWeb.output).toString()), expected);
  checks += 6;
};
for (const index of [1, 2, 4, 5, 6, 8]) {
  const source = P.project(P.parse(P.SAMPLES[index].src, "Calima"), "Haskell");
  run(source, 0, 0, 0);
}
const source = P.project(P.parse(P.SAMPLES[4].src, "Calima"), "Haskell");
run("import os\n" + source, 13, 1, 1);
run(source.replace("-- @mosaic checked-integer.v0.1\n", ""), 13, 1, 1);
run(source.replace("-- @mosaic evaluation strict-left-to-right\n", ""), 13, 2, 1);
run(source.replace("Int32", "Int16"), 13, 3, 10);
run(source.replace("-- @mosaic effects none", "-- @mosaic effects input 8"), 13, 4, 1);
run(source.replace("scale x =", "other x ="), 13, 5, 1);
run(source.replace("mosaic_mul", "unadmitted"), 13, 6, 16);
const bareLiteral = source.replace("mosaic_mul x", "mosaic_mul 6");
run(bareLiteral, 13, 6, bareLiteral.split("\n")[5].indexOf(" 6 ") + 2);
const groupedName = source.replace("mosaic_mul x", "mosaic_mul (x)");
run(groupedName, 13, 6, groupedName.split("\n")[5].indexOf("(x)") + 2);
run(source + "\n", 13, 6, 23);
const extraSignature = "scale :: Int32" + " -> Int32".repeat(13);
run(source.replace("scale :: Int32 -> Int32", extraSignature), 13, 3,
  "scale :: Int32".length + " -> Int32".repeat(12).length + 1);
run(source.replace("-- @mosaic effects none",
  "-- @mosaic require (x == (0))\n".repeat(17) + "-- @mosaic effects none"),
13, 20, 1);
run(source.replace("    (mosaic_mul x (2))",
  Array.from({length: 33}, (_, index) => `    let !l${index} = (0) in\n`).join("") +
  "    (mosaic_mul x (2))"), 13, 38, 1);
const canonical = [1, 2, 4, 5, 6, 8]
  .map(index => P.project(P.parse(P.SAMPLES[index].src, "Calima"), "Haskell"));
let seed = 20261231;
const random = () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return seed >>> 0;
};
const alphabet = " abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789()!<>=+-_/\n";
for (let index = 0; index < 3600; index++) {
  const base = canonical[random() % canonical.length];
  const at = random() % base.length;
  const character = alphabet[random() % alphabet.length];
  const changed = index % 3 === 0 ?
    base.slice(0, at) + character + base.slice(at + 1) : index % 3 === 1 ?
    base.slice(0, at) + character + base.slice(at) :
    base.slice(0, at) + base.slice(at + 1);
  const primary = frontWeb.run(Buffer.from(changed));
  const located = diagnosticWeb.run(Buffer.from(changed));
  assert.ok(primary.halt === 0 || primary.halt === 13);
  assert.equal(located.halt, 0);
  const record = JSON.parse(Buffer.from(located.output).toString());
  assert.equal(record.line === 0 && record.column === 0, primary.halt === 0);
  if (primary.halt === 13) assert.ok(record.line > 0 && record.column > 0);
  checks++;
}
console.log(`RESULT PASS ${checks} Native Haskell profile diagnostic checks on ${process.platform}`);
