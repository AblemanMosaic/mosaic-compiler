import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {sourceLocations} from "../tools/source-locations.mjs";
import {compileC, readC} from "../polyglot/pgc.mjs";
import {lowerWithLocations} from "../polyglot/lower.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const Polyglot = createRequire(import.meta.url)(path.join(root, "polyglot/profiles/core.cjs"));
const cases = [
  ["Calima", "calima/examples/reverse_bytes.calima", "semantic-unit", [8]],
  ["Go", "polyglot/profiles/examples/scale.go", "semantic-unit", [2, 4]],
  ["Python", "polyglot/profiles/examples/scale.py", "semantic-unit", [1, 3]],
  ["Rust", "polyglot/profiles/examples/scale.rs", "semantic-unit", [2, 4]],
  ["Haskell", "polyglot/profiles/examples/scale.hs", "semantic-unit", [3, 6]],
  ["Scheme", "polyglot/scheme/examples/r025.scm", "semantic-unit", [2, 3]],
  ["BASIC", "polyglot/basic/examples/r025.bas", "semantic-unit", [1, 2, 3]],
  ["Forth", "polyglot/forth/examples/r025.forth", "semantic-unit", [1]],
  ["COBOL", "polyglot/cobol/examples/r025.cob", "semantic-unit", [5, 6, 8, 9]],
  ["C", "polyglot/examples/csv_shape.c", "statement", [10, 19, 23, 24, 25, 34]],
];
const cStatements = [[14, 5], [14, 10], [14, 57], [16, 23], [23, 5],
  [24, 9], [24, 36], [24, 46], [25, 14], [25, 39], [34, 5]];
const cExpressions = [[14, 38], [23, 15], [24, 16], [24, 23], [34, 12]];
function checkC(mapped) {
  for (const [line, column] of cStatements) {
    if (!mapped.entries.some(e => e.kind === "statement" && e.precision === "statement" &&
        e.sourceLine === line && e.sourceColumn === column))
      throw new Error("C: missing statement at " + line + ":" + column + " on " + mapped.target);
  }
  for (const [line, column] of cExpressions) {
    if (!mapped.entries.some(e => e.kind === "expression" && e.precision === "expression" &&
        e.sourceLine === line && e.sourceColumn === column))
      throw new Error("C: missing expression at " + line + ":" + column + " on " + mapped.target);
  }
  for (const [line, column] of [[10, 6], [19, 5]]) {
    if (!mapped.entries.some(e => e.kind === "fn" && e.precision === "function" &&
        e.sourceLine === line && e.sourceColumn === column))
      throw new Error("C: missing function at " + line + ":" + column + " on " + mapped.target);
  }
  if (!mapped.entries.some(e => e.kind === "fn" && e.precision === "generated"))
    throw new Error("C: generated helper functions are unmarked on " + mapped.target);
}
let checks = 0;
const samples = new Map();
for (const [language, file, precision, expectedLines] of cases) {
  const source = fs.readFileSync(path.join(root, file), "utf8");
  if (language === "C" && lowerWithLocations(readC(source)).tessera !== compileC(source))
    throw new Error("C: recording source locations changed Tessera output");
  const mapped = await sourceLocations(source, language);
  if (!mapped.entries.length) throw new Error(language + ": no source locations");
  const lines = source.split(/\r?\n/).length;
  for (const entry of mapped.entries) {
    const generated = language === "C" && entry.precision === "generated" &&
      entry.sourceLine === null && entry.sourceColumn === null;
    const located = entry.sourceLine >= 1 && entry.sourceLine <= lines && entry.sourceColumn >= 1 &&
      (entry.precision === precision || (language === "C" && (entry.precision === "function" ||
        (entry.precision === "expression" && entry.kind === "expression"))));
    if (!(generated || located) || !(entry.from >= 0 && entry.to <= mapped.outputBytes && entry.from < entry.to))
      throw new Error(language + ": bad range or origin " + JSON.stringify(entry));
    checks++;
  }
  for (const expectedLine of expectedLines)
    if (!mapped.entries.some(e => e.sourceLine === expectedLine))
      throw new Error(language + ": missing source line " + expectedLine);
  if (language === "C") checkC(mapped);
  samples.set(language, {source, expectedLines});
  console.log(language + ": " + mapped.entries.length + " located byte ranges");
}
for (const [language] of cases) {
  const {source, expectedLines} = samples.get(language);
  for (const target of ["win64", "linux"]) {
    const mapped = await sourceLocations(source, language, target, "node");
    if (!expectedLines.every(line => mapped.entries.some(e => e.sourceLine === line)))
      throw new Error(language + ": missing " + target + " source location");
    if (language === "C") checkC(mapped);
    checks++;
  }
}
const switchSource = fs.readFileSync(path.join(root, "polyglot/examples/csv.c"), "utf8");
if (lowerWithLocations(readC(switchSource)).tessera !== compileC(switchSource))
  throw new Error("C: switch provenance changed Tessera output");
for (const target of ["wasm", "win64", "linux"]) {
  const mapped = await sourceLocations(switchSource, "C", target, "node");
  for (const [line, column] of [[37, 5], [40, 9], [47, 13], [47, 29], [47, 39], [47, 55], [52, 45]]) {
    if (!mapped.entries.some(e => e.precision === "statement" &&
        e.sourceLine === line && e.sourceColumn === column))
      throw new Error("C: missing nested switch statement " + line + ":" + column + " on " + target);
  }
  checks++;
}
for (const name of fs.readdirSync(path.join(root, "polyglot/examples")).filter(name => name.endsWith(".c"))) {
  const source = fs.readFileSync(path.join(root, "polyglot/examples", name), "latin1");
  if (lowerWithLocations(readC(source)).tessera !== compileC(source))
    throw new Error("C: recording expressions changed Tessera output for " + name);
  checks++;
}
for (const [sample, language, expectedLines] of [[0, "Go", [2, 3, 6, 9, 10, 13]], [8, "Haskell", [3, 6, 7]]]) {
  const program = Polyglot.parse(Polyglot.SAMPLES[sample].src, "Calima");
  const source = Polyglot.project(program, language);
  const mapped = await sourceLocations(source, language);
  if (!expectedLines.every(line => mapped.entries.some(e => e.sourceLine === line)))
    throw new Error(language + ": missing nested source unit");
  checks++;
}
console.log("RESULT PASS " + checks + " source locations across 10 frontends and 3 targets");
