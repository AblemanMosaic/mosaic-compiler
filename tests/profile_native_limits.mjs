// The same Mosaic-built stages must handle valid and invalid requests in sequence.
import {expandedHaskell} from "./fixtures/haskell-branches.mjs";
import {deepEquality} from "./fixtures/profile-conditions.mjs";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import P from "../polyglot/profiles/core.cjs";
import {calimaStage} from "../tools/calima-native-web.mjs";
import {compilerEngine, nativeHostTarget} from "../tools/compiler-engine.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const languages = ["Go", "C", "Rust", "Haskell", "Python"];
const webOnly = process.argv.includes("--web");
const selected = process.argv.slice(2).filter(arg => arg !== "--web");
for (const language of selected) assert.ok(languages.includes(language), "Unknown profile " + language);
const engine = webOnly ? null : compilerEngine(root, nativeHostTarget(), "native");
const dir = path.join(root, "build/profile-native-limits", process.platform);
if (engine) fs.mkdirSync(dir, {recursive: true});
function stage(name) {
  const web = calimaStage(name);
  const exe = path.join(dir, name + (process.platform === "win32" ? ".exe" : ""));
  if (engine) {
    const built = engine.run(fs.readFileSync(path.join(root, "native", name + ".hlir")));
    assert.equal(built.halt, 0, name);
    fs.writeFileSync(exe, built.output, {mode: 0o700});
  }
  function run(source, halt) {
    const input = Buffer.from(source);
    const result = web.run(input);
    assert.equal(result.halt, halt, name + " " + source.slice(-120));
    const output = Buffer.from(result.output);
    if (engine) {
      const host = spawnSync(exe, [], {input, windowsHide: true});
      assert.equal(host.status, halt, name);
      assert.deepEqual(host.stdout, output, name);
    }
    return output.toString();
  }
  run.web = input => web.run(input);
  return run;
}

