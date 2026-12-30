// Defined-input GHC comparison for the retained restricted strict Haskell profile.
// Run on Linux with GHC 9.4.7: node tests/haskell_ghc_reference.mjs
import {expandedHaskell, booleanBranch, booleanInputs} from "./fixtures/haskell-branches.mjs";
import * as Calima from "../calima/calima.mjs";
import {compilerEngine} from "../tools/compiler-engine.mjs";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {compileProfile, runProfile} from "../polyglot/profiles/compile.mjs";

const require = createRequire(import.meta.url);
const P = require("../polyglot/profiles/core.cjs");
if (process.platform !== "linux") throw new Error("this pinned GHC reference suite runs on Linux");
const ghc = process.env.MOSAIC_GHC || "ghc";
const version = spawnSync(ghc, ["--numeric-version"], {encoding: "utf8"});
if (version.error || version.status !== 0 || version.stdout.trim() !== "9.4.7")
  throw new Error("GHC 9.4.7 is required for this reference comparison");

const cases = [
  {sample: 1, inputs: [["9007199254740993"], ["18446744073709551614"]]},
  {sample: 2, inputs: [["-7"], ["0"], ["7"], ["-2147483647"]]},
  {sample: 4, inputs: [["-100"], ["0"], ["21"], ["1073741823"]]},
  {sample: 5, inputs: [["-7", "3"], ["7", "-3"], ["7", "3"], ["-7", "-3"]]},
];
const deepProgram = P.parse(P.SAMPLES[4].src, "Calima");
let deepExpression = {k: "var", n: "x"};
for (let depth = 0; depth < 48; depth++)
  deepExpression = {k: "neg", args: [deepExpression]};
deepProgram.body = [{k: "return", e: deepExpression}];
cases.push({program: deepProgram,
  inputs: [["-100"], ["0"], ["21"], ["1073741823"]]});
cases.push({program: P.parse(expandedHaskell, "Haskell"), inputs: [["-11"], ["0"], ["21"]]});
cases.push({program: P.parse(booleanBranch, "Calima"), inputs: booleanInputs});
const helpers = type => {
  const limits = type === "i32" ? ["-2147483648", "2147483647", "Int32"]
    : ["0", "18446744073709551615", "Word64"];
  const [low, high, hs] = limits;
  const binary = (name, operation) =>
    `mosaic_${name} :: ${hs} -> ${hs} -> ${hs}\n` +
    `mosaic_${name} a b = let !x = toInteger a; !y = toInteger b in checked (x ${operation} y)\n`;
  return `{-# LANGUAGE BangPatterns #-}\nimport Data.Int (Int32)\nimport Data.Word (Word64)\nimport System.Environment (getArgs)\n` +
    `checked :: Integer -> ${hs}\nchecked n | n < ${low} || n > ${high} = error "outside Mosaic profile"\n` +
    `          | otherwise = fromInteger n\n` +
    binary("add", "+") + binary("sub", "-") + binary("mul", "*") +
    `mosaic_div :: ${hs} -> ${hs} -> ${hs}\n` +
    `mosaic_div a b = let !x = toInteger a; !y = toInteger b in checked (quot x y)\n` +
    `mosaic_mod :: ${hs} -> ${hs} -> ${hs}\n` +
    `mosaic_mod a b = let !x = toInteger a; !y = toInteger b in checked (rem x y)\n` +
    `mosaic_neg :: ${hs} -> ${hs}\nmosaic_neg a = let !x = toInteger a in checked (negate x)\n`;
};
const work = fs.mkdtempSync(path.join(os.tmpdir(), "mosaic-ghc-reference-"));
const root = fileURLToPath(new URL("../", import.meta.url));
const compiler = compilerEngine(root, "linux", "native");
function build(name, tessera) {
  const product = compiler.run(tessera);
  assert.equal(product.halt, 0, name);
  const file = path.join(work, name);
  fs.writeFileSync(file, product.output, {mode: 0o700});
  return input => {
    const result = spawnSync(file, [], {input});
    if (result.error) throw result.error;
    assert.equal(result.status, 0, name);
    return result.stdout;
  };
}
let comparisons = 0;
try {
  const stage = name => build(name, fs.readFileSync(path.join(root, "native", name + ".hlir")));
  const frontend = stage("haskell_profile_frontend");
  const lower = stage("calima_pilot");
  for (const [index, test] of cases.entries()) {
    const original = test.program || P.parse(P.SAMPLES[test.sample].src, "Calima");
    assert.ok(P.editableFor(original).includes("Haskell"));
    const source = P.project(original, "Haskell");
    const compiled = compileProfile(source, "Haskell");
    const calima = frontend(source);
    assert.equal(calima.toString(), compiled.calima);
    const tessera = lower(Buffer.concat([Buffer.from([8]), calima]));
    assert.equal(tessera.toString(), compiled.tessera);
    const runNative = build("native_" + index, tessera);
    const mainCall = `${original.name}${original.params.map((_, n) => ` (read (args !! ${n}))`).join("")}`;
    const file = path.join(work, `case_${index}.hs`);
    const exe = path.join(work, `case_${index}`);
    fs.writeFileSync(file, helpers(original.type) + "\n" + source +
      `\nmain :: IO ()\nmain = do\n  args <- getArgs\n  print (${mainCall})\n`);
    const built = spawnSync(ghc, ["-O0", "-outputdir", work, "-o", exe, file],
      {encoding: "utf8", maxBuffer: 1 << 20});
    if (built.error) throw built.error;
    assert.equal(built.status, 0, `GHC case ${index}: ${built.stderr}`);
    for (const args of test.inputs) {
      const reference = P.execute(compiled.program, args);
      assert.ok(reference.value !== undefined, `case ${index} has defined profile input`);
      const ghc = spawnSync(exe, args, {encoding: "utf8", maxBuffer: 1 << 20});
      if (ghc.error) throw ghc.error;
      assert.equal(ghc.status, 0, `GHC case ${index}: ${ghc.stderr}`);
      assert.equal(ghc.stdout.trim(), reference.value, `GHC case ${index} reference`);
      const mosaic = runProfile(source, "Haskell", args).result;
      assert.equal(mosaic.value?.toString(), reference.value, `Mosaic case ${index}`);
      const output = runNative(Buffer.from(Calima.inputOf(compiled.ast, args).input));
      assert.equal(output.length, 8);
      const value = original.type === "i32" ? output.readBigInt64LE() : output.readBigUInt64LE();
      assert.equal(value.toString(), ghc.stdout.trim(), `Native vs GHC case ${index}`);
      comparisons++;
    }
  }
  console.log(`RESULT PASS ${comparisons} defined-input GHC 9.4.7 comparisons`);
} finally {
  compiler.dispose();
  fs.rmSync(work, {recursive: true, force: true});
}
