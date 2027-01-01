// Keep rewritten-line diagnostic columns tied to matching original tokens.
import {expandedHaskell, unknownHaskell} from "./fixtures/haskell-branches.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";

import {compilerEngine, nativeHostTarget} from "../tools/compiler-engine.mjs";
import {calimaStage} from "../tools/calima-native-web.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
if (process.argv.length > 3 || (process.argv.length === 3 && process.argv[2] !== "--web"))
  throw new Error("usage: node tests/profile_origin_diagnostic.mjs [--web]");
const webOnly = process.argv[2] === "--web";
const P = createRequire(import.meta.url)("../polyglot/profiles/core.cjs");
const work = path.join(root, "build/profile-origin-diagnostic", process.platform);
fs.mkdirSync(work, {recursive: true});
const mapper = path.join(work, process.platform === "win32" ? "mapper.exe" : "mapper");
const source = fs.readFileSync(path.join(root, "native/profile_origin.hlir"));
function build(target, input) {
  const engine = compilerEngine(root, target, "native");
  try {
    const result = engine.run(input);
    assert.equal(result.halt, 0);
    return result.output;
  } finally { engine.dispose(); }
}
if (!webOnly) fs.writeFileSync(mapper, build(nativeHostTarget(), source), {mode: 0o700});
const wasm = calimaStage("profile_origin");
let checks = 0;
function invoke(text, expected = 0) {
  const input = Buffer.from(text);
  const result = wasm.run(input);
  assert.equal(result.halt, expected);
  const output = Buffer.from(result.output);
  checks++;
  if (!webOnly) {
    const native = spawnSync(mapper, [], {input, windowsHide: true});
    assert.equal(native.status, expected, text.slice(0, 250));
    assert.deepEqual(output, native.stdout);
    checks += 2;
  }
  return output.toString();
}
function diagnostic(language, original, lowered, code, line, column, sourceLine, sourceColumn, name) {
  const record = JSON.stringify({schema: "mosaic.calima-native-diagnostic.v1", code, line, column});
  const output = invoke(language + "\n" + original + "\0" + lowered + "\0" + record + "\r\n");
  assert.deepEqual(JSON.parse(output), {schema: "mosaic.profile-native-diagnostic.v1",
    language, code, line: sourceLine, column: sourceColumn, stage: "Calima"}, language + " " + name);
  checks++;
}
for (const bad of ["", "Go\nx", "Go\nx\0y", "C\nx\0y\0{}", "Other\nx\0y\0",
  "Go\n" + "x".repeat(4097) + "\0y\0", "Rust\nx\0" + "y".repeat(8193) + "\0",
  "Haskell\nx\0" + "y".repeat(65537) + "\0", "Haskell\nx\0" + "y\n".repeat(8193) + "\0"])
  assert.equal(invoke(bad, 13), "");
function explainName(language, extension, input, line, column, code = 6) {
  const file = path.join(work, "reserved." + extension);
  fs.writeFileSync(file, input + "\n");
  const win = process.platform === "win32";
  const out = spawnSync(win ? "powershell.exe" : "bash", win ?
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "native/mosaic.ps1", "explain", file] :
    ["native/mosaic.sh", "explain", file], {cwd: root, windowsHide: true, encoding: "utf8"});
  assert.equal(out.status, 1, out.stderr);
  assert.deepEqual(JSON.parse(out.stderr), {schema: "mosaic.profile-native-diagnostic.v1",
    language, code, line, column, stage: "Calima"});
  checks += 2;
}
// Replay real first-stage projections and the Mosaic-built name checker.
// Haskell places parameter names below the signature and the declarations.
const pilot = calimaStage("calima_pilot");
const locator = calimaStage("calima_diagnostic");
const haskell = calimaStage("haskell_profile_frontend");
for (const source of [expandedHaskell, unknownHaskell]) {
  const first = haskell.run(Buffer.from(source));
  assert.equal(first.halt, 0);
  const lowered = Buffer.from(first.output);
  assert.ok(lowered.length > 16384);
  const rows = lowered.toString().split("\n");
  if (source === expandedHaskell) {
    const map = invoke("Haskell\n" + source + "\0" + lowered + "\0").trimEnd().split("\n");
    assert.equal(map.length, rows.length);
    assert.equal(map.at(-1), "6\t5");
  } else {
    const fault = locator.run(lowered);
    assert.equal(fault.halt, 0);
    const {code, line, column} = JSON.parse(Buffer.from(fault.output));
    assert.deepEqual([code, line, column], [6, rows.length, rows.at(-1).indexOf("missing") + 1]);
    diagnostic("Haskell", source, lowered.toString(), code, line, column, 6,
      source.split("\n")[5].indexOf("missing") + 1, "expanded branch");
  }
}
const parameters = Array.from({length: 12}, (_, i) => "v" + i + ": i32").join(", ");
const dozen = P.parse("function dozen(" + parameters + ") -> i32:\n" +
  "    require v0 >= 0\n    effects none\n    return v0", "Calima");
