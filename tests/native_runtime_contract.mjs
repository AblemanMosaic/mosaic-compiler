// Ordinary SH2 programs, built by the Native compiler. The input table and
// expected answers follow LANGUAGE.md sections 5, 6, 12 and 13.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {compilerEngine, nativeHostTarget} from "../tools/compiler-engine.mjs";
import {checkProfile} from "../tools/profile.mjs";
import W from "../wasm/sh2-wasm-f64-strict.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const host = nativeHostTarget();
const dir = path.join(root, "build", "native-runtime", host);
fs.mkdirSync(dir, {recursive: true});
const source = name => fs.readFileSync(path.join(root, name + ".hlir"), "utf8");
const native = compilerEngine(root, host, "compare");
const wasm = compilerEngine(root, "wasm", "compare");
const empty = Buffer.alloc(0);
const max = (1n << 64n) - 1n;
let builds = 0, runs = 0, refused = 0, preserved = 0;

function product(profile, text, names = []) {
  assert.equal(checkProfile(text, profile), null);
  const program = native.run(Buffer.from(text));
  const web = wasm.run(Buffer.from("(target wasm)\n" + text));
  assert.equal(program.halt, 0, "native offset " + program.offset);
  assert.equal(web.halt, 0, "wasm offset " + web.offset);
  const compiled = W.compile(text);
  assert.ok(web.output.equals(Buffer.from(compiled.bytes)));
  compiled.module = new WebAssembly.Module(web.output);
  assert.deepEqual(WebAssembly.Module.imports(compiled.module),
    names.map(name => ({module: "mosaic_platform", name, kind: "function"})));
  const file = path.join(dir, profile + (++builds) + (host === "win64" ? ".exe" : ""));
  fs.writeFileSync(file, program.output, {mode: 0o700});
  function execute(input, status, output, label) {
    const run = spawnSync(file, [], {input, windowsHide: true, timeout: 10000});
    if (run.error) throw run.error;
    assert.equal(run.status, status, label);
    assert.deepEqual(run.stdout, output, label);
    assert.deepEqual(run.stderr, empty, label);
    runs++;
  }
  return {compiled, execute, instance: imports => W.instantiate(compiled, imports)};
}
function refuse(text, category, label) {
  for (const [engine, prefix] of [[native, ""], [wasm, "(target wasm)\n"]]) {
    const result = engine.run(Buffer.from(prefix + text));
    assert.equal(result.halt, category, label);
    assert.deepEqual(result.output, empty, label);
  }
  assert.throws(() => W.compile(text), /refused/, label);
  refused++;
}
function request(op, i, j) {
  const input = Buffer.alloc(17);
  input[0] = op;
  input.writeBigUInt64LE(BigInt(i), 1);
  input.writeBigUInt64LE(BigInt(j), 9);
  return input;
}
function word(n) {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64LE(BigInt(n));
  return bytes;
}
function runCore(text) {
  const core = product("core", text);
  // Selector 15 initializes the source record before checking the copy.
  const initialized = core.instance();
  assert.equal(initialized.run(request(15, 0, 0)).halt, 0);
  const memory = instance => Buffer.from(instance.memory().subarray(core.compiled.outputBase));
  const beforeRecordCopy = memory(initialized);
  beforeRecordCopy.fill(0, 0, core.compiled.outputCap);
  function check(op, i, j, halt, value, input = request(op, i, j)) {
    const label = [op, i, j, input.length].join("/");
    const expected = halt ? empty : Buffer.isBuffer(value) ? value : word(value);
    const web = core.instance();
    const before = op === 15 ? beforeRecordCopy : memory(web);
    const result = web.run(input);
    assert.equal(result.halt, halt, label);
    assert.deepEqual(Buffer.from(result.output), expected, label);
    core.execute(input, halt, expected, label);
    if (halt === 4 || halt === 2) {
      assert.ok(memory(web).equals(before), label + " changed storage");
      preserved++;
    }
    if (halt === 2) assert.equal(result.used, 0n);
    if (op === 22) assert.equal(result.used, 255n);
  }
  const alphabet = Buffer.from("ABCDEFGHI");
  for (const [op, size] of [[1, 17], [2, 9], [3, 9], [4, 16]]) {
    for (const width of [1, 4, 8]) {
      const last = size - width;
      const bytes = op === 1 ? request(op, last, width) : alphabet;
      const expected = op <= 2 ? Buffer.concat([bytes.subarray(last), word(0)]).readBigUInt64LE()
        : width === 1 ? 90 : width === 4 ? 16909060 : 72623859790382856n;
      check(op, last, width, 0, expected);
      check(op, last + 1, width, 4);
      check(op, max, width, 4);
    }
  }
  for (const [op, last, answer] of [[5, 8, 0], [6, 8, 77], [7, 8, 0], [8, 8, 73],
    [9, 5, 0], [10, 1, 0], [11, 5, 1], [12, 1, 1]]) {
    check(op, last, 2, 0, answer);
    check(op, last + 1, 2, 4);
    check(op, max, 2, 4);
  }
  for (const op of [7, 8]) {
    check(op, 0, 3, 4);
    check(op, 0, max, 4);
  }
  for (const [op, end, expected] of [[13, 9, 65], [14, 9, 73], [16, 17, 0]]) {
    check(op, end - 1, 1, 0, expected);
    check(op, end, 0, 0, 0);
    for (const [i, n] of [[end, 1], [end + 1, 0], [max, 1], [1, max], [0, 10]])
      check(op, i, n, 4);
  }
  check(15, 8, 0, 0, 91);
  check(15, 0, 8, 0, 0);
  for (const i of [9, max]) {
    check(15, i, 0, 4);
    check(15, 0, i, 4);
  }
  check(17, 1, 0, 0, Buffer.from("AABCDEFGH"));
  check(17, 0, 1, 0, Buffer.from("BCDEFGHII"));
  check(18, 16, 0, 0, Buffer.alloc(16));
  check(18, 17, 0, 11);
  check(18, max, 0, 11);
  for (const op of [19, 20, 21]) {
    check(op, 4, 0, 0, 4);
    check(op, 5, 0, op === 19 ? 32 : 9);
  }
  // 29 fixed charges plus two for each pass of the while loop.
  check(22, 113, 0, 0, 113);
  check(22, 114, 0, 8);
  check(0, 0, 0, 4, null, Buffer.alloc(16));
  check(0, 0, 0, 0, 0, Buffer.alloc(24));
  check(0, 0, 0, 2, null, Buffer.alloc(25, 81));
  // The active input extent changes on each invocation, even when bytes
  // from an earlier, longer frame remain in the instance.
  const kept = core.instance();
  const full = Buffer.concat([request(1, 16, 8), Buffer.from("ABCDEFG")]);
  check(1, 16, 8, 0, full.subarray(16), full);
  assert.deepEqual(Buffer.from(kept.run(full).output), full.subarray(16));
  const original = Buffer.from(kept.memory());
  assert.equal(kept.run(Buffer.alloc(25, 81)).halt, 2);
  assert.ok(original.equals(kept.memory()));
  for (const input of [request(1, 16, 8), request(16, 16, 8)]) {
    const short = kept.run(input);
    assert.equal(short.halt, 4);
    assert.equal(short.output.length, 0);
    assert.ok(memory(kept).equals(original.subarray(core.compiled.outputBase)));
  }
  assert.deepEqual(Buffer.from(kept.run(full).output), full.subarray(16));
  preserved += 3;
}

