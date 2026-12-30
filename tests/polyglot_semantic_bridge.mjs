// Cross-check the shared scalar model before comparing executable behavior.
// Optional R027 input is the IDE's native/frontend.hlir, never a prebuilt binary.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import * as Calima from "../calima/calima.mjs";
import P from "../polyglot/profiles/core.cjs";
import {compileProfile, inspectProfile} from "../polyglot/profiles/compile.mjs";
import W from "../wasm/sh2-wasm-f64-strict.js";
import {calimaStage} from "../tools/calima-native-web.mjs";
import {compilerEngine, nativeHostTarget} from "../tools/compiler-engine.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const languages = ["Calima", "Python", "QBASIC", "HLIR", "C", "Go", "Rust", "Lisp", "Haskell"];
const code = ["RETURNED", "DIV_ZERO", "INTEGER_RANGE", "INPUT_RANGE", "REQUIREMENT", "LOOP_FUEL", "GLOBAL_FUEL"];
const halt = {RETURNED: 0, DIV_ZERO: 6, INTEGER_RANGE: 5, REQUIREMENT: 13, LOOP_FUEL: 9};
if (process.argv.length !== 2 && !(process.argv.length === 4 && process.argv[2] === "--r027"))
  throw new Error("usage: node tests/polyglot_semantic_bridge.mjs [--r027 PATH_TO_FRONTEND_HLIR]");
