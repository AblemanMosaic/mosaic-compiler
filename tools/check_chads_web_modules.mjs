// Check the current Chads browser game's shipped modules against this compiler.
// Reads the game workspace; writes nothing there or in this repository.
// Usage: node tools/check_chads_web_modules.mjs WEB_GAME_ROOT [COMPILER]
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);
const W = require("../wasm/sh2-wasm-f64-strict.js");
const game = process.argv[2] && path.resolve(process.argv[2]);
const compiler = path.resolve(process.argv[3] || path.join(root, "build/mosaic-compiler.exe"));
if (!game || !fs.existsSync(game) || !fs.statSync(game).isDirectory()) {
  console.error("usage: node tools/check_chads_web_modules.mjs WEB_GAME_ROOT [COMPILER]");
  process.exit(2);
}
const sourceDir = path.join(game, "build/modules");
const shippedDir = path.join(game, "site/modules");
if (!fs.existsSync(sourceDir) || !fs.existsSync(shippedDir) || !fs.existsSync(compiler)) {
  console.error("missing module source, shipped module, or compiler path");
  process.exit(2);
}
const sources = fs.readdirSync(sourceDir).filter(n => n.endsWith(".hlir")).sort();
const shipped = fs.readdirSync(shippedDir).filter(n => n.endsWith(".wasm")).sort();
const want = sources.map(n => n.slice(0, -5) + ".wasm");
if (sources.length === 0 || JSON.stringify(shipped) !== JSON.stringify(want)) {
  console.error("module source and shipped WebAssembly sets differ");
  process.exit(1);
}
const sha = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
let total = 0;
const failures = [];
for (const name of sources) {
  const source = fs.readFileSync(path.join(sourceDir, name));
  const made = spawnSync(compiler, [], {input: Buffer.concat([Buffer.from("(target wasm)\n"), source]),
                                        maxBuffer: 1 << 27, timeout: 60000});
  const old = fs.readFileSync(path.join(shippedDir, name.slice(0, -5) + ".wasm"));
  let reference;
  try { reference = Buffer.from(W.compile(source.toString("latin1")).bytes); }
  catch (error) { failures.push(`${name}: strict JS target refused: ${error.message}`); continue; }
  if (made.status !== 0 || !made.stdout.equals(reference) || !made.stdout.equals(old)) {
    failures.push(`${name}: native compiler exit ${made.status}; compiler ${sha(made.stdout)}, strict ${sha(reference)}, shipped ${sha(old)}`);
    continue;
  }
  total += made.stdout.length;
}
if (failures.length) {
  for (const failure of failures) console.log("DIFFERS " + failure);
  console.log(`RESULT FAIL ${failures.length} of ${sources.length} modules`);
  process.exit(1);
}
console.log(`RESULT PASS ${sources.length} current Chads web modules: compiler, strict JS target and shipped WebAssembly agree byte for byte (${total} bytes); no GCC`);
