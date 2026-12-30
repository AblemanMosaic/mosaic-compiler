// Deterministic discovery check for Native Calima refusal locations.
// This is an open gate: a nonzero exit reports mismatches, not a passing suite.
import {calimaStage} from "./calima-native-web.mjs";
import * as Calima from "../calima/calima.mjs";
import {prng, randomProgram9, write} from "../calima/generate.mjs";

const pilot = calimaStage("calima_pilot");
const locator = calimaStage("calima_diagnostic");
const lines = calimaStage("calima_diagnostic_lines");
const seed = process.argv[2] === undefined ? 20261231 : Number(process.argv[2]);
if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff)
  throw new Error("seed must be a 32-bit unsigned integer");
const rng = prng(seed);
let eligible = 0;
let referenceRefusals = 0;
let nativeAccepted = 0;
let locatorFailures = 0;
let compared = 0;
let parsed = 0;
let mismatches = 0;
const first = [];
for (let candidate = 0; candidate < 1200; candidate++) {
  const ast = randomProgram9(rng);
  if (ast.functions.length !== 1) continue;
  const base = write(ast, rng, "loose").replaceAll("\r\n", "\n");
  if (Buffer.byteLength(base) > 4096) continue;
  let expected;
  try { expected = Calima.toTessera(Calima.parse(base)); }
  catch { continue; }
  const baseline = pilot.run(Buffer.from(base));
  if (baseline.halt !== 0 || Buffer.from(baseline.output).toString() !== expected)
    throw new Error("Calima baseline differs at candidate " + candidate);
  eligible++;
  const mutations = [
    base.replace(/(\breturn\s+)[^\n]+/, "$1missing"),
    base.replace(/\beffects\s+(none|input|output)/, "effects bogus"),
    base.replace(/^(function[^\n]*):/m, "$1="),
    base.replace(/(\breturn\s+)[^\n]+/, "$1("),
    base.replace(/^(\s*require\s+)[^\n]+/m, "$1missing"),
    base.replace(/^(\s*var\s+[a-z][a-z0-9_]*\s*:\s*(?:u8|u32|u64|i32|i64|f64)\s*=\s*)[^\n]+/m,
      "$1missing"),
    base.replace(/^(\s*if\s+)[^:\n]+(:[^\n]*)/m, "$1missing$2"),
    base.replace(/^(\s*while\s+)[^\n]*?(\s+limit\s+[0-9]+\s*:[^\n]*)/m,
      "$1missing$2"),
    base.replace(/^(\s*for\s+[a-z][a-z0-9_]*\s+from\s+)[^\n]*?(\s+to\s+[^\n]*\s+limit\s+[0-9]+\s*:[^\n]*)/m,
      "$1missing$2"),
    base.replace(/^(\s*for\s+[a-z][a-z0-9_]*\s+from\s+[^\n]*?\s+to\s+)[^\n]*?(\s+limit\s+[0-9]+\s*:[^\n]*)/m,
      "$1missing$2"),
    base.replace(/^(\s*output\s*\[)[^\]\n]+(\]\s*=\s*[^\n]*)/m,
      "$1missing$2"),
    base.replace(/(\breturn\s+)[^\n]+/, "$1fsqrt(1e999)"),
    base.replace(/(\breturn\s+)[^\n]+/, "$1(2.0 + 3.0)"),
    base.replace(/(\breturn\s+)[^\n]+/, "$1fsqrt(1)"),
  ];
  for (let mutation = 0; mutation < mutations.length; mutation++) {
    const source = mutations[mutation];
    if (source === base) continue;
    let reference;
    try { Calima.toTessera(Calima.parse(source)); }
    catch (error) { reference = error; }
    if (reference?.name !== "CalimaError") continue;
    referenceRefusals++;
    const input = Buffer.from(candidate % 2 ? source.replaceAll("\n", "\r\n") : source);
    const refusal = pilot.run(input);
    if (refusal.halt !== 13 || refusal.output.length) {
      nativeAccepted++;
      if (first.length < 12) first.push({candidate, mutation, issue: "native-accepted"});
      continue;
    }
    let result = pilot.run(Buffer.concat([Buffer.from([12]), input]));
    if (result.halt === 0) parsed++;
    else if (result.halt === 13) {
      const normalized = lines.run(input);
      if (normalized.halt) throw new Error("Calima line normalization failed");
      result = locator.run(normalized.output);
    }
    if (result.halt !== 0) {
      locatorFailures++;
      if (first.length < 12) first.push({candidate, mutation, issue: "locator-halt",
        halt: result.halt});
      continue;
    }
    let actual;
    try { actual = JSON.parse(Buffer.from(result.output).toString()); }
    catch {
      locatorFailures++;
      if (first.length < 12) first.push({candidate, mutation, issue: "locator-json"});
      continue;
    }
    compared++;
    if (actual.line !== reference.line || actual.column !== reference.column) {
      mismatches++;
      if (first.length < 12) first.push({candidate, mutation,
        source: first.length < 2 ? source : undefined,
        expected: [reference.line, reference.column],
        actual: [actual.line, actual.column], code: actual.code});
    }
  }
}
console.log(JSON.stringify({seed, candidates: 1200, eligible,
  referenceRefusals, nativeAccepted, locatorFailures, compared, parsed,
  matched: compared - mismatches, mismatches, first}));
if (nativeAccepted || locatorFailures || mismatches) process.exitCode = 1;