const engine = compilerEngine(root, "wasm", "native");
const host = compilerEngine(root, nativeHostTarget(), "native");
const dir = path.join(root, "build/polyglot-semantic", process.platform);
fs.mkdirSync(dir, {recursive: true});
function hostProgram(source, name) {
  const built = host.run(Buffer.from(source));
  assert.equal(built.halt, 0, name);
  const exe = path.join(dir, name + (process.platform === "win32" ? ".exe" : ""));
  fs.writeFileSync(exe, built.output, {mode: 0o700});
  return (input, expected) => {
    const result = spawnSync(exe, [], {input, windowsHide: true});
    assert.equal(result.status, expected.halt, result.error?.message || name);
    assert.deepEqual(result.stdout, Buffer.from(expected.output), name);
  };
}
function compile(source) {
  const built = engine.run(Buffer.from("(target wasm)\n" + source));
  assert.equal(built.halt, 0);
  const strict = W.compile(source);
  assert.ok(Buffer.from(strict.bytes).equals(built.output), "strict and native compiler disagree");
  const artifact = {...strict, module: new WebAssembly.Module(built.output)};
  // R027 uses persistent arenas. The IDE starts each request with clean memory.
  return input => W.instantiate(artifact).run(input);
}
function loadIde(file) {
  const bytes = fs.readFileSync(file);
  assert.equal(createHash("sha256").update(bytes).digest("hex"),
    "0a4b8a8593add1b8f6ec875c1043809acea72240445e06824efe7ed38a332eb6", "unexpected R027 scalar frontend");
  // The original SH2 module predates the compiler's explicit recursion certificate.
  const source = bytes.toString("ascii").replace("(output 62000)", "(output 62000) (depth 32)");
  const run = compile(source);
  const verify = hostProgram(source, "r027-frontend");
  return (source, language, target, lower) => {
    const input = Buffer.concat([Buffer.from([Number(lower), languages.indexOf(language),
      languages.indexOf(target)]), Buffer.from(source)]);
    const result = run(input);
    if (language === "Calima" && lower) verify(input, result);
    assert.equal(result.halt, 0, language + " -> " + target);
    const [type, arity, editable] = result.output;
    const parts = Buffer.from(result.output).subarray(3).toString().split("\0");
    assert.equal(parts.length, 5);
    assert.equal(parts.pop(), "");
    const [view, calima, canonical, tessera] = parts;
    return {type, arity, editable, view, calima, canonical, tessera};
  };
}
const fronts = new Map();
function stage(name, input) {
  if (!fronts.has(name)) fronts.set(name, calimaStage(name));
  const result = fronts.get(name).run(input);
  assert.equal(result.halt, 0, name);
  return Buffer.from(result.output).toString();
}
const scalar = new Set(["C", "Python", "Go", "Rust", "Haskell"]);
let views = 0, projections = 0, executions = 0;
function check(sample, ide) {
  const p = P.parse(sample.src, "Calima");
  const canonical = P.canonical(p);
  const identity = P.id(p);
  const calima = P.project(p, "Calima");
  const original = Calima.check(Calima.parse(calima));
  const expected = Calima.toTessera(original);
  const tessera = stage("calima_pilot", Buffer.from(calima));
  assert.equal(tessera, expected, p.name);
  let ideModule;
  for (const language of P.editableFor(p)) {
    const source = P.project(p, language);
    const view = inspectProfile(source, language);
    assert.equal(P.canonical(view.program), canonical, language);
    assert.equal(view.semanticId, identity);
    assert.equal(view.calima, calima);
    assert.equal(view.tessera, tessera);
    const hlir = view.hlir;
    const fromHlir = P.parse(hlir, "HLIR");
    assert.equal(P.canonical(fromHlir), canonical);
    assert.equal(P.project(fromHlir, "Calima"), calima);
    views++;
    if (scalar.has(language)) {
      const name = language === "Go" ? "go_expr_frontend" : language.toLowerCase() + "_profile_frontend";
      const actual = stage(name, Buffer.from(source));
      assert.equal(actual, calima, language);
      const mode = language === "C" ? [] : [8];
      assert.equal(stage("calima_pilot", Buffer.concat([Buffer.from(mode), Buffer.from(actual)])), tessera);
      projections++;
    }
    if (ide) {
      const reply = ide(source, language, "HLIR", true);
      assert.equal(reply.type, p.type === "i32" ? 1 : 2);
      assert.equal(reply.arity, p.params.length);
      assert.equal(reply.editable, 1);
      assert.equal(reply.canonical, canonical);
      assert.equal(P.canonical(P.parse(reply.view, "HLIR")), canonical);
      assert.equal(P.canonical(P.parse(reply.calima, "Calima")), canonical);
      const back = ide(reply.view, "HLIR", language, false);
      assert.equal(back.canonical, canonical);
      assert.equal(back.editable, 1);
      assert.equal(P.canonical(P.parse(back.view, language)), canonical);
      assert.ok(reply.tessera.length);
      ideModule ??= reply.tessera;
      assert.equal(reply.tessera, ideModule, language + " changed the IDE module");
    }
  }
  // Build each distinct lowering once after every route has agreed on its bytes.
  const run = compile(tessera);
  const other = ide && compile(ideModule);
  const verifyCalima = hostProgram(tessera, "calima-" + p.name);
  const verifyIde = ide && hostProgram(ideModule, "r027-" + p.name);
  for (const args of [sample.input, ...sample.extra ?? []]) {
    const ref = P.execute(p, args);
    const input = Calima.inputOf(original, args).input;
    const answer = run(input);
    verifyCalima(input, answer);
    const status = ref.code ?? ref.status;
    assert.equal(answer.halt, halt[status], p.name);
    const value = b => (p.type === "i32" ? b.readBigInt64LE() : b.readBigUInt64LE()).toString();
    if (answer.halt) assert.equal(answer.output.length, 0);
    else {
      assert.equal(answer.output.length, 8);
      assert.equal(value(Buffer.from(answer.output)), ref.value);
    }
    if (other) {
      const result = other(input);
      verifyIde(input, result);
      assert.equal(result.halt, 0);
      const record = Buffer.from(result.output);
      assert.equal(record.length, 32);
      assert.equal(code[Number(record.readBigUInt64LE())], status, p.name);
      if (!answer.halt) assert.equal(value(record.subarray(8)), ref.value);
      assert.equal(record.readBigUInt64LE(16), BigInt(ref.steps));
      assert.equal(record.readBigUInt64LE(24), BigInt(ref.iterations));
    }
    executions++;
  }
}
// Link the IDE's named-stage example to a multi-function Calima entry.
// This fixture covers one scalar graph and an edit, with different input
// layouts and result records on the two routes.
function namedExample(file) {
  const bytes = fs.readFileSync(path.join(path.dirname(file), "labs.hlir"));
  assert.equal(createHash("sha256").update(bytes).digest("hex"),
    "a01e591b182a98413da20a3e00c718380b8bb1c6b8e31d02a9bf9d5e98330826", "unexpected R027 lab frontend");
  const labs = compile(bytes.toString("ascii").replace("(output 62000)", "(output 62000) (depth 32)"));
  const graph = "module named:\n    input arg0: i32\n    stage stage0 = scale(arg0)\n" +
    "    stage stage1 = shift(stage0)\n    stage stage2 = combine(stage1, arg0)\n    return stage2";
  const main = "function main(arg0: i32) -> i32:\n    effects none\n" +
    "    var stage0: i32 = scale(arg0)\n    var stage1: i32 = shift(stage0)\n" +
    "    var stage2: i32 = combine(stage1, arg0)\n    return stage2\n";
  function project(text, from, to) {
    const r = labs(Buffer.concat([Buffer.from([3, from, to]), Buffer.from(text)]));
    assert.equal(r.halt, 0, languages[from] + " -> " + languages[to]);
    assert.deepEqual([...r.output.subarray(0, 3)], [1, 0, 1]);
    const [view, calima, canonical, module, layout, end] = Buffer.from(r.output).subarray(3).toString().split("\0");
    assert.equal(layout, "i");
    assert.equal(end, "");
    return {view, calima, canonical, module};
  }
  let previous;
  for (const delta of [3, 4]) {
    const draft = graph + "\n\nfunction scale(x: i32) -> i32:\n    effects none\n    return (x * 2)\n\n" +
      "function shift(x: i32) -> i32:\n    effects none\n    return (x + " + delta + ")\n\n" +
      "function combine(a: i32, b: i32) -> i32:\n    effects none\n    return (a - b)\n";
    const base = project(draft, 0, 0);
    assert.notEqual(base.canonical, previous);
    previous = base.canonical;
    for (let id = 0; id < languages.length; id++) {
      const forward = project(draft, 0, id);
      assert.equal(forward.canonical, base.canonical);
      const back = project(forward.view, id, 0);
      assert.equal(back.canonical, base.canonical);
      assert.equal(back.module, base.module);
    }
    assert.ok(base.calima.startsWith(graph + "\n\n"));
    const source = base.calima.slice(graph.length + 2) + "\n" + main;
    const win = process.platform === "win32";
    const input = path.join(dir, "named.calima");
    const output = path.join(dir, "named.hlir");
    fs.writeFileSync(input, source);
    const lowered = spawnSync(win ? "powershell.exe" : "bash", win ?
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "native/build-calima.ps1",
        "-Source", input, "-Output", output, "-Mode", "lower"] :
      ["native/build-calima.sh", input, output, "--lower"], {cwd: root, windowsHide: true});
    assert.equal(lowered.status, 0, lowered.stderr.toString());
    const module = fs.readFileSync(output, "ascii");
    assert.equal(module, Calima.toTessera(Calima.parse(source)));
    const calima = compile(module), ide = compile(base.module);
    const verify = hostProgram(module, "named-calima-" + delta);
    const verifyIde = hostProgram(base.module, "named-ide-" + delta);
    for (const arg of [7, -11, 2147483647]) {
      const word = Buffer.alloc(8);
      word.writeBigInt64LE(BigInt(arg));
      const packed = word.subarray(0, 4);
      const result = calima(word), other = ide(packed);
      verify(word, result);
      verifyIde(packed, other);
      assert.equal(other.halt, 0);
      const record = Buffer.from(other.output);
      assert.equal(record.length, 40);
      const overflow = arg === 2147483647;
      assert.equal(record.readBigUInt64LE(), overflow ? 2n : 0n);
      assert.equal(result.halt, overflow ? 5 : 0);
      if (overflow) assert.equal(result.output.length, 0);
      else {
        assert.equal(record.readBigInt64LE(8), BigInt(arg + delta));
        assert.equal(Buffer.from(result.output).readBigInt64LE(), BigInt(arg + delta));
      }
    }
  }
  console.log("RESULT PASS R027 named module and edit, 18 view round trips and six paired executions");
}
try {
  const ide = process.argv[3] && loadIde(process.argv[3]);
  if (ide) namedExample(process.argv[3]);
  const loop = P.parse(P.SAMPLES[0].src, "Calima");
  assert.throws(() => inspectProfile(P.project(loop, "Haskell"), "Haskell"), P.Refusal);
  assert.throws(() => inspectProfile("(module m (profile sh2))", "HLIR"), P.Refusal);
  assert.throws(() => compileProfile(P.project(loop, "HLIR"), "HLIR"), RangeError);
  assert.throws(() => inspectProfile(P.SAMPLES[0].src.replace("limit 1000", "limit 10000"), "Calima"),
    /100,000-step profile budget/);
  const scale = inspectProfile(P.SAMPLES[4].src, "Calima");
  const edited = inspectProfile(scale.hlir.replace("(i32 2)", "(i32 3)"), "HLIR");
  assert.notEqual(edited.semanticId, scale.semanticId);
  assert.notEqual(edited.tessera, scale.tessera);
  for (const sample of P.SAMPLES) check(sample, ide);
  assert.equal(views, 78);
  assert.equal(projections, 42);
  for (const [expr, x] of [["x + 1", "2147483647"], ["quotient(1, x)", "0"]])
    check({src: "function edge(x: i32) -> i32:\n    effects none\n    return " + expr,
      input: [x], extra: [["2"]]}, ide);
  console.log("RESULT PASS", views, "canonical view round trips,", projections,
    "Native projections,", executions, "executions against the scalar evaluator",
    ide ? "and R027 SH2" : "(R027 not requested)");
} finally { engine.dispose(); host.dispose(); }
