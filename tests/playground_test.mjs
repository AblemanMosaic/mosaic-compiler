// playground_test: checks playground/index.html, the generated one-file playground.
//
//   node tests/playground_test.mjs [--no-browser] [WORK_DIR]
//
// 1. The page is up to date: tools/make_playground.mjs gives the same bytes from today's inputs.
// 2. The page's logic script (cut from the page itself, so it is the code a visitor runs) is
//    evaluated in Node. For every bundled example in both languages:
//      - the JS target and the compiler-as-WebAssembly both accept it, and the compiler's
//        (target wasm) output equals the JS target's module byte for byte;
//      - every case of the example tables gives the expected output or halt (and fuel);
//      - Calima: the reference evaluator agrees with the compiled run;
//      - the platform example is reported as not runnable; the broken ones are refused at the
//        category, line and column of examples/EXPECTED.json.
// 3. Six broken sources: the page's explanation equals `node tools/explain.mjs --json` run with
//    build/mosaic-compiler.exe (category, offset, line, column, form, message, hints). With that
//    compiler the Windows programs the page would offer for download are also compared with the
//    ones the native compiler writes. Without build/mosaic-compiler.exe (or off Windows) both
//    comparisons are skipped, and the output says so.
// 4. The Inspect view's source maps. For every example that compiles (Calima: its generated
//    Tessera): the page's map of the wasm module equals the JS target's compile().sourceMap as
//    tools/sourcemap.mjs describes it, the page's map of the Windows program equals that tool's
//    mapOf(text, "win64", "node"), and neither has a fault. On three examples the page's answer to
//    "which entry covers byte N" is compared with a plain search, for every byte of both outputs.
//    r010, the expressions: the page's expressions of both outputs are those of the finer map
//    (compile().sourceMapFine, and mapOf(text, "win64", "node", ROOT, true)), entry for entry; each
//    lies inside its parent (an expression, or its statement) in the source and in the output; own
//    code adds up; the trees of the functions hold every statement and expression once; on the
//    three examples "which expression covers byte N" is compared with a plain search.
// 5. The page is opened in a headless browser already on the machine (Edge or Chrome; nothing is
//    downloaded; PLAYGROUND_BROWSER names another), from file://, and the DOM after load must show
//    a successful run of the default example, and, opened at an #.../inspect link, the Inspect
//    view with the first statement picked. Without a browser this is skipped, and said.
//    r010: a copy of the page with a probe script added (written to WORK_DIR; the page itself is
//    not changed) hovers and clicks expressions in the Inspect view, in the source, in the tree
//    and in the dump, and reports the DOM: the marked source spans, tree rows and byte cells must
//    be the ones the map gives.
// WORK_DIR defaults to ../_work/playground/test-tmp when ../_work/playground exists, else a
// folder under the system temp directory. Files are overwritten, never deleted.
// Prints RESULT PASS n checks and exits 0, or the failures and RESULT FAIL and exits 1.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { mapOf, describe, faults } from "../tools/sourcemap.mjs";
import { build, logicOf, OUTPUT } from "../tools/make_playground.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const argv = process.argv.slice(2);
const noBrowser = argv.includes("--no-browser");
const workArg = argv.find((a) => !a.startsWith("--"));
const scratch = path.join(path.dirname(ROOT), "_work", "playground");
const work = workArg ? path.resolve(workArg) : fs.existsSync(scratch) ? path.join(scratch, "test-tmp") : path.join(os.tmpdir(), "mosaic-playground-test");
fs.mkdirSync(work, { recursive: true });

let checks = 0;
const failures = [];
const skipped = [];
function check(ok, label, detail = "") {
  checks++;
  if (!ok) failures.push(label + (detail ? ": " + detail : ""));
  return ok;
}
const hex = (bytes) => Buffer.from(bytes).toString("hex");

