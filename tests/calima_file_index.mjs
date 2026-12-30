// Compare the Native file index and checked signatures to the retained AST.
// Reuse one Mosaic-built WebAssembly instance across refusals and programs.
import assert from "node:assert/strict";
import * as Calima from "../calima/calima.mjs";
import {prng, randomProgram9, write} from "../calima/generate.mjs";
import {calimaStage} from "../tools/calima-native-web.mjs";

const web = calimaStage("calima_pilot");
const typeId = type => [null, "u64", "u32", "u8", "i32", "i64", "f64"].indexOf(type);
function run(input, halt = 0) {
  const r = web.run(input);
  assert.equal(r.halt, halt, input.subarray(0, 140).toString());
  if (halt) assert.equal(r.output.length, 0);
  return Buffer.from(r.output);
}
function index(text) { return run(Buffer.from("\x1d" + text)).toString(); }
function calls(fn) {
  const found = [];
  function visit(item) {
    if (!item || typeof item !== "object") return;
    if (item.kind === "call") found.push(item);
    for (const child of Object.values(item)) visit(child);
  }
  visit(fn);
  found.sort((a, b) => a.line - b.line || a.column - b.column);
  return [...new Set(found.map(e => e.name))];
}
let programs = 0, signatures = 0;
function check(text, ast = Calima.check(Calima.parse(text))) {
  const rows = index(text).trimEnd().split("\n");
  const entry = Number(rows.shift());
  assert.equal(entry, ast.functions.indexOf(Calima.entryOf(ast)));
  assert.equal(rows.length, ast.functions.length);
  const offsets = [0];
  for (const line of text.split("\n")) offsets.push(offsets.at(-1) + line.length + 1);
  const frames = [];
  const blocks = [];
  let arenaCount = 0;
  for (const [i, fn] of ast.functions.entries()) {
    const [start, line, ...refs] = rows[i].split(" ").map(Number);
    assert.equal(line, fn.line);
    assert.equal(start, offsets[line - 1]);
    assert.deepEqual(refs, calls(fn).map(n => ast.functions.findIndex(f => f.name === n)));
    const end = i + 1 < rows.length ? offsets[ast.functions[i + 1].line - 1] : text.length;
    const source = Buffer.from(text.slice(i ? start : 0, end));
    const role = i === entry ? (refs.length ? 28 : 27) : (refs.length ? 21 : 17);
    const header = Buffer.from(refs.length ? [30, role, refs.length] : [30, role]);
    const result = run(Buffer.concat([header, ...refs.map(id => frames[id]), source]));
    const size = result.at(-9);
    const signature = result.subarray(-9 - size, -9);
    assert.deepEqual(signature, Buffer.from([fn.name.length, ...Buffer.from(fn.name),
      typeId(fn.type), typeId(Calima.integerTypeOf(fn)), fn.params.length,
      ...fn.params.map(p => typeId(p.type))]));
    frames.push(signature);
    signatures++;
    const lowered = result.subarray(0, -9 - size).toString();
    const body = lowered.slice(lowered.indexOf("\n  (fn c_"), lowered.indexOf("\n  (fn main "));
    blocks.push(body.replace(/\ba([0-9]+)_/g, (_, n) => "a" + (Number(n) + arenaCount) + "_"));
    arenaCount += fn.locals.filter(v => v.size !== undefined).length;
  }
  const expected = Calima.toTessera(ast);
  assert.equal(blocks.join(""), expected.slice(expected.indexOf("\n  (fn c_"), expected.indexOf("\n  (fn main ")));
  programs++;
}
const helper = "function f(x: u64) -> u64:\n    effects none\n    return x\n";
const entry = "function main() -> u64:\n    effects none\n    return f(f(42))\n";
let declarationFaults = 0;
function malformedEffects(text) {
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
for (const bytes of [[30], [30, 0], [30, 4], [30, 21, 1], [30, 28, 0, 0, 0]])
  run(Buffer.from(bytes), 13);
// Entry and helper type retries must skip the tag before reading signatures.
for (const tag of [16, 26]) {
  const input = Buffer.concat([Buffer.from([tag, 1, 1, 102, 1, 1, 1, 1]),
    Buffer.from(entry.replace("f(f(42))", "f(1.0)"))]);
  assert.deepEqual(JSON.parse(run(input)), {schema: "mosaic.calima-native-diagnostic.v1",
    code: 5, line: 3, column: 14});
}
check(("# preamble\n\n" + helper + entry + helper.replace("f(", "last(")
  .replace("return x", "return main() # last(x)")).replaceAll("\n", "\r\n"));
check("function " + "a".repeat(48) + "(" +
  Array.from({length: 12}, (_, n) => "x" + n + ": f64").join(", ") +
  ") -> f64:\n    effects none\n    return x0\n" + helper);
const rng = prng(20270106);
for (let i = 0; i < 120; i++) check(write(randomProgram9(rng, 4), rng, "loose"));
console.log("RESULT PASS", programs, "Calima file indexes,", signatures,
  "signatures and function bodies,", declarationFaults,
  "declaration locations, four binding locations and five malformed frames,",
  edits.size, "edits including", admittedEffects, "accepted declarations");