let cases = 0, prefixes = 0;
function check(language) {
  const name = language.toLowerCase();
  const front = stage(language === "Go" ? "go_expr_frontend" : name + "_profile_frontend");
  const explain = stage(name + "_profile_diagnostic");
  function test(source, at = null, checkNegation = false) {
    let projection;
    try {
      const parsed = P.parse(source, language);
      if (P.project(parsed, language) === source) {
        const text = P.project(parsed, "Calima");
        if (!checkNegation || (language === "C" ?
            P.execute(parsed, ["1"]).status === "RETURNED" :
            P.canonical(P.parse(text, "Calima")) === P.canonical(parsed))) projection = text;
      }
    } catch (error) { assert.ok(error instanceof P.Refusal); }
    assert.equal(projection !== undefined, at === null, language + " " + source.slice(-120));
    assert.equal(front(source, at === null ? 0 : 13), projection ?? "");
    const lines = at === null ? [] : source.slice(0, at).split("\n");
    assert.deepEqual(JSON.parse(explain(source, 0)), {
      schema: "mosaic.profile-native-diagnostic.v1", language, code: 13,
      line: lines.length, column: lines.length ? lines.at(-1).length + 1 : 0, stage: language,
    }, language + " " + source.slice(-120));
    cases++;
  }
  const project = src => P.project(P.parse(src, "Calima"), language);
  const base = project("function example(x: i32) -> i32:\n    effects none\n    return x");
  const ret = expr => base.slice(0, base.lastIndexOf("x")) + expr + base.slice(base.lastIndexOf("x") + 1);
  const hs = language === "Haskell";
  const brace = !hs && language !== "Python";
  const atom = s => hs ? "(" + s + ")" : s;
  if (hs || brace) {
    // The adapter checks canonical identity after reparsing Calima. C has
    // a separate contract and must preserve each checked intermediate.
    const neg = e => hs ? "(mosaic_neg " + e + ")" : "mosaic_neg(" + e + ")";
    for (const width of ["i32", "u64"]) {
      const start = project("function demo(x: " + width + ") -> " + width +
        ":\n    effects none\n    return x");
      for (const value of ["0", "1", "-1", "2147483647", "-2147483647",
                           "2147483648", "-2147483648", "18446744073709551616"]) {
        const literal = atom(value);
        const safe = language === "C" && (width === "i32" ?
          Math.abs(Number(value)) <= 2147483647 : value === "0");
        for (const expr of [neg(literal), neg(neg(literal))]) {
          const source = start.slice(0, start.lastIndexOf("x")) + expr + start.slice(start.lastIndexOf("x") + 1);
          test(source, safe ? null : source.lastIndexOf(literal), true);
        }
      }
    }
    test(ret(neg(neg("x"))));
    test(ret(neg(hs ? "(mosaic_add x (1))" : "mosaic_add(x, 1)")));
  }
  for (const word of ["constructor", "prototype", "a".repeat(49)]) {
    const source = base.replaceAll("example", word);
    test(source, source.indexOf(word) + (word.length > 48 ? 48 : 0));
  }
  const param = base.replaceAll(/\bx\b/g, "prototype");
  test(param, param.indexOf("prototype"));
  for (const word of ["1".repeat(68), "x".repeat(1024)]) {
    const source = ret(atom(word));
    test(source, source.indexOf(word) + 48);
  }
  const zero = ret(atom("-0"));
  const offset = ["C", "Rust"].includes(language) ? 1 : 0;
  test(zero, zero.lastIndexOf("-0") + offset);
  if (brace) {
    if (language === "C") {
      for (const width of ["i32", "u64"]) {
        const empty = project("function example() -> " + width + ":\n    effects none\n    return 0");
        const at = empty.indexOf("void");
        assert.ok(at > 0);
        test(empty);
        test(empty.replace("void", ""), at);
        test(empty.replace("void", "void" + (width === "i32" ? "int32_t" : "uint64_t") + " x"), at + 4);
      }
    }
    const local = project("function example(x: i32) -> i32:\n    effects none\n" +
      "    var item: i32 = x\n    item = x\n    return item");
    // A bad first byte belongs to the identifier, before its delimiter.
    for (const word of ["_bad", "7bad"]) {
      for (const at of [local.indexOf("example"), local.indexOf("x", local.indexOf("(")),
        local.indexOf("item"), local.lastIndexOf("item =")]) {
        assert.ok(at > 0);
        const text = local.slice(0, at) + word + local.slice(at);
        test(text, at);
      }
    }
    const neg = ret("-x");
    test(neg, neg.lastIndexOf("-x") + offset);
    const deep = ret("mosaic_add(".repeat(48) + "!" + ", 1)".repeat(48));
    test(deep, deep.indexOf("!"));
    // Control depth and expression depth are separate. Inside the deepest
    // branch, 15 Boolean negations and a comparison leave 32 helper levels.
    const block = ["function example(x: i32) -> i32:", "    effects none"];
    for (let i = 1; i < 15; i++) block.push("    ".repeat(i) + "if x >= 0:");
    block.push("    ".repeat(15) + "if " + "not (".repeat(15) + "x < 1" + ")".repeat(15) + ":",
      "    ".repeat(16) + "return x");
    for (let i = 15; i > 0; i--) block.push("    ".repeat(i) + "else:", "    ".repeat(i + 1) + "return 0");
    const condition = project(block.join("\n"));
    // At the control ceiling, the 48th operator can have leaf operands.
    // The diagnostic must point to the child of an excess operator.
    const wrap = (left, right, n, leaf) => condition.replace(
      "(!".repeat(15) + "(x < 1)" + ")".repeat(15), left.repeat(n) + leaf + right.repeat(n));
    for (const [left, right] of [["(!", ")"], ["(", " == true)"], ["(false || ", ")"]]) {
      const valid = wrap(left, right, 48, "true");
      assert.notEqual(valid, condition);
      test(valid);
      const over = wrap(left, right, 49, "true");
      // In a right chain the first excess operand is the left-hand false.
      test(over, left === "(false || " ? over.lastIndexOf("false") : over.indexOf("true"));
      test(valid);
    }
    const comparison = wrap("(!", ")", 47, "(x < 1)");
    test(comparison);
    const excess = wrap("(!", ")", 48, "(x < 1)");
    test(excess, excess.indexOf("x < 1"));
    for (const right of [false, true]) {
      const nested = n => {
        const value = (right ? "mosaic_add(1, " : "mosaic_neg(").repeat(n) + "x" + ")".repeat(n);
        return condition.replace("x < 1", right ? "1 < " + value : value + " < 1");
      };
      test(nested(32));
      for (const n of [33, 48]) {
        const text = nested(n);
        const start = text.indexOf(right ? "mosaic_add(" : "mosaic_neg(");
        const step = (right ? "mosaic_add(1, " : "mosaic_neg(").length;
        // The excess child is the first argument of the 33rd helper.
        test(text, start + 32 * step + "mosaic_neg(".length);
      }
      test(nested(32));
    }
  }
  if (hs) {
    // Lowercase literals would otherwise pass through as Calima Booleans.
    const condition = project("function example(x: i32) -> i32:\n    require not false\n" +
      "    effects none\n    if true == true:\n        return x\n    else:\n        return 0");
    test(condition);
    for (const literal of condition.matchAll(/True|False/g)) {
      const at = literal.index;
      test(condition.slice(0, at) + literal[0].toLowerCase() +
        condition.slice(at + literal[0].length), at);
    }
    for (const word of ["true_value", "false1"]) test(base.replaceAll(/\bx\b/g, word));
    // A parenthesized integer literal costs one further Haskell level.
    const literal = project(deepEquality);
    test(literal, literal.indexOf("(0)"));
    test(project(deepEquality.replace("(x > 0) == (y > 0)", "(x > y) == (x != y)")));
    const long = project("function example(x: i32) -> i32:\n    require " +
      "(".repeat(20) + "x" + " + 1)".repeat(20) + " > 0\n    effects none\n    return x");
    assert.ok(long.split("\n").some(line => line.length > 256));
    test(long);
    const truncated = long.split("\n").slice(0, 4).join("\n").padEnd(4096);
    test(truncated, truncated.length);
    for (const tail of ["(", "(x"]) test(ret(tail), ret(tail).length);
    test(ret("(-x)"), ret("(-x)").lastIndexOf("-x"));
    test(ret("(-1)"));
    const sums = n => ret("(mosaic_add ".repeat(n) + "x" + " (1))".repeat(n));
    for (const deep of [sums(47), ret("(mosaic_neg ".repeat(48) + "x" + ")".repeat(48))]) {
      test(deep);
      test(deep.slice(0, -1), deep.length - 1);
    }
    test(sums(48), sums(48).indexOf("(1)"));
    // Check each continuation kind, with the excess child on either side.
    // A numeric atom costs a level, while x and True are ordinary leaves.
    for (const [left, leaf, right] of [
      ["(mosaic_neg ", "x", ")"], ["(mosaic_add x ", "x", ")"],
      ["(mosaic_sub ", "x", " x)"], ["(not ", "True", ")"],
      ["(True == ", "True", ")"], ["(", "True", " == True)"],
    ]) {
      const nest = n => {
        const expr = left.repeat(n) + leaf + right.repeat(n);
        return leaf === "x" ? ret(expr) : condition.replace("(not False)", expr);
      };
      const good = nest(48), bad = nest(49);
      assert.notEqual(good, bad);
      test(good);
      const opener = bad.indexOf(left.repeat(49));
      assert.ok(opener >= 0);
      const child = bad.indexOf(leaf, opener + left.length * 48);
      assert.ok(child > opener);
      test(bad, child);
      test(good);
    }
    test(expandedHaskell);
  } else {
    const loop = project(P.SAMPLES[0].src);
    for (const limit of ["0001", "0000001", "10000000"])
      test(loop.replace("limit 1000", "limit " + limit), loop.indexOf("limit 1000") + 6);
  }
  if (language === "Python") {
    const loop = project(P.SAMPLES[0].src);
    for (const limit of ["x", "-1", "+1", "1x", "1234a", "1.2"]) {
      const start = loop.indexOf("limit 1000") + 6;
      test(loop.replace("limit 1000", "limit " + limit), start + limit.search(/[^0-9]/));
    }
    const params = Array.from({length: 13}, (_, i) => "v" + i + ": I32");
    const header = n => base.replace("x: I32", params.slice(0, n).join(", "))
      .replace("return x", "return 1");
    test(header(0));
    test(header(12));
    test(header(13), header(13).indexOf("v12"));
    for (const width of ["i32", "u64", "u8", "u32", "i64", "f64"]) {
      const bad = base.replace("x: I32", "x: I32, spare:" + width);
      test(bad, bad.indexOf(":" + width));
    }
    const negated = n => ret("(-".repeat(n) + "x" + ")".repeat(n));
    test(negated(48));
    test(negated(49), negated(49).lastIndexOf("(-"));
    test(negated(48).slice(0, -1), negated(48).length - 1);
    test(base + "\n", base.length);
    test(base + " # comment", base.length + 1);
    const spaced = base + "\n" + " ".repeat(65) + "?";
    test(spaced, spaced.length - 1);
    test(base.slice(0, base.lastIndexOf("\n") + 1).padEnd(4095) + "?", 4095);
  }
  for (const word of ["a".repeat(48), "constructor2", "prototype_name"])
    test(base.replaceAll("example", word));
  test(base);
  if (brace) {
    const header = base.slice(0, base.indexOf("example") + 1);
    test(header, header.length);
  }
  // A prefix may itself be a complete first-stage input. Check the
  // stage status and location range here, exact admission separately.
  for (const source of [base, ...P.SAMPLES.map(sample => project(sample.src))]) {
    if (source.startsWith("-- Restricted:")) continue;
    for (let i = 0; i < source.length; i++) {
      const input = Buffer.from(source.slice(0, i));
      const result = front.web(input);
      const located = explain.web(input);
      assert.ok([0, 13].includes(result.halt), language + " prefix " + i);
      assert.equal(located.halt, 0);
      const {line, column} = JSON.parse(Buffer.from(located.output));
      if (result.halt === 0) assert.deepEqual([line, column], [0, 0]);
      else {
        assert.equal(result.output.length, 0);
        const lines = source.slice(0, i).split("\n");
        assert.ok(line >= 1 && line <= lines.length);
        assert.ok(column >= 1 && column <= lines[line - 1].length + 1);
      }
      prefixes++;
    }
  }
}
try {
  for (const language of selected.length ? selected : languages) check(language);
} finally { engine?.dispose(); }
console.log("RESULT PASS", cases, "profile boundary cases on",
  webOnly ? "WebAssembly" : process.platform + " and WebAssembly", "plus", prefixes, "WebAssembly prefixes");
