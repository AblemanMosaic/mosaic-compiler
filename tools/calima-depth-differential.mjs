// Retained versus strict Native Calima lowering at bounded expression depths.
import assert from "node:assert/strict";
import fs from "node:fs";
import {createRequire} from "node:module";
import * as Calima from "../calima/calima.mjs";

const W = createRequire(import.meta.url)("../wasm/sh2-wasm-f64-strict.js");
const frontend = W.compile(fs.readFileSync(new URL("../native/calima_pilot.hlir", import.meta.url), "ascii"));
const arithmetic = [
  ["neg", e => `-(${e})`], ["add", e => `(1 + ${e})`],
  ["div-left", e => `quotient(${e}, 1)`],
  ["div-right", e => `quotient(1, ${e})`],
  ["mod-left", e => `remainder(${e}, 1)`],
  ["mod-right", e => `remainder(1, ${e})`],
  ["group-div", e => `(quotient(${e}, 1))`],
  ["neg-div", e => `-(quotient(${e}, 1))`],
  ["math", e => `fsqrt(${e})`, "f64"],
  ["mixed", (e, d) => [x => `-(${x})`, x => `(1 + ${x})`,
    x => `quotient(${x}, 1)`][d % 3](e)],
];
const atoms = [
  ["input", depth => `function probe() -> u64:\n    effects input 8\n    return ${"input[".repeat(depth)}0${"]".repeat(depth)}\n`],
  ["array", depth => `function probe() -> u64:\n    effects none\n    var a: u64[2] = 0\n    return ${"a[".repeat(depth)}0${"]".repeat(depth)}\n`],
  ["conversion", depth => `function probe(a: f64, b: i32) -> f64:\n    effects none\n    return ${"f64(i32(".repeat(depth)}a${"))".repeat(depth)}\n`],
  ["math-three", depth => `function probe(a: f64) -> f64:\n    effects none\n    return ${"ffma(".repeat(depth)}a${", 1.0, 0.0)".repeat(depth)}\n`],
];
let arithmeticCount = 0;
let atomCount = 0;
const compare = (name, depth, source) => {
  let expected;
  try { expected = Calima.toTessera(Calima.parse(source)); }
  catch { return false; }
  const actual = W.instantiate(frontend).run(Buffer.from(source));
  assert.equal(actual.halt, 0, `${name} depth ${depth} halted ${actual.halt}`);
  assert.equal(Buffer.from(actual.output).toString(), expected, `${name} depth ${depth}`);
  return true;
};
for (const [name, wrap, type = "i32"] of arithmetic) {
  let expression = "a";
  for (let depth = 1; depth <= 48; depth++) {
    expression = wrap(expression, depth);
    const source = `function probe(a: ${type}) -> ${type}:\n    effects none\n    return ${expression}\n`;
    if (compare(name, depth, source)) arithmeticCount++;
  }
}
for (const [name, source] of atoms)
  for (let depth = 1; depth <= 48; depth++)
    if (compare(name, depth, source(depth))) atomCount++;
assert.equal(arithmeticCount, 456);
assert.equal(atomCount, 168);
console.log(`RESULT PASS ${arithmeticCount} arithmetic and ${atomCount} atom-depth Calima comparisons`);