// Exercise the same declarations under a standalone console and an explicit
// platform host. A naked platform executable must stop at the first call.
function checkEffects() {
  const consoleSource = source("tests/system_console").replace("(output 1)", "(output 1) (depth 4)");
  const names = ["console_read", "console_write"];
  for (const profile of ["system", "platform"]) {
    const text = consoleSource.replace("(effects system)", "(effects " + profile + ")");
    const program = product(profile, text, names);
    const answer = Buffer.from("Jello\n");
    if (profile === "platform") {
      program.execute(empty, 11, empty, "missing platform host");
      assert.throws(() => program.instance({mosaic_platform: {}}), WebAssembly.LinkError);
    } else program.execute(Buffer.from("J"), 0, answer, "declared console");
    for (const count of [1n, 2n]) {
      const events = [];
      const instance = program.instance({mosaic_platform: {
        console_read(at, size) {
          assert.equal(size, 1);
          events.push("read");
          instance.memory()[at] = 74;
          return count;
        },
        console_write(at, size) {
          assert.equal(size, 6);
          events.push("write");
          assert.deepEqual(Buffer.from(instance.memory().slice(at, at + size)), answer);
          return 6n;
        },
      }});
      const outcome = instance.run(empty);
      assert.equal(outcome.halt, count === 1n ? 0 : 11);
      assert.equal(outcome.output.length, 0);
      assert.deepEqual(events, count === 1n ? ["read", "write"] : ["read"]);
    }
  }
  for (const [name, code] of [
    ["bind_under_bounded_stream", 20], ["host_under_bounded_stream", 20],
    ["host_expression_under_bounded_stream", 20], ["host_undeclared", 14],
    ["platform_without_bind", 21], ["reads_stream", 15], ["writes_stream", 15],
    ["writes_data_arena", 15], ["reads_unknown_arena", 14], ["writes_unknown_arena", 14],
    ["sink_with_writes", 15], ["writes_without_count", 15],
  ]) refuse(source("tests/fixtures/refuse/" + name), code, name);
  refuse(consoleSource.replace("console_read (class", "other_read (class"), 20, "unknown system binding");
  refuse(consoleSource.replace("(reads line)", "(reads incoming line)"), 20, "extra system region");
}