for (const language of ["C", "Go", "Rust", "Python", "Haskell"]) {
  const front = calimaStage(language === "Go" ? "go_expr_frontend" : language.toLowerCase() + "_profile_frontend");
  // A type, binding or requirement keyword can repeat in the expression.
  // Boolean operands can also be diagnosed after scanning the final return.
  const capital = language === "Python" || language === "Haskell";
  const ext = {C:"c", Go:"go", Rust:"rs", Python:"py", Haskell:"hs"}[language];
  // A returning if/else can end at EOF, including on the one-line Haskell view.
  // Keep the type error on the original operand when no trailing return exists.
  function rejectedOperand(program, marker, word, code, cli, operator) {
    const base = P.project(P.parse(program, "Calima"), language);
    if (language === "Haskell") marker = "(" + marker + ")";
    const at = base.indexOf(marker);
    assert.ok(at > 0 && at === base.lastIndexOf(marker));
    const input = base.replace(marker, word);
    const point = operator ? input.lastIndexOf(operator, at) : at;
    assert.ok(point > 0, input);
    const line = input.slice(0, point).split("\n").length;
    const column = point - input.lastIndexOf("\n", point);
    const first = front.run(Buffer.from(input));
    assert.equal(first.halt, 0, input);
    const cal = Buffer.from(first.output);
    assert.equal(pilot.run(cal).halt, 13, input);
    const located = locator.run(cal);
    assert.equal(located.halt, 0, input);
    const record = JSON.parse(Buffer.from(located.output));
    assert.equal(record.code, code, input);
    diagnostic(language, input, cal.toString(), code, record.line, record.column, line, column, word);
    if (cli && !webOnly) explainName(language, ext, input, line, column, code);
  }
  for (const width of ["i32","u64"]) {
    const start = "function demo(p: " + width + ") -> " + width + ":\n    effects none\n";
    const branch = start + "    if p < 9:\n        return 301\n    else:\n        return 302";
    rejectedOperand(branch, "301", capital ? "True" : "true", 5, width === "i32");
    rejectedOperand(branch, "302", capital ? "False" : "false", 5, false);
    // A legitimate literal elsewhere on the line is not an arithmetic operand.
    for (const expr of ["p + 304", "304 - p", "(p + 1) * 304", "remainder(304, p)",
                        "quotient(remainder(p, 2), 304)", "304 + (p * 2)"]) {
      const condition = "true and ((" + expr + ") < 10)";
      rejectedOperand(branch.replace("p < 9", condition), "304", capital ? "True" : "true",
        5, width === "i32" && expr.startsWith("quotient"));
    }
    for (const op of ["==", "!=", "<", ">", "<=", ">="]) {
      const sourceOp = op === "!=" && language === "Haskell" ? "/=" : op;
      const earlier = op === "<" || op === ">" ? op + "=" : op;
      const test = "(p " + earlier + " 9) and ((p + 1) " + op + " 304)";
      rejectedOperand(branch.replace("p < 9", test), "304", capital ? "True" : "true",
        5, width === "i32" && (op === "!=" || op === "<"), sourceOp);
    }
    if (language !== "Haskell") {
      const loop = start + "    var z: " + width + " = p\n    while z < 303 limit 5:\n" +
        "        z = z + 1\n    return z";
      for (const word of ["while", "for", "limit"])
        rejectedOperand(loop, "303", word, 6, width === "i32" && word === "limit");
    }
  }
  const localWords = {C:["int32_t","var"],Go:["int32","_"],Rust:["let","mut"],
    Python:["var","_"],Haskell:["let","var"]}[language];
  for (const [site, words] of [
    ["local", ["i32", ...localWords, "not", capital ? "True" : "true"]],
    ["require", ["require", "or", "and"]],
    ["assignment", language === "Haskell" ? [] : [capital ? "False" : "false", "not"]],
  ]) {
    if (!words.length) continue;
    const model = P.parse("function demo(p: i32) -> i32:\n" +
      (site === "require" ? "    require p > 0\n" : "") +
      "    effects none\n    var a: i32 = p\n" +
      (site === "assignment" ? "    a = p\n" : "") + "    return a", "Calima");
    const base = P.project(model, language);
    const at = site === "require" ? base.indexOf("p >") : base.lastIndexOf("p");
    assert.ok(at > 0);
    for (const word of words) {
      const input = base.slice(0, at) + word + base.slice(at + 1);
      const first = front.run(Buffer.from(input));
      const label = language + " " + site + " " + word;
      assert.equal(first.halt, 0, label);
      const cal = Buffer.from(first.output);
      assert.equal(pilot.run(cal).halt, 13, label);
      const record = JSON.parse(Buffer.from(locator.run(cal).output));
      const code = ["true","false","not","_","or","and","i32"].includes(word.toLowerCase()) ? 5 : 6;
      assert.equal(record.code, code, label);
      const line = base.slice(0, at).split("\n").length, column = at - base.lastIndexOf("\n", at);
      diagnostic(language, input, cal.toString(), code, record.line, record.column, line, column, label);
      if (!webOnly && word.toLowerCase() === "true") {
        const ext = {C:"c", Go:"go", Rust:"rs", Python:"py", Haskell:"hs"}[language];
        explainName(language, ext, input, line, column, code);
      }
    }
  }
  // A call head disappears during projection. An unknown operand with
  // the same spelling must retain its own position, even inside that call.
  for (const [expr, name] of [
    ["x + value", "mosaic_add"], ["x - value", "mosaic_sub"], ["x * value", "mosaic_mul"],
    ["quotient(x, value)", "mosaic_div"], ["remainder(x, value)", "mosaic_mod"],
    ["-value", "mosaic_neg"], ["(x + value) + value", "mosaic_add"], ["x", "mosaic_require"]
  ]) {
    const model = P.parse("function example(x: i32) -> i32:\n    require x < 10\n" +
      "    effects none\n    return " + expr.replaceAll("value", "x"), "Calima");
    const base = P.project(model, language);
    const at = expr === "x" ? base.indexOf("x <") : base.lastIndexOf("x");
    assert.ok(at > 0);
    const input = base.slice(0, at) + name + base.slice(at + 1);
    const first = front.run(Buffer.from(input));
    assert.equal(first.halt, 0, language + " " + name);
    const cal = Buffer.from(first.output);
    assert.equal(pilot.run(cal).halt, 13);
    const record = JSON.parse(Buffer.from(locator.run(cal).output));
    assert.equal(record.code, 6);
    const head = input.slice(0, at);
    diagnostic(language, input, cal.toString(), 6, record.line, record.column,
      head.split("\n").length, at - head.lastIndexOf("\n"), "helper operand " + name);
    if (!webOnly && expr === "x + value") {
      const ext = {C: "c", Rust: "rs", Go: "go", Haskell: "hs", Python: "py"}[language];
      explainName(language, ext, input, head.split("\n").length, at - head.lastIndexOf("\n"));
    }
  }
  // Keep original operands distinct from real calls and generated statements.
  const names = ["quotient", "remainder", "not", "return"];
  if (language === "Haskell") names.push("True", "False");
  else if (language !== "Python") names.push("true", "false");
  if (language === "Go") names.push("_");
  for (const name of names) {
    const builtin = name === "remainder" ? name : "quotient";
    for (const expr of ["x", builtin + "(x, x)", builtin + "(x, x) + x", "x + x", "x + (x * x)"]) {
      const model = P.parse("function example(x: i32) -> i32:\n    effects none\n    return " + expr, "Calima");
      const base = P.project(model, language);
      const last = base.lastIndexOf("x");
      const at = expr.startsWith("x + ") ? base.indexOf("x", base.lastIndexOf("\n", last)) : last;
      assert.ok(at > 0);
      const input = base.slice(0, at) + name + base.slice(at + 1);
      const first = front.run(Buffer.from(input));
      if (language === "Python" && name === "not" && expr.startsWith("x + ")) {
        assert.equal(first.halt, 13);
        continue;
      }
      assert.equal(first.halt, 0, language + " " + name);
      const cal = Buffer.from(first.output);
      assert.equal(pilot.run(cal).halt, 13);
      const record = JSON.parse(Buffer.from(locator.run(cal).output));
      const code = name === "return" ? 6 : 5;
      assert.equal(record.code, code, language + " " + expr + " " + name);
      const line = input.slice(0, at).split("\n").length, column = at - input.lastIndexOf("\n", at);
      diagnostic(language, input, cal.toString(), code, record.line, record.column, line, column, expr + " " + name);
      if (!webOnly && expr === "quotient(x, x)" &&
          (name === "quotient" || (language === "Haskell" && name === "return") ||
           (language === "Go" && name === "_") || (language === "Rust" && name === "true"))) {
        const ext = {C: "c", Rust: "rs", Go: "go", Haskell: "hs", Python: "py"}[language];
        explainName(language, ext, input, line, column, code);
      }
    }
  }
  const original = P.project(dozen, language);
  for (const [before, after, code] of [["dozen", "class", 4], ["v0", "class", 4],
    ["v5", "class", 4], ["v11", "class", 4], ["v11", "v1", 6]]) {
    const header = language === "Haskell" && before !== "dozen" ? "dozen v0" : "dozen";
    const at = original.indexOf(before, original.indexOf(header));
    assert.ok(at >= 0);
    const input = before === "dozen" ? original.replaceAll(before, after) :
      original.slice(0, at) + after + original.slice(at + before.length);
    const projected = front.run(Buffer.from(input));
    assert.equal(projected.halt, 0, language + " " + before);
    const lowered = Buffer.from(projected.output);
    assert.equal(pilot.run(lowered).halt, 13);
    const record = JSON.parse(Buffer.from(locator.run(lowered).output));
    assert.equal(record.code, code);
    const head = input.slice(0, at);
    diagnostic(language, input, lowered.toString(), code, record.line, record.column,
      head.split("\n").length, at - head.lastIndexOf("\n"), before + " -> " + after);
  }
}
const cases = [
  ["unique", "    if (unknown > 0) {", "    if unknown > 0:", 6, 9],
  ["repeated", "    if (unknown + unknown > 0) {", "    if unknown > 0:", 6, 5],
  ["repeated-first", "    if (unknown + unknown > 0) {",
    "    if unknown + unknown > 0:", 6, 9],
  ["repeated-second", "    if (unknown + unknown > 0) {",
    "    if unknown + unknown > 0:", 6, 19],
  ["generated", "    if (value > 0) {", "    if phantom > 0:", 6, 5],
  ["syntax", "    if (unknown > 0) {", "    if unknown > 0:", 5, 5],
  ["matching-prefix", "    return unknown;", "    return unknown", 6, 12],
];
for (const language of ["Go", "Rust", "C"]) {
  const header = "function placeholder\n";
  for (const [before, after] of [
    ["mosaic_add(true, false)", "(true + false)"],
    ["mosaic_add(false, false)", "(false + false)"],
    ["mosaic_add(untrue, x)", "(untrue + x)"],
    ["mosaic_add(x, x)", "(true + x)"],
  ]) {
    const lowered = "    return " + after;
    diagnostic(language, header + "    return " + before, header + lowered,
      5, 2, lowered.length + 1, 2, 5, "ambiguous or absent " + after);
    diagnostic(language, header + "    return " + before, header + lowered,
      5, 2, lowered.indexOf("+") + 1, 2, 5, "ambiguous or absent at operator " + after);
  }
  for (const [before, after, token] of [
    ["mosaic_add(myquotient, x)", "(myquotient + x)", "myquotient"],
    ["mosaic_div(x, x)", "quotient(x, x)", "quotient"],
    ["mosaic_add(remainder, remainder)", "(remainder + x)", "remainder"],
  ]) {
    const lowered = "    return " + after;
    diagnostic(language, header + "    return " + before, header + lowered,
      5, 2, lowered.indexOf(token) + token.length + 1, 2, 5, "no bare match " + token);
  }
  for (const [name, original, lowered, code, column] of cases) {
    const header = language === "Go" ? "func main() uint64 {" :
      language === "Rust" ? "fn main() -> u64 {" : "uint64_t main() {";
    const token = name === "generated" ? "phantom" : "unknown";
    const at = (name === "repeated-second" ? lowered.lastIndexOf(token) :
      lowered.indexOf(token)) + 1;
    assert.ok(at > 0);
    diagnostic(language, header + "\n" + original + "\n}\n", "function main() -> u64:\n" +
      lowered + "\n", code, 2, at, 2, column, name);
  }
}
for (const language of ["Go", "Rust", "C"]) {
  for (const [name, original, lowered, token, column, last = false] of [
    ["unique-number", "    return mosaic_add(x, 18446744073709551616)",
      "    return (x + 18446744073709551616)", "18446744073709551616", 26],
    ["repeated-number-first", "    return mosaic_add(99, 99)",
      "    return (99 + 99)", "99", 23],
    ["repeated-number-second", "    return mosaic_add(99, 99)",
      "    return (99 + 99)", "99", 27, true],
    ["count-mismatch-number", "    return mosaic_add(99, 1)",
      "    return (99 + 99)", "99", 5],
    ["generated-number", "    return mosaic_add(x, 1)",
      "    return (x + 999)", "999", 5],
    ["negative-number", "    return mosaic_add(x, -999)",
      "    return (x + -999)", "999", 26],
    ["repeated-negative-first", "    return mosaic_add(-99, -99)",
      "    return (-99 + -99)", "99", 23],
    ["repeated-negative-second", "    return mosaic_add(-99, -99)",
      "    return (-99 + -99)", "99", 28, true],
    ["count-mismatch-negative", "    return mosaic_add(-99, -1)",
      "    return (-99 + -99)", "99", 5, true],
    ["generated-negative", "    return mosaic_add(x, 999)",
      "    return (x + -999)", "999", 5],
    ["source-negative", "    return mosaic_add(x, -999)",
      "    return (x + 999)", "999", 5],
  ]) {
    const end = (last ? lowered.lastIndexOf(token) : lowered.indexOf(token)) + token.length;
    const header = "function placeholder\n";
    diagnostic(language, header + original, header + lowered, 5, 2, end, 2, column, name);
    if (name.startsWith("negative") || name.startsWith("repeated-negative"))
      diagnostic(language, header + original, header + lowered, 5, 2, end - token.length,
        2, column, name + "-at-sign");
  }
}
for (const language of ["Go", "Rust", "C", "Python", "Haskell"]) {
  const ast = P.parse(P.SAMPLES[8].src, "Calima");
  const original = P.project(ast, language).replace("10", "-2147483649");
  const generated = P.project(ast, "Calima").replace("10", "-2147483649");
  const where = text => {
    const lines = text.split("\n");
    const i = lines.findIndex(line => line.includes("-2147483649"));
    assert.ok(i >= 0);
    return [i + 1, lines[i].indexOf("-2147483649") + 1];
  };
  diagnostic(language, original, generated, 5, ...where(generated), ...where(original), "branch");
  const map = invoke(language + "\n" + original + "\0" + generated + "\0").trimEnd().split("\n");
  assert.equal(map.length, generated.split("\n").length);
  assert.equal(+map[where(generated)[0] - 1].split("\t")[0], where(original)[0]);
  checks += 2;
}
// Type names and declaration keywords recur at different positions in the
// two languages. The refused name must point to the binding, even when the
// original and generated rows contain different numbers of matching tokens.
for (const [language,ext] of Object.entries({Go:"go",C:"c",Rust:"rs",Python:"py",Haskell:"hs"})) {
  const front=calimaStage(language==="Go"?"go_expr_frontend":language.toLowerCase()+"_profile_frontend");
  for (const width of ["i32","u64"]) {
    const model=P.parse("function example(p: "+width+") -> "+width+":\n    effects none\n"+
      "    var slot: "+width+" = p + p\n    return slot","Calima");
    const base=P.project(model,language);
    const head=base.slice(0,base.indexOf("slot"));
    const row=head.split("\n").length, col=head.length-head.lastIndexOf("\n");
    for (const name of [width,"var","let","mut","p"]) {
      const input=base.replaceAll("slot",name);
      const first=front.run(Buffer.from(input));
      assert.equal(first.halt,0,language+" "+name);
      const cal=Buffer.from(first.output);
      assert.equal(pilot.run(cal).halt,13);
      const record=JSON.parse(Buffer.from(locator.run(cal).output));
      assert.deepEqual([record.code,record.line,record.column],[6,3,9]);
      diagnostic(language,input,cal.toString(),6,3,9,row,col,"local "+name);
      if (!webOnly && name === "i32") explainName(language, ext, input, row, col);
    }
  }
}
if (webOnly) {
  console.log(`RESULT PASS ${checks} WebAssembly mapping checks on ${process.platform} (host and CLI skipped)`);
  process.exit(0);
}
for (const [language, extension] of [["Go", "go"], ["Rust", "rs"], ["C", "c"]]) {
  const source = P.project(P.parse(P.SAMPLES[0].src, "Calima"), language)
    .replace("(n >= 0)", "(missing >= 0)");
  assert.equal(source.split("\n")[2].indexOf("missing") + 1, 21);
  const input = path.join(work, `cli-${language.toLowerCase()}.${extension}`);
  fs.writeFileSync(input, source);
  const command = process.platform === "win32" ? "powershell.exe" : "bash";
  const script = path.join(root, "native", process.platform === "win32" ?
    "mosaic.ps1" : "mosaic.sh");
  const args = process.platform === "win32" ?
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "explain", input] :
    [script, "explain", input];
  const run = spawnSync(command, args, {cwd: root, windowsHide: true, encoding: "utf8", maxBuffer: 1 << 20});
  assert.equal(run.status, 1, `${language}: ${run.stderr}`);
  assert.deepEqual(JSON.parse(run.stderr.trim()), {
    schema: "mosaic.profile-native-diagnostic.v1", language, code: 6,
    line: 3, column: 21, stage: "Calima"
  }, language);
  checks += 2;
  const large = "18446744073709551616";
  const base = P.project(P.parse(
    "function sample(x: u64) -> u64:\n    effects none\n    return x", "Calima"), language);
  const outOfRange = base.replace(/return x(;?)/,
    `return mosaic_add(x, ${large})$1`);
  assert.throws(() => P.parse(outOfRange, language), /Literal outside u64/);
  fs.writeFileSync(input, outOfRange);
  const largeRun = spawnSync(command, args, {cwd: root, windowsHide: true, encoding: "utf8", maxBuffer: 1 << 20});
  assert.equal(largeRun.status, 1, `${language}: ${largeRun.stderr}`);
  assert.deepEqual(JSON.parse(largeRun.stderr.trim()), {
    schema: "mosaic.profile-native-diagnostic.v1", language, code: 5,
    line: 4, column: outOfRange.split("\n")[3].indexOf(large) + 1,
    stage: "Calima"
  }, language);
  checks += 3;
  const negative = "-18446744073709551616";
  const negativeOutOfRange = base.replace(/return x(;?)/,
    (_, semi) => `return mosaic_add(x, ${negative})${semi}`);
  assert.throws(() => P.parse(negativeOutOfRange, language), /Literal outside u64/);
  fs.writeFileSync(input, negativeOutOfRange);
  const negativeRun = spawnSync(command, args,
    {cwd: root, windowsHide: true, encoding: "utf8", maxBuffer: 1 << 20});
  assert.equal(negativeRun.status, 1, `${language}: ${negativeRun.stderr}`);
  assert.deepEqual(JSON.parse(negativeRun.stderr.trim()), {
    schema: "mosaic.profile-native-diagnostic.v1", language, code: 5,
    line: 4, column: negativeOutOfRange.split("\n")[3].indexOf(negative) + 1,
    stage: "Calima"
  }, language);
  checks += 3;
  const repeatedName = base.replace(/return x(;?)/,
    "return mosaic_add(missing, missing)$1");
  assert.throws(() => P.parse(repeatedName, language), /Unknown variable missing/);
  fs.writeFileSync(input, repeatedName);
  const repeatedRun = spawnSync(command, args,
    {cwd: root, windowsHide: true, encoding: "utf8", maxBuffer: 1 << 20});
  assert.equal(repeatedRun.status, 1, `${language}: ${repeatedRun.stderr}`);
  assert.deepEqual(JSON.parse(repeatedRun.stderr.trim()), {
    schema: "mosaic.profile-native-diagnostic.v1", language, code: 6,
    line: 4, column: repeatedName.split("\n")[3].indexOf("missing") + 1,
    stage: "Calima"
  }, language);
  checks += 3;
}
console.log(`RESULT PASS ${checks} original-source diagnostic mapping checks on ${process.platform}`);
