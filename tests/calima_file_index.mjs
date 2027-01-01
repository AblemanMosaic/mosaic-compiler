// Compare whole files and the check of their declarations with the retained Calima front end.
// Reuse one Mosaic-built WebAssembly instance across refusals and programs.
import assert from "node:assert/strict";
import * as Calima from "../calima/calima.mjs";
import {prng, randomProgram9, write} from "../calima/generate.mjs";
import {calimaStage} from "../tools/calima-native-web.mjs";

const web = calimaStage("calima_pilot");
function run(input, halt = 0) {
  const r = web.run(input);
  assert.equal(r.halt, halt, input.subarray(0, 140).toString());
  if (halt) assert.equal(r.output.length, 0);
  return Buffer.from(r.output);
}
function index(text) { return run(Buffer.from("\x0f" + text)).toString(); }
let programs = 0, functions = 0;
function check(text, ast = Calima.check(Calima.parse(text))) {
  const expected = Calima.toTesseraWithMap(ast);
  assert.deepEqual(run(Buffer.from("\x0f" + text)), Buffer.from([1]));
  assert.equal(run(Buffer.from(text)).toString(), expected.tessera);
  assert.deepEqual(JSON.parse(run(Buffer.from("\x01" + text))).lineMap, expected.lineMap);
  functions += ast.functions.length;
  programs++;
}
const helper = "function f(x: u64) -> u64:\n    effects none\n    return x\n";
const entry = "function main() -> u64:\n    effects none\n    return f(f(42))\n";
let declarationFaults = 0;
function malformedEffects(text) {
  run(Buffer.from(text), 13);
  assert.throws(() => Calima.check(Calima.parse(text)), error => {
    assert.equal(error.name, "CalimaError");
    assert.deepEqual(JSON.parse(index(text)), {schema: "mosaic.calima-native-diagnostic.v1",
      code: 3, line: error.line, column: error.column}, text);
    declarationFaults++;
    return true;
  });
}
for (const row of ["    effects bogus", "    effects none extra", "    effects noneother",
  "    effects", "    effects  # missing", "    effects input", "    effects input output 2",
  "    effects input a", "    effects input 2 extra", "    effects output 2 input 1",
  "    effects output", "    effects output 1a", "    effects output -1", "    effects inputzzz 2",
  "    effects input 1 output xyz", "    effects input 1 output", "    effects input 1 output 2 extra",
  "    var x: u64 = 0", "    effect none", "    return 4", "", "  effects none",
  "        effects none", "    effectsnone"]) {
  const broken = entry.replace("    effects none", row);
  run(Buffer.from(broken), 13);
  malformedEffects(helper + broken);
  malformedEffects(("# lead\n" + helper.replace("    effects none", row) + entry).replaceAll("\n", "\r\n"));
}
malformedEffects(helper + "function main() -> u64:\n    # no declaration\n");
malformedEffects("function f(x: u64) -> u64:\n    require x > 0\n" + entry);
assert.equal(declarationFaults, 50);
// Mutate the declaration in a file that is otherwise valid. Check the
// full Calima decision before interpreting a successful index as admission.
const edits = new Set();
for (const row of ["    effects none", "    effects input 8", "    effects output 64",
  "    effects input 8 output 8"]) {
  for (let i = 0; i <= row.length; i++) {
    for (const ch of ["", ..." q02#%!@+/e(-.:"]) {
      for (const skip of [0, 1]) edits.add(row.slice(0, i) + ch + row.slice(i + skip));
    }
  }
}
assert.equal(edits.size, 2584);
let admittedEffects = 0;
for (const row of edits) {
  const unit = entry.replace("    effects none", row);
  // The single-function retry must agree with file preflight even when the
  // function starts after comments and the declaration follows a requirement.
  const single = ("# lead\n" + unit.replace("f(f(42))", "1")
    .replace("u64:\n", "u64:\n    require true\n")).replaceAll("\n", "\r\n");
  let expected, refused;
  try { expected = Calima.toTessera(Calima.check(Calima.parse(single))); }
  catch (e) { assert.equal(e.name, "CalimaError"); refused = e; }
  if (refused) {
    run(Buffer.from(single), 13);
    const actual = JSON.parse(run(Buffer.from("\x0c" + single)));
    assert.equal(actual.schema, "mosaic.calima-native-diagnostic.v1");
    assert.deepEqual([actual.line, actual.column], [refused.line, refused.column], row);
  } else assert.equal(run(Buffer.from(single)).toString(), expected, row);
  const text = helper + unit;
  let ast, fault;
  try { ast = Calima.check(Calima.parse(text)); }
  catch (e) { assert.equal(e.name, "CalimaError"); fault = e; }
  assert.equal(Boolean(fault), Boolean(refused), row);
  if (fault) {
    const record = JSON.parse(index(text));
    assert.equal(record.schema, "mosaic.calima-native-diagnostic.v1");
    assert.deepEqual([record.line, record.column], [fault.line, fault.column], row);
  } else {
    check(text, ast);
    admittedEffects++;
  }
}
assert.equal(admittedEffects, 54);
for (const text of [entry + helper, helper + entry.replace("main()", "main(f: u64)"),
  helper + entry.replace("return f(f(42))", "var f: u64 = 1\n    return f"),
  helper.replace("return x", "return f(x)") + entry]) {
  assert.throws(() => Calima.check(Calima.parse(text)), e => {
    assert.equal(e.name, "CalimaError");
    assert.deepEqual(JSON.parse(index(text)), {schema: "mosaic.calima-native-diagnostic.v1",
      code: 6, line: e.line, column: e.column});
    return true;
  });
}
// These bytes once selected parts of a join made by the host scripts.
for (const tag of [4, 5, 6, 7, 9, 10, 13, 14, ...Array.from({length: 15}, (_, i) => 16 + i)]) {
  const text = Buffer.concat([Buffer.from([tag]), Buffer.from(helper + entry)]);
  if (tag === 10 || tag === 13) assert.equal(run(text).toString(), Calima.toTessera(Calima.parse(helper + entry)));
  else run(text, 13);
}
check(("# preamble\n\n" + helper + entry + helper.replace("f(", "last(")
  .replace("return x", "return main() # last(x)")).replaceAll("\n", "\r\n"));
check("function " + "a".repeat(48) + "(" +
  Array.from({length: 12}, (_, n) => "x" + n + ": f64").join(", ") +
  ") -> f64:\n    effects none\n    return x0\n" + helper);
const rng = prng(20270106);
for (let i = 0; i < 120; i++) check(write(randomProgram9(rng, 4), rng, "loose"));
console.log("RESULT PASS", programs, "Calima files with", functions, "functions: text and line maps,",
  declarationFaults, "declaration locations, four binding locations,",
  edits.size, "edits including", admittedEffects, "accepted declarations");