// ---- 1. the page is up to date -------------------------------------------------------------------
const pageFile = path.join(ROOT, OUTPUT);
const fresh = build(ROOT).html;
const html = fs.existsSync(pageFile) ? fs.readFileSync(pageFile, "latin1") : null;
if (html === null) {
  console.log("FAIL page: " + OUTPUT + " does not exist: run node tools/make_playground.mjs");
  console.log("RESULT FAIL 1 of 1 checks");
  process.exit(1);
}
check(html === fresh, "page", OUTPUT + " is stale: run node tools/make_playground.mjs");
check(/^[\t\n\x20-\x7e]*$/.test(html), "page", "not ASCII");
const styleText = (/<style>([\s\S]*?)<\/style>/.exec(html) || ["", ""])[1];
check(!/<(?:script|link|img|iframe)[^>]*\b(?:src|href)\s*=/i.test(html) && !/@import|url\(/i.test(styleText) && styleText.length > 1000, "page", "it refers to something outside itself");

// ---- 2. the logic, as the page holds it ----------------------------------------------------------
const P = new Function(logicOf(html) + "\nreturn MosaicPlayground;")();
const compiler = P.realCompiler();
check(compiler.size > 100000, "compiler", "the compiler compiled itself to only " + compiler.size + " bytes of wasm");

const nativeCompiler = path.join(ROOT, "build", "mosaic-compiler.exe");
const haveNative = process.platform === "win32" && fs.existsSync(nativeCompiler);
function nativeCompile(text) {
  const done = spawnSync(nativeCompiler, [], { input: Buffer.from(text, "latin1"), maxBuffer: 1 << 28, windowsHide: true });
  if (done.status === null) throw new Error("the native compiler did not run: " + (done.error ? done.error.message : done.signal));
  return { exit: done.status >>> 0, bytes: done.stdout };
}

function accepted(name, a) {
  let ok = check(a.js.ok, name, "the JS target refuses it: " + (a.js.message || ""));
  ok = check(a.native.ok, name, "the compiler in the page refuses it as a Windows program: " + JSON.stringify(a.native)) && ok;
  ok = check(a.wasm.ok, name, "the compiler in the page refuses it with (target wasm): " + JSON.stringify(a.wasm)) && ok;
  if (!ok) return false;
  check(a.disagree === null, name, "targets disagree: " + a.disagree);
  check(a.identical && hex(a.wasm.bytes) === hex(a.js.compiled.bytes), name, "(target wasm) output differs from the JS target's bytes");
  return true;
}

let tesseraCases = 0, calimaCases = 0, nativeEqual = 0;
const calimaKinds = {};
check(P.examples.tessera.filter((e) => !e.broken).length >= 10, "examples", "fewer than 10 Tessera examples are bundled");
check(P.examples.calima.length >= 10, "examples", "fewer than 10 Calima examples are bundled");
for (const e of P.examples.tessera) {
  const a = P.analyzeTessera(e.source);
  if (e.broken) {
    check(!a.js.ok && !a.native.ok && !a.wasm.ok && a.disagree === null, e.name, "a broken example is not refused by all: " + a.disagree);
    const r = a.refusal;
    check(r && r.target === "native" && r.category === e.broken.category && r.line === e.broken.line && r.column === e.broken.column, e.name,
      "refusal " + (r ? r.category + " at " + r.line + ":" + r.column : "missing") + ", expected " + e.broken.category + " at " + e.broken.line + ":" + e.broken.column);
    continue;
  }
  if (!accepted(e.name, a)) continue;
  if (haveNative) {
    const n = nativeCompile(e.source);
    if (check(n.exit === 0 && hex(n.bytes) === hex(a.native.bytes), e.name, "the Windows program made in the page differs from the native compiler's (exit " + n.exit + ", " + n.bytes.length + " and " + a.native.bytes.length + " bytes)")) nativeEqual++;
  }
  check(a.platform === e.platform, e.name, "platform is " + a.platform);
  for (const c of e.cases) {
    const label = e.name + " (" + c.what + ")";
    const r = P.run(a, P.parseHex(c.input));
    if (e.platform) { check(!r.ran && r.reason === "platform" && /declared host bindings/.test(r.message), label, "a module needing host bindings was not reported as such"); continue; }
    tesseraCases++;
    if (!check(r.ran, label, "did not run: " + r.message)) continue;
    check(c.halt ? r.halt === c.halt && r.output.length === 0 : r.halt === 0 && hex(r.output) === c.output, label,
      "got " + (r.halt ? "halt " + r.halt : "output " + hex(r.output)) + ", expected " + (c.halt ? "halt " + c.halt : "output " + c.output));
    if (c.fuel !== undefined) check(r.used === c.fuel, label, "fuel " + r.used + ", expected " + c.fuel);
    check(r.meaning === P.haltMeaning(r.halt, "tessera") && r.meaning.length > 1, label, "no meaning for halt " + r.halt);
  }
}
for (const e of P.examples.calima) {
  const analyses = new Map();
  for (const c of e.cases) {
    const key = String(c.fuel);
    if (!analyses.has(key)) {
      const a = P.analyzeCalima(e.source, c.fuel === undefined ? {} : { fuel: c.fuel });
      const ok = check(a.error === null, e.name, "Calima refuses it: " + JSON.stringify(a.error)) && accepted(e.name + (c.fuel === undefined ? "" : " fuel " + c.fuel), a.inner);
      analyses.set(key, ok ? a : null);
    }
    const a = analyses.get(key);
    if (!a) continue;
    calimaCases++;
    const label = e.name + " (" + c.args.join(", ") + ")" + (c.fuel === undefined ? "" : " fuel " + c.fuel);
    const r = P.runCalima(a, P.parseArguments(c.args.join(" ")));
    if (!check(r.ran, label, "did not run: " + r.message)) continue;
    check(P.calimaCaseMatches(c, r), label,
      "got " + (r.halt ? "halt " + r.halt : r.bytes ? "bytes [" + Array.from(r.output).join(" ") + "]" : "value " + r.value) + ", expected " + P.calimaCaseText(c));
    if (r.evaluator) check(r.evaluator.agrees, label, "the reference evaluator differs: " + JSON.stringify(r.evaluator));
    const kind = (a.entry.effects.input !== undefined ? "bytes in" : "words in") + ", " + (a.entry.effects.output !== undefined ? "bytes out" : a.entry.type === "f64" ? "f64 out" : "integer out");
    calimaKinds[kind] = (calimaKinds[kind] || 0) + 1;
  }
}
// The Calima forms of r009, by name: an f64 argument and result; input bytes to one result word;
// argument words to output bytes; bytes in and bytes out. Each also against the reference evaluator.
{
  const sourceOf = (name) => (P.examples.calima.find((e) => e.name === name) || {}).source;
  const runOf = (name, args) => { const a = P.analyzeCalima(sourceOf(name) || ""); return a.error ? { ran: false, message: JSON.stringify(a.error) } : P.runCalima(a, P.parseArguments(args)); };
  const same = (r) => r.ran && r.evaluator && r.evaluator.agrees === true;
  for (const kind of ["bytes in, bytes out", "bytes in, integer out", "words in, bytes out", "words in, f64 out"]) check(calimaKinds[kind] > 0, "calima kinds", "no example case is: " + kind);
  let r = runOf("newton_sqrt.calima", "0.25");
  check(same(r) && r.halt === 0 && r.type === "f64" && r.number === 0.5 && r.value === "0.5" && hex(r.input) === "000000000000d03f" && hex(r.output) === "000000000000e03f", "calima f64", JSON.stringify(r, (_, v) => typeof v === "bigint" ? String(v) : v));
  r = runOf("newton_sqrt.calima", "144");
  check(same(r) && r.value === "12.0" && r.number === 12, "calima f64", "an f64 result that is whole is shown with a point: " + r.value);
  r = runOf("polynomial.calima", "1e0");
  check(same(r) && Math.abs(r.number - Math.E) < 2e-10, "calima f64", "polynomial(1e0) = " + r.value);
  r = runOf("newton_sqrt.calima", "-1");
  check(same(r) && r.halt === 13, "calima f64", "a require on an f64: halt " + r.halt);
  r = runOf("checksum.calima", "87 105 107 105 112 101 100 105 97");
  check(same(r) && r.halt === 0 && r.reads === true && r.bytes === false && r.value === "300286872" && hex(r.input) === "57696b697065646961", "calima bytes in", r.value + " " + (r.input && hex(r.input)));
  r = runOf("sort_bytes.calima", "5 3 9 1 3");
  check(same(r) && r.halt === 0 && r.bytes === true && r.value === "5" && hex(r.output) === "0103030509" && r.evaluator.output === "0103030509", "calima bytes in and out", JSON.stringify(r.evaluator));
  r = runOf("reverse_bytes.calima", "");
  check(same(r) && r.halt === 0 && r.value === "0" && r.output.length === 0, "calima bytes in and out", "no input gives no output");
  r = runOf("halt14_output_length.calima", "3");
  check(same(r) && r.halt === 0 && r.reads === false && r.bytes === true && hex(r.output) === "070707" && hex(r.input) === "0300000000000000", "calima bytes out", r.ran ? hex(r.output) : r.message);
  r = runOf("halt14_output_length.calima", "5");
  check(same(r) && r.halt === 14 && /output bound/.test(r.meaning), "calima bytes out", "halt " + r.halt + " " + r.meaning);
  r = runOf("mean_bytes.calima", "");
  check(same(r) && r.halt === 5, "calima conversion", "the mean of no bytes: halt " + r.halt);
  // arguments that are not what the entry function takes are told as input errors, not run
  for (const [name, args, word] of [["sort_bytes.calima", "256", "byte"], ["sort_bytes.calima", "1.5", "byte"], ["sort_bytes.calima", Array(33).fill("1").join(" "), "at most"],
                                    ["gcd.calima", "1.5 2", "whole number"], ["newton_sqrt.calima", "1 2", "argument"]]) {
    r = runOf(name, args);
    check(r.ran === false && r.reason === "input" && r.message.includes(word), "calima input", name + " (" + args.slice(0, 20) + "): " + JSON.stringify(r.message || r.halt));
  }
  check(P.calimaCaseText({ output: [1, 2] }) === "bytes [1 2]" && P.calimaCaseText({ halt: 14 }) === "halt 14" && P.calimaCaseText({ value: "0.5" }) === "0.5", "calimaCaseText", "a case is worded wrongly");
  check(P.floatText(-0) === "-0.0" && P.floatText(1e21) === "1e+21" && P.floatText(NaN) === "NaN" && P.floatText(2.5) === "2.5", "floatText", "an f64 is shown wrongly");
}

// Calima errors carry their place; a refusal of only the wasm route is told apart; input checks.
{
  const a = P.analyzeCalima("function f(a: u64) -> u64:\n    effects none\n    return b\n");
  check(a.error && a.error.line === 3 && a.error.column === 12 && a.inner === null, "calima error", JSON.stringify(a.error));
  const bytes = P.examples.tessera.find((e) => e.name.startsWith("02_"));
  if (bytes && /\(profile sh2\) /.test(bytes.source)) {
    const b = P.analyzeTessera(bytes.source.replace("(profile sh2) ", ""));
    const line = bytes.source.slice(0, bytes.source.indexOf("(module")).split("\n").length;
    check(b.native.ok && !b.wasm.ok && !b.js.ok && b.disagree === null, "no profile", "native " + b.native.ok + ", wasm " + b.wasm.ok + ", js " + b.js.ok + ", " + b.disagree);
    check(b.refusal && b.refusal.target === "wasm" && b.refusal.category === 21 && b.refusal.line === line, "no profile", "refusal " + JSON.stringify(b.refusal));
    const r = P.run(P.analyzeTessera(bytes.source), new Uint8Array(100000));
    check(!r.ran && r.reason === "input", "long input", JSON.stringify(r.reason));
  }
  check(hex(P.parseHex("0x61, 62\n63")) === "616263", "parseHex", "separators");
  let threw = 0;
  for (const bad of ["6", "zz", "61 6"]) { try { P.parseHex(bad); } catch (error) { threw++; } }
  check(threw === 3, "parseHex", "bad hex was read");
  try { P.parseArguments("1 two"); check(false, "parseArguments", "a word was read as a number"); } catch (error) { check(true, "parseArguments"); }
  const w = P.words(Uint8Array.from([255, 255, 255, 255, 255, 255, 255, 255]));
  check(w && w[0].u64 === "18446744073709551615" && w[0].i64 === "-1" && P.words(new Uint8Array(7)) === null, "words", JSON.stringify(w));
  check(/overflow/.test(P.haltMeaning(5)) && /zero/.test(P.haltMeaning(6)) && /fuel/.test(P.haltMeaning(8)) && /loop/.test(P.haltMeaning(9)) &&
        /code 20/.test(P.haltMeaning(20)) && /argument/.test(P.haltMeaning(12, "calima")) && /require/.test(P.haltMeaning(13, "calima")), "haltMeaning", "a halt code has the wrong words");
}

// ---- 3. six broken sources against tools/explain.mjs and the native compiler ----------------------
const HEAD = "(module t (profile sh2) (entry main)\n (fuel 1000) (effects bounded_stream) (input 8) (output 8)\n";
const main = (body, locals = "(x u64)") => " (fn main (params) (locals " + locals + ") (returns u64)\n  (block\n" + body + "\n   (return (u64 0)))))\n";
const BROKEN = [
  ...P.examples.tessera.filter((e) => e.broken).map((e) => [path.basename(e.name, ".hlir"), e.source]),
  ["p_unknown_variable", HEAD + main("   (assign x (add y (u64 1)))")],
  ["p_mixed_types", HEAD + main("   (assign x (add (u64 1) (f64 1.5)))")],
  ["p_extra_close", HEAD + main("   (assign x (u64 1))") + ")\n"],
  ["p_unknown_operator", HEAD + main("   (assign x (plus x (u64 1)))")],
  ["p_number_too_large", HEAD + main("   (assign x (cast u64 (u8 256)))")],
  ["p_no_final_return", HEAD + " (fn main (params) (locals (x u64)) (returns u64)\n  (block\n   (assign x (u64 1)))))\n"],
].slice(0, 6);
check(BROKEN.length === 6, "broken", "there are " + BROKEN.length + " broken sources, not 6");
const FIELDS = ["ok", "exit", "category", "offset", "line", "column", "form", "message", "hints", "kind", "title", "word", "source_line"];
let explained = 0;
for (const [name, text] of BROKEN) {
  const a = P.analyzeTessera(text);
  if (!check(!a.native.ok && a.refusal !== null && a.refusal.kind === "refusal" && !a.js.ok && a.disagree === null, name, "not refused by both: " + JSON.stringify(a.native) + " " + a.disagree)) continue;
  if (!haveNative) continue;
  const file = path.join(work, name + ".hlir");
  fs.writeFileSync(file, text, "latin1");
  const done = spawnSync(process.execPath, [path.join(ROOT, "tools", "explain.mjs"), "--compiler", nativeCompiler, "--json", file], { encoding: "utf8", windowsHide: true });
  let tool = null;
  try { tool = JSON.parse(done.stdout); } catch (error) { tool = null; }
  if (!check(done.status === 1 && tool !== null, name, "tools/explain.mjs exit " + done.status + ": " + String(done.stderr).slice(0, 200))) continue;
  const pick = (r) => JSON.stringify(FIELDS.map((f) => r[f]));
  if (check(pick(tool) === pick(a.refusal), name, "the page explains it differently:\n    tool " + pick(tool) + "\n    page " + pick(a.refusal))) explained++;
}
if (!haveNative) skipped.push("build/mosaic-compiler.exe " + (process.platform === "win32" ? "does not exist" : "cannot run here") + ": the comparison with tools/explain.mjs --json and with the native compiler's Windows programs was SKIPPED");

// ---- 4. the Inspect view's source maps ---------------------------------------------------------
const mapped = [
  ...P.examples.tessera.filter((e) => !e.broken).map((e) => [e.name, e.source]),
  ...P.examples.calima.map((e) => { const a = P.analyzeCalima(e.source); return [e.name, a.error ? null : a.tessera]; }),
];
const jsTarget = createRequire(import.meta.url)(path.join(ROOT, "wasm", "sh2-wasm-f64-strict.js"));
const plain = (entries) => JSON.stringify(entries.map((e) => [e.kind, e.line, e.column, e.source, e.source_end, e.head, e.from, e.to]));
// The plain search the page's index must agree with: the statements that cover the byte, else
// the functions; of those the shortest range, and of equal ranges the one later in the source.
function coveringEntry(entries, n) {
  let best = -1;
  for (const wanted of ["statement", "fn"]) {
    entries.forEach((e, k) => {
      if (e.kind !== wanted || !(e.from <= n && n < e.to)) return;
      const b = best < 0 ? null : entries[best];
      if (!b || e.to - e.from < b.to - b.from || (e.to - e.from === b.to - b.from && e.source > b.source)) best = k;
    });
    if (best >= 0) return best;
  }
  return -1;
}
const SEARCHED = ["06_loops.hlir", "08_functions.hlir", "gcd.calima"];
let mapsEqual = 0, bytesSearched = 0, searchedExamples = 0, fineEqual = 0, expressionsSeen = 0;
// the expression that covers byte n furthest in, by a plain search: the shortest range, of equal
// ranges the one later in the source
function coveringExpression(list, n) {
  let best = -1;
  list.forEach((e, x) => {
    if (!(e.from <= n && n < e.to)) return;
    const b = best < 0 ? null : list[best];
    if (!b || e.to - e.from < b.to - b.from || (e.to - e.from === b.to - b.from && e.source > b.source)) best = x;
  });
  return best;
}
for (const [name, text] of mapped) {
  if (!check(text !== null, name, "no Tessera text to map")) continue;
  const a = P.analyzeTessera(text);
  const searched = SEARCHED.includes(name);
  if (searched) searchedExamples++;
  for (const target of ["wasm", "win64"]) {
    const label = name + " map (" + target + ")";
    const ins = P.inspect(a, target);
    if (!check(ins.ok, label, "the page gives no map: " + ins.message)) continue;
    let wanted;
    if (target === "wasm") {
      const compiled = jsTarget.compile(text);
      wanted = { output: compiled.bytes, entries: describe(text, compiled.sourceMap) };
    } else wanted = await mapOf(text, "win64", "node", ROOT);
    if (!check(wanted.refused === undefined, label, "tools/sourcemap.mjs says the source is refused: " + wanted.refused)) continue;
    check(hex(ins.output) === hex(wanted.output), label, "the page maps another output (" + ins.output.length + " bytes, the tool " + wanted.output.length + ")");
    if (check(plain(ins.entries) === plain(wanted.entries) && ins.entries.length > 0, label, "the page's map differs from the tool's (" + ins.entries.length + " and " + wanted.entries.length + " entries)")) mapsEqual++;
    check(ins.faults.length === 0 && faults(text, ins.entries, ins.output.length).length === 0, label, "the map has faults: " + ins.faults.slice(0, 3).join("; "));
    const functions = ins.entries.filter((e) => e.kind === "fn");
    check(ins.summary.functions === functions.length && ins.summary.statements === ins.entries.length - functions.length &&
          ins.summary.table.length === functions.length && ins.summary.table.reduce((sum, row) => sum + row.statements, 0) === ins.summary.statements &&
          ins.summary.table.every((row) => row.size === row.inStatements + row.own.reduce((sum, [from, to]) => sum + to - from, 0)), label, "the summary does not add up");
    // The source cut at the map's forms is still the source, and every form opens and closes once.
    const pieces = P.markup(text, ins.entries);
    check(pieces.filter((p) => typeof p === "string").join("") === text && pieces.filter((p) => p.open !== undefined).length === ins.entries.length &&
          pieces.filter((p) => p.close !== undefined).length === ins.entries.length, label, "the marked-up source is not the source");
    // r010: the expressions
    {
      const fine = ins.fine;
      const wantedFine = target === "wasm" ? describe(text, jsTarget.compile(text).sourceMapFine) : (await mapOf(text, "win64", "node", ROOT, true)).entries;
      const wantedX = wantedFine.filter((e) => e.kind === "expression");
      check(fine.problem === null && fine.faults.length === 0, label, "the map of expressions: " + (fine.problem || fine.faults.slice(0, 3).join("; ")));
      if (check(plain(fine.expressions) === plain(wantedX) && fine.expressions.length > 0, label, "the page has " + fine.expressions.length + " expressions, the finer map " + wantedX.length + " (or they differ)")) fineEqual++;
      expressionsSeen += fine.expressions.length;
      let bad = 0;
      fine.expressions.forEach((e, x) => {
        const up = e.parent >= 0 ? fine.expressions[e.parent] : ins.entries[e.statement];
        if (!up || up.kind === "fn" || !(up.source < e.source && e.source_end <= up.source_end && up.from <= e.from && e.to <= up.to)) bad++;
        if (e.depth !== (e.parent >= 0 ? fine.expressions[e.parent].depth + 1 : 1)) bad++;
        if (e.parent >= 0 && e.statement !== fine.expressions[e.parent].statement) bad++;
        if (e.own !== e.to - e.from - e.children.reduce((sum, c) => sum + fine.expressions[c].to - fine.expressions[c].from, 0) || e.own < 0) bad++;
        for (let i = 1; i < e.children.length; i++) if (fine.expressions[e.children[i]].from < fine.expressions[e.children[i - 1]].to) bad++;
        if (!e.children.every((c) => fine.expressions[c].parent === x)) bad++;
      });
      check(bad === 0, label, bad + " faults in the nesting of the expressions");
      // the trees of the functions hold every statement and expression once, depth by depth
      const seen = { k: new Set(), x: new Set() };
      let rows = 0, depthOk = true;
      ins.entries.forEach((e, k) => {
        if (e.kind !== "fn") return;
        const tree = P.treeRows(ins, k);
        rows += tree.length;
        tree.forEach((r, i) => {
          if (r.x !== undefined) seen.x.add(r.x); else seen.k.add(r.k);
          if (i > 0 && r.depth > tree[i - 1].depth + 1) depthOk = false;
        });
        if (tree[0].k !== k || tree[0].depth !== 0) depthOk = false;
      });
      check(rows === ins.entries.length + fine.expressions.length && seen.k.size === ins.entries.length && seen.x.size === fine.expressions.length && depthOk, label,
        "the trees have " + rows + " rows for " + ins.entries.length + " entries and " + fine.expressions.length + " expressions");
      const cut = P.treeRows(ins, ins.entries.findIndex((e) => e.kind === "fn"), 3);
      check(cut.length === Math.min(3, cut.length + cut.more) && (cut.length < 3 || cut.more >= 0), label, "a tree cut at 3 rows has " + cut.length);
      if (searched) {
        let wrongX = 0;
        for (let n = -1; n <= ins.output.length; n++) if (P.expressionAt(ins, n) !== coveringExpression(fine.expressions, n)) wrongX++;
        check(wrongX === 0, label, wrongX + " bytes have another expression than a plain search finds");
      }
    }
    if (!searched) continue;
    let wrong = 0, covered = 0;
    for (let n = 0; n < ins.output.length; n++) {
      const k = coveringEntry(ins.entries, n);
      if (P.entryAt(ins.index, n) !== k || P.regionAt(ins.index, ins.entries, n).entry !== k) wrong++;
      if (functions.some((e) => e.from <= n && n < e.to)) covered++;
      bytesSearched++;
    }
    check(wrong === 0, label, wrong + " of " + ins.output.length + " bytes have another entry than a plain search finds");
    check(covered === ins.summary.covered && covered > 0, label, "functions cover " + covered + " bytes, the summary says " + ins.summary.covered);
    check(P.entryAt(ins.index, -1) === -1 && P.entryAt(ins.index, ins.output.length) === -1 && P.regionAt(ins.index, ins.entries, 0).kind === "outside", label, "a byte outside the output, or the first byte, has an entry");
  }
}
check(searchedExamples === SEARCHED.length, "maps", "only " + searchedExamples + " of the " + SEARCHED.length + " examples searched byte by byte are bundled");
{
  // A refused source has no map, and the page says so instead of failing.
  const broken = P.examples.tessera.find((e) => e.broken);
  if (broken) {
    const a = P.analyzeTessera(broken.source);
    check(["wasm", "win64"].every((target) => { const ins = P.inspect(a, target); return !ins.ok && ins.reason === "refused" && /refused/.test(ins.message); }), broken.name + " map", "a refused source is not reported as refused");
  }
  // Ranges that do not nest (a map with faults) still get the answer of the plain search.
  const odd = [{ kind: "fn", source: 0, source_end: 50, from: 10, to: 40 }, { kind: "statement", source: 5, source_end: 20, from: 12, to: 30 },
               { kind: "statement", source: 8, source_end: 15, from: 12, to: 30 }, { kind: "statement", source: 22, source_end: 30, from: 25, to: 45 }];
  const index = P.coverIndex(odd, 48);
  let wrong = 0;
  for (let n = 0; n < 48; n++) if (P.entryAt(index, n) !== coveringEntry(odd, n)) wrong++;
  check(wrong === 0 && P.entryAt(index, 12) === 2 && P.entryAt(index, 44) === 3 && P.entryAt(index, 45) === -1, "coverIndex", wrong + " bytes of a map that does not nest differ from a plain search");
}

// The probe added to a copy of the page (r010): once the Inspect view is ready it hovers an
// expression nested two deep in the picked statement's tree, lets go, clicks another in the tree,
// clicks the first byte of that one in the dump and clicks a third in the source; after each step
// it reads the DOM. The report is JSON in <pre id="probe-out">.
const PROBE = String.raw`(() => {
  const out = document.createElement("pre");
  out.id = "probe-out";
  const report = {};
  const $ = (id) => document.getElementById(id);
  const ev = (node, type) => node.dispatchEvent(new MouseEvent(type, { bubbles: type !== "mouseleave", cancelable: true, view: window }));
  const cells = (cls) => Array.from(document.querySelectorAll("#hex-rows .b." + cls)).map((c) => c.dataset.at).join(",");
  const step = () => {
    const panel = $("inspect");
    if (document.body.dataset.state !== "ready" || panel.dataset.state !== "ready") return false;
    report.expressions = Number(panel.dataset.expressions);
    report.spans = document.querySelectorAll("#inspect-source .xf").length;
    report.selected = Number(panel.dataset.selected);
    const rows = Array.from(document.querySelectorAll("#inspect-tree-body tr"));
    report.treeRows = Number(panel.dataset.tree);
    report.tree = rows.map((r) => [r.dataset.x !== undefined ? "x" + r.dataset.x : "k" + r.dataset.k, Number(r.dataset.depth)]);
    const xs = rows.filter((r) => r.dataset.x !== undefined);
    const deep = xs.find((r) => Number(r.dataset.depth) >= 2);
    if (!deep || xs.length < 2) { report.error = "the picked statement has no nested expression"; return true; }
    report.hovered = Number(deep.dataset.x);
    const span = document.querySelector('#inspect-source .xf[data-x="' + report.hovered + '"]');
    ev(span, "mouseover");
    report.hoverSpan = span.classList.contains("xhov");
    report.hoverRow = deep.classList.contains("hov");
    report.hoverCells = cells("xh");
    report.hoverFirst = Number($("inspect-hex").dataset.first); report.hoverLast = Number($("inspect-hex").dataset.last);
    ev($("inspect-source"), "mouseleave");
    report.leaveCells = cells("xh");
    report.leaveSpans = document.querySelectorAll("#inspect-source .xhov").length;
    const other = xs.find((r) => r !== deep);
    report.clicked = Number(other.dataset.x);
    other.querySelector("button").click();
    report.clickExpression = Number(panel.dataset.expression);
    report.clickFrom = Number(panel.dataset.xfrom); report.clickTo = Number(panel.dataset.xto);
    report.clickSelected = Number(panel.dataset.selected);
    report.clickSpan = document.querySelector('#inspect-source .xf[data-x="' + report.clicked + '"]').classList.contains("xsel");
    report.clickRow = document.querySelector('#inspect-tree-body tr[data-x="' + report.clicked + '"]').classList.contains("sel");
    report.clickCells = cells("xs");
    report.clickFirst = Number($("inspect-hex").dataset.first); report.clickLast = Number($("inspect-hex").dataset.last);
    report.clickRange = ($("inspect-xrange") || {}).textContent;
    report.byte = report.clickFrom;
    const cell = document.querySelector('#hex-rows .b[data-at="' + report.byte + '"]');
    if (!cell) { report.error = "byte " + report.byte + " is not drawn"; return true; }
    cell.click();
    report.byteExpression = panel.dataset.expression === undefined ? -1 : Number(panel.dataset.expression);
    report.byteSelected = panel.dataset.selected === undefined ? -1 : Number(panel.dataset.selected);
    const spans = Array.from(document.querySelectorAll("#inspect-source .xf"));
    const third = spans[Math.floor(spans.length / 2)];
    report.sourceClicked = Number(third.dataset.x);
    third.click();
    report.sourceExpression = Number(panel.dataset.expression);
    report.sourceSelected = Number(panel.dataset.selected);
    report.sourceSpanSel = document.querySelectorAll("#inspect-source .xf.xsel").length;
    return true;
  };
  const tick = () => {
    let done;
    try { done = step(); } catch (error) { report.error = String(error && error.stack || error); done = true; }
    if (done) { out.textContent = JSON.stringify(report); document.body.append(out); } else setTimeout(tick, 50);
  };
  setTimeout(tick, 50);
})();`;

// ---- 5. a real browser ------------------------------------------------------------------------
function findBrowser() {
  const list = [];
  if (process.env.PLAYGROUND_BROWSER) list.push(process.env.PLAYGROUND_BROWSER);
  for (const base of [process.env["ProgramFiles(x86)"], process.env.ProgramFiles, process.env.LOCALAPPDATA]) {
    if (!base) continue;
    list.push(path.join(base, "Microsoft", "Edge", "Application", "msedge.exe"), path.join(base, "Google", "Chrome", "Application", "chrome.exe"));
  }
  list.push("/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/microsoft-edge",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge");
  return list.find((p) => fs.existsSync(p)) || null;
}
function dumpDom(browser, url, profile) {
  fs.mkdirSync(profile, { recursive: true });
  const done = spawnSync(browser, ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-sync",
    "--disable-background-networking", "--disable-component-update", "--user-data-dir=" + profile, "--virtual-time-budget=20000", "--dump-dom", url],
    { encoding: "utf8", maxBuffer: 1 << 26, timeout: 120000, windowsHide: true });
  return done.stdout || "";
}
const attribute = (dom, id, name) => {
  const tag = new RegExp("<[a-z]+[^>]*\\bid=\"" + id + "\"[^>]*>").exec(dom);
  const m = tag && new RegExp("\\b" + name + "=\"([^\"]*)\"").exec(tag[0]);
  return m ? m[1] : null;
};
let browserLine = "BROWSER not asked for (--no-browser): the page was NOT opened";
if (!noBrowser) {
  const browser = findBrowser();
  if (!browser) {
    browserLine = "BROWSER none found (Edge or Chrome at the usual paths, or PLAYGROUND_BROWSER): the page was NOT opened";
  } else {
    const url = pathToFileURL(pageFile).href;
    const profile = path.join(work, "browser-profile");
    const first = P.examples.tessera.find((e) => e.name.startsWith("02_")) || P.examples.tessera[0];
    const dom = dumpDom(browser, url, profile);
    const got = { state: /<body[^>]*data-state="([a-z]+)"/.exec(dom), halt: attribute(dom, "result", "data-halt"), output: attribute(dom, "result", "data-output"),
                  expected: attribute(dom, "result", "data-expected"), agree: attribute(dom, "targets", "data-agree") };
    if (dom.length < html.length / 2) {
      browserLine = "BROWSER " + path.basename(browser) + " gave no DOM (" + dom.length + " characters): the page was NOT verified in a browser";
      skipped.push("the headless browser could not be driven");
    } else {
      check(got.state && got.state[1] === "ready", "browser", "the page did not reach data-state=ready: " + (got.state ? got.state[1] : "none"));
      check(got.halt === "0" && got.output === first.cases[0].output, "browser", "default example: halt " + got.halt + ", output " + got.output + ", expected " + first.cases[0].output);
      check(got.expected === "match", "browser", "the page does not say the run matches the example table");
      check(got.agree === "identical", "browser", "the page does not say the two wasm modules are equal: " + got.agree);
      check(/Ran to the end: \d+ output byte/.test(dom) && /byte for byte\./.test(dom), "browser", "the result text is not in the DOM");
      const dom2 = dumpDom(browser, url + "#calima/gcd", profile);
      const gcd = P.examples.calima.find((e) => e.name === "gcd.calima");
      if (gcd) {
        check(attribute(dom2, "result", "data-value") === gcd.cases[0].value && attribute(dom2, "targets", "data-agree") === "identical", "browser",
          "Calima gcd: value " + attribute(dom2, "result", "data-value") + ", agree " + attribute(dom2, "targets", "data-agree"));
      }
      // the r009 forms in the page: bytes in and out, then an f64 result
      const sorted = P.examples.calima.find((e) => e.name === "sort_bytes.calima");
      if (sorted) {
        const dom4 = dumpDom(browser, url + "#calima/sort_bytes", profile);
        check(attribute(dom4, "result", "data-output") === hex(Uint8Array.from(sorted.cases[0].output)) && attribute(dom4, "result", "data-expected") === "match" &&
              attribute(dom4, "targets", "data-agree") === "identical" && dom4.includes("Input bytes, as decimal numbers 0..255") && /wrote \d+ bytes?: /.test(dom4), "browser",
          "Calima sort_bytes: output " + attribute(dom4, "result", "data-output") + ", expected " + attribute(dom4, "result", "data-expected"));
      }
      const root = P.examples.calima.find((e) => e.name === "newton_sqrt.calima");
      if (root) {
        const dom5 = dumpDom(browser, url + "#calima/newton_sqrt", profile);
        check(attribute(dom5, "result", "data-value") === root.cases[0].value && attribute(dom5, "result", "data-expected") === "match" && dom5.includes("(f64)"), "browser",
          "Calima newton_sqrt: value " + attribute(dom5, "result", "data-value") + ", expected " + attribute(dom5, "result", "data-expected"));
      }
      const broken = P.examples.tessera.find((e) => e.broken);
      if (broken) {
        const dom3 = dumpDom(browser, url + "#tessera/" + broken.name.replace(/\.hlir$/, ""), profile);
        check(/<body[^>]*data-compile="refused"/.test(dom3) && dom3.includes("Refused at line " + broken.broken.line + ", column " + broken.broken.column), "browser", "the broken example is not shown as refused at its line");
      }
      // The Inspect view by its link: the counts, and the first statement picked and marked.
      for (const [inspected, target] of [["06_loops.hlir", "wasm"], ["06_loops.hlir", "win64"]]) {
        const e = P.examples.tessera.find((x) => x.name === inspected);
        if (!e) continue;
        const ins = P.inspect(P.analyzeTessera(e.source), target);
        const pick = ins.entries.findIndex((x) => x.kind !== "fn");
        const picked = ins.entries[pick];
        const dom4 = dumpDom(browser, url + "#tessera/" + inspected.replace(/\.hlir$/, "") + "/inspect" + (target === "win64" ? "/win64" : ""), profile);
        const at = (name) => attribute(dom4, "inspect", name);
        const label = "browser inspect (" + target + ")";
        check(/<body[^>]*data-view="inspect"/.test(dom4) && at("data-state") === "ready" && at("data-target") === target, label, "the Inspect view is not open: state " + at("data-state") + ", target " + at("data-target"));
        check(at("data-functions") === String(ins.summary.functions) && at("data-statements") === String(ins.summary.statements) && at("data-output") === String(ins.output.length), label,
          "the view counts " + at("data-functions") + " functions, " + at("data-statements") + " statements, " + at("data-output") + " bytes; expected " + ins.summary.functions + ", " + ins.summary.statements + ", " + ins.output.length);
        check(at("data-selected") === String(pick) && at("data-from") === String(picked.from) && at("data-to") === String(picked.to), label,
          "picked entry " + at("data-selected") + " at " + at("data-from") + ".." + at("data-to") + ", expected " + pick + " at " + picked.from + ".." + picked.to);
        const range = "0x" + picked.from.toString(16).padStart(4, "0") + "..0x" + picked.to.toString(16).padStart(4, "0");
        check(dom4.includes(">" + range + "<") && dom4.includes(ins.summary.functions + " function" + (ins.summary.functions === 1 ? "" : "s") + ", " + ins.summary.statements + " statements"), label, "the range " + range + " or the counts are not in the text");
        check((dom4.match(/<span class="form (?:fn|st)[ "]/g) || []).length === ins.entries.length && (dom4.match(/<span class="form st sel"/g) || []).length === 1, label, "the source does not show " + ins.entries.length + " forms with one picked");
        // The dump is windowed: of the picked range, the bytes in the drawn rows are marked.
        const first = Number(attribute(dom4, "inspect-hex", "data-first")), last = Number(attribute(dom4, "inspect-hex", "data-last"));
        const marked = (dom4.match(/<span class="b [^"]*\bs[0-3]\b[^"]*" data-at="\d+"/g) || []).map((m) => Number(/data-at="(\d+)"/.exec(m)[1]));
        const expected = Math.max(0, Math.min(last, picked.to) - Math.max(first, picked.from));
        check(expected > 0 && first <= picked.from && marked.length === expected && marked.every((n) => n >= picked.from && n < picked.to), label,
          marked.length + " byte cells are marked, expected " + expected + " (rows drawn: bytes " + first + ".." + last + ", picked " + picked.from + ".." + picked.to + ")");
      }
      // r010: the expressions in the DOM. A copy of the page with a probe script hovers and clicks.
      for (const [inspected, target] of [["06_loops.hlir", "wasm"], ["06_loops.hlir", "win64"], ["09_arenas.hlir", "win64"]]) {
        const e = P.examples.tessera.find((x) => x.name === inspected);
        if (!e) continue;
        const label = "browser expressions (" + inspected + ", " + target + ")";
        const ins = P.inspect(P.analyzeTessera(e.source), target);
        const k = ins.entries.findIndex((x) => x.kind !== "fn");
        const tree = P.treeRows(ins, k);
        const probeFile = path.join(work, "probe-" + target + ".html");
        fs.writeFileSync(probeFile, html.slice(0, html.lastIndexOf("</body>")) + "<script>\n" + PROBE + "\n</script>\n" + html.slice(html.lastIndexOf("</body>")), "latin1");
        const domX = dumpDom(browser, pathToFileURL(probeFile).href + "#tessera/" + inspected.replace(/\.hlir$/, "") + "/inspect" + (target === "win64" ? "/win64" : ""), profile);
        const out = /<pre id="probe-out">([^<]*)<\/pre>/.exec(domX);
        let p = null;
        try { p = out ? JSON.parse(out[1].replace(/&quot;/g, "\"").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")) : null; } catch (error) { p = null; }
        if (!check(p && !p.error, label, "the probe gave no report: " + (p ? p.error : (out ? out[1].slice(0, 200) : "none")))) continue;
        const X = ins.fine.expressions;
        const drawn = (from, to, first, last) => { const out = []; for (let n = Math.max(from, first); n < Math.min(to, last); n++) out.push(n); return out.join(","); };
        check(p.expressions === X.length && p.spans === X.length && p.selected === k, label, "the view counts " + p.expressions + " expressions, " + p.spans + " spans, picked " + p.selected + "; expected " + X.length + ", " + k);
        check(p.treeRows === tree.length && JSON.stringify(p.tree) === JSON.stringify(tree.map((r) => [r.x !== undefined ? "x" + r.x : "k" + r.k, r.depth])), label, "the tree rows differ from the map's: " + JSON.stringify(p.tree).slice(0, 200));
        const hx = X[p.hovered];
        check(hx && hx.depth >= 2 && p.hoverSpan && p.hoverRow && p.hoverCells === drawn(hx.from, hx.to, p.hoverFirst, p.hoverLast) && p.hoverCells.length > 0, label,
          "hovering expression " + p.hovered + " marks span " + p.hoverSpan + ", row " + p.hoverRow + ", cells " + p.hoverCells + " (expected " + (hx ? drawn(hx.from, hx.to, p.hoverFirst, p.hoverLast) : "?") + ")");
        check(p.leaveCells === "" && p.leaveSpans === 0, label, "after the pointer leaves, cells " + p.leaveCells + " and " + p.leaveSpans + " spans are still marked");
        const sx = X[p.clicked];
        check(sx && p.clickExpression === p.clicked && p.clickFrom === sx.from && p.clickTo === sx.to && p.clickSpan && p.clickRow && p.clickSelected === k &&
              p.clickCells === drawn(sx.from, sx.to, p.clickFirst, p.clickLast) && p.clickRange === "0x" + sx.from.toString(16).padStart(4, "0") + "..0x" + sx.to.toString(16).padStart(4, "0"), label,
          "clicking tree row " + p.clicked + ": expression " + p.clickExpression + " at " + p.clickFrom + ".." + p.clickTo + ", cells " + p.clickCells + ", range text " + p.clickRange);
        check(p.byteExpression === P.expressionAt(ins, p.byte) && p.byteSelected === P.entryAt(ins.index, p.byte) && p.byteExpression >= 0, label,
          "clicking byte " + p.byte + " picks expression " + p.byteExpression + " and entry " + p.byteSelected + ", expected " + P.expressionAt(ins, p.byte) + " and " + P.entryAt(ins.index, p.byte));
        const w = X[p.sourceClicked];
        check(w && p.sourceExpression === p.sourceClicked && p.sourceSelected === w.statement && p.sourceSpanSel === 1, label,
          "clicking the source of expression " + p.sourceClicked + " picks expression " + p.sourceExpression + " in entry " + p.sourceSelected + " (expected entry " + (w ? w.statement : "?") + ")");
      }
      const refusedExample = P.examples.tessera.find((e) => e.broken);
      if (refusedExample) {
        const dom5 = dumpDom(browser, url + "#tessera/" + refusedExample.name.replace(/\.hlir$/, "") + "/inspect", profile);
        check(attribute(dom5, "inspect", "data-state") === "refused" && /there is no WebAssembly module to inspect/.test(dom5) && dom5.includes("Refused at line " + refusedExample.broken.line), "browser inspect (refused)", "a refused source is not reported in the Inspect view");
      }
      browserLine = "BROWSER " + path.basename(browser) + " headless rendered " + url.replace(/^.*\/playground\//, "file://.../playground/") + " (DOM of " + dom.length + " characters read back)";
    }
  }
}

finish();

function finish() {
  for (const line of failures) console.log("FAIL " + line);
  {
    console.log("page " + OUTPUT + ": " + html.length + " bytes; compiler as wasm: " + compiler.size + " bytes in " + compiler.bootMs + " ms");
    console.log("examples: " + P.examples.tessera.length + " Tessera (" + tesseraCases + " cases run), " + P.examples.calima.length + " Calima (" + calimaCases + " cases run)");
    console.log("source maps: " + mapsEqual + " of " + 2 * mapped.length + " equal to tools/sourcemap.mjs (wasm and win64); " + bytesSearched + " bytes of " + SEARCHED.length + " examples searched one by one");
    console.log("expressions: " + fineEqual + " of " + 2 * mapped.length + " maps with the finer map's expressions (" + expressionsSeen + " expressions)");
    if (haveNative) console.log("native compiler: " + nativeEqual + " Windows programs equal to the page's; " + explained + " of " + BROKEN.length + " explanations equal to tools/explain.mjs --json");
    console.log(browserLine);
  }
  for (const line of skipped) console.log("SKIPPED " + line);
  console.log(failures.length === 0 ? "RESULT PASS " + checks + " checks" : "RESULT FAIL " + failures.length + " of " + checks + " checks");
  process.exit(failures.length === 0 ? 0 : 1);
}