function checkRegions(text) {
  for (const [from, to] of [
    ["call store scratch", "call store input"],
    ["call store scratch", "call store alphabet"],
    ["(dst (bytes))", "(dst (bytes read))"],
    ["copy scratch i alphabet", "copy input i alphabet"],
    ["copy scratch i alphabet", "copy alphabet i alphabet"],
    ["(get rows tail i)", "(get rows slots i)"],
    ["(geta rows slots i j)", "(geta rows tail i j)"],
  ]) {
    assert.ok(text.includes(from));
    refuse(text.replace(from, to), 15, to);
  }
  const floating = text.replaceAll("(slots u64 3)", "(slots f64 3)")
    .replace("j (u64 73)", "j (f64 73)")
    .replaceAll(/\(geta (items|rows) slots i j\)/g, "(ftoi $&)");
  const program = product("core-f64", floating);
  for (const [i, j, halt] of [[8, 2, 0], [8, 3, 4], [9, 0, 4]]) {
    const input = request(8, i, j);
    const expected = halt ? empty : word(73);
    program.execute(input, halt, expected, "floating-point array");
    const result = program.instance().run(input);
    assert.equal(result.halt, halt);
    assert.deepEqual(Buffer.from(result.output), expected);
  }
}

// The byte surcharge is charged before the first byte moves. Check its
// effect on a kept instance, even when a later return runs out of fuel.
function checkCopyFuel() {
  for (const fuel of [1, 2, 3]) {
    const text = `(module bulk (profile sh2) (entry main)
 (fuel ${fuel}) (effects bounded_stream) (input 64) (output 64) (depth 1)
 (fn main (params) (locals) (returns u64)
  (block (copy output (u64 0) input (u64 0) (u64 64)) (return (u64 64)))))`;
    const program = product("core", text);
    const data = Buffer.alloc(64, 81);
    const halt = fuel < 3 ? 8 : 0;
    const expected = halt ? empty : data;
    program.execute(data, halt, expected, "copy fuel " + fuel);
    const web = program.instance();
    const result = web.run(data);
    assert.equal(result.halt, halt);
    assert.deepEqual(Buffer.from(result.output), expected);
    assert.equal(result.used, BigInt(fuel));
    const offset = program.compiled.outputBase;
    assert.deepEqual(Buffer.from(web.memory().slice(offset, offset + 64)), fuel === 1 ? Buffer.alloc(64) : data);
  }
}

try {
  const text = source("tests/fixtures/native-runtime");
  checkRegions(text);
  checkCopyFuel();
  checkEffects();
  runCore(text);
  console.log("RESULT PASS", builds, "Native runtime modules on", host, runs, "runs,",
    preserved, "unchanged WebAssembly storage checks,", refused, "refusals on both targets");
} finally { native.dispose(); wasm.dispose(); }
