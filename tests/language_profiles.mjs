// Four retained Polyglot source profiles through this compiler and its WebAssembly target.
//   node tests/language_profiles.mjs [native compiler for this host]
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import * as Calima from "../calima/calima.mjs";
import {compileProfile, LANGUAGES} from "../polyglot/profiles/compile.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);
const P = require("../polyglot/profiles/core.cjs");
const W = require("../wasm/sh2-wasm-f64-strict.js");
const compiler = path.resolve(process.argv[2] || path.join(root, "build/mosaic-compiler.exe"));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mosaic-profiles-"));
const expectedHalt = {LOOP_FUEL: 9, INTEGER_RANGE: 5, DIV_ZERO: 6, REQUIREMENT: 13};
const EXTRA = [
  {name: "i32 overflow", input: ["2147483647"], src: "function overflow_edge(x: i32) -> i32:\n    effects none\n    return x + 1"},
  {name: "u64 underflow", input: ["0"], src: "function underflow_edge(x: u64) -> u64:\n    effects none\n    return x - 1"},
  {name: "division by zero", input: ["1"], src: "function zero_edge(x: i32) -> i32:\n    effects none\n    return quotient(x, 0)"},
  {name: "signed division overflow", input: ["-2147483648"], src: "function division_edge(x: i32) -> i32:\n    effects none\n    return quotient(x, -1)"},
  {name: "strict unused local", input: ["0"], src: "function strict_edge(x: i32) -> i32:\n    effects none\n    var unused: i32 = quotient(1, x)\n    return 7"},
  {name: "short-circuit branch", input: ["0"], src: "function branch_edge(x: i32) -> i32:\n    effects none\n    if x == 0 or quotient(1, x) > 0:\n        return 1\n    else:\n        return 0"},
];
const CASES = [...P.SAMPLES, ...EXTRA];
let checks = 0;
const same = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks++; };
const run = (exe, input) => {
  const p = spawnSync(exe, [], {input, maxBuffer: 1 << 20});
  if (p.error) throw p.error;
  return p;
};
const answer = (output, type) => {
  same(output.length, 8, "result is one 64-bit word");
  const word = output.readBigUInt64LE(0);
  return (type === "i32" ? BigInt.asIntN(64, word) : word).toString();
};

try {
  for (const [index, sample] of CASES.entries()) {
    const original = P.parse(sample.src, "Calima");
    let baseline;
    for (const language of LANGUAGES) {
      const projected = P.project(original, language);
      if (language === "Haskell" && !P.editableFor(original).includes("Haskell")) {
        assert.throws(() => compileProfile(projected, language), P.Refusal);
        checks++;
        continue;
      }
      const {program, semanticId, tessera, ast} = compileProfile(projected, language);
      same(semanticId, P.id(original), `${language} ${sample.name} identity`);
      if (baseline) same(tessera, baseline.tessera, `${language} ${sample.name} lowering`);
      else baseline = {tessera, ast, program};
      const reference = P.execute(program, sample.input);
      const hosted = Calima.run(ast, sample.input);
      if (reference.value !== undefined) same(hosted.value?.toString(), reference.value, `${language} ${sample.name} hosted`);
      else same(hosted.halt, expectedHalt[reference.code], `${language} ${sample.name} hosted halt`);
    }
    const input = Calima.inputOf(baseline.ast, sample.input).input;
    const wasm = W.compile(baseline.tessera);
    const wasmRun = W.instantiate(wasm).run(input);
    const nativeBuild = run(compiler, Buffer.from(baseline.tessera));
    same(nativeBuild.status, 0, `${sample.name} native compile`);
    const program = path.join(tmp, `profile_${index}${process.platform === "win32" ? ".exe" : ""}`);
    fs.writeFileSync(program, nativeBuild.stdout);
    fs.chmodSync(program, 0o755);
    const nativeRun = run(program, Buffer.from(input));
    const reference = P.execute(baseline.program, sample.input);
    if (reference.value !== undefined) {
      same(wasmRun.halt, 0, `${sample.name} wasm halt`);
      same(nativeRun.status, 0, `${sample.name} native halt`);
      same(answer(Buffer.from(wasmRun.output), baseline.program.type), reference.value, `${sample.name} wasm value`);
      same(answer(nativeRun.stdout, baseline.program.type), reference.value, `${sample.name} native value`);
    } else {
      same(wasmRun.halt, expectedHalt[reference.code], `${sample.name} wasm refusal`);
      same(nativeRun.status, expectedHalt[reference.code], `${sample.name} native refusal`);
      same(nativeRun.stdout.length, 0, `${sample.name} native refusal output`);
    }
    const asWasm = run(compiler, Buffer.from("(target wasm)\n" + baseline.tessera));
    same(asWasm.status, 0, `${sample.name} compiler wasm`);
    same(asWasm.stdout, Buffer.from(wasm.bytes), `${sample.name} compiler and JS wasm bytes`);
  }

  const pure = P.project(P.parse(P.SAMPLES[4].src, "Calima"), "Haskell");
  for (const changed of [
    pure.replace("-- @mosaic checked-integer.v0.1\n", ""),
    pure.replace("strict-left-to-right", "lazy"),
    pure.replace("mosaic_mul", "arbitrary"),
    pure.replace("effects none", "effects io"),
  ]) {
    assert.throws(() => compileProfile(changed, "Haskell"), P.Refusal);
    checks++;
  }
  for (const language of ["Go", "Python", "Rust"]) {
    const source = P.project(P.parse(P.SAMPLES[4].src, "Calima"), language);
    assert.throws(() => compileProfile(source.replace(/mosaic_mul|\(x \* 2\)/, "unadmitted(x)"), language), P.Refusal);
    checks++;
  }
  const costly = P.parse("function costly(n: i32) -> i32:\n    effects none\n    var i: i32 = 0\n    var j: i32 = 0\n    while i < n limit 10000:\n        i = i + 1\n        j = j + 1\n    return j", "Calima");
  for (const language of ["Go", "Python", "Rust"]) {
    assert.throws(() => compileProfile(P.project(costly, language), language), /worst-case semantic steps/);
    checks++;
  }
  console.log(`RESULT PASS ${checks} checks; four profiles, ${CASES.length} programs, native and WebAssembly`);
} finally {
  fs.rmSync(tmp, {recursive: true, force: true});
}
