// Mosaic Polyglot's bounded checked-integer source views, lowered through Calima to Tessera.
// core.cjs is the retained Mosaic Polyglot R006 profile implementation; see README.md here.
// This path admits source fragments, not unrestricted Go, Python, Rust or Haskell programs.
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import * as Calima from "../../calima/calima.mjs";

const require = createRequire(import.meta.url);
const Polyglot = require("./core.cjs");
export const LANGUAGES = Object.freeze(["Go", "Python", "Rust", "Haskell"]);
export const Refusal = Polyglot.Refusal;

// The retained evaluator refuses after 100,000 semantic charges. Tessera counts fuel in a
// different unit, so admit only programs whose conservative maximum stays within that budget.
// This keeps global evaluator exhaustion outside the translated profile's reachable behavior.
const STEP_CAP = 100000n;
const capped = n => n > STEP_CAP ? STEP_CAP + 1n : n;
const expressionCost = e => capped(1n + (e.args || []).reduce((sum, child) => sum + expressionCost(child), 0n));
const blockCost = body => capped(body.reduce((sum, statement) => sum + statementCost(statement), 0n));
function statementCost(statement) {
  if (statement.k === "return" || statement.k === "set") return capped(1n + expressionCost(statement.e));
  if (statement.k === "if") {
    // Visit each arm once, even when the more expensive arm is deeply nested.
    const yes = blockCost(statement.yes), no = blockCost(statement.no);
    return capped(1n + expressionCost(statement.e) + (yes > no ? yes : no));
  }
  if (statement.k === "while") {
    const n = BigInt(statement.limit);
    return capped(1n + (n + 1n) * expressionCost(statement.e) + n * blockCost(statement.body));
  }
  throw new Error("unexpected checked-integer statement " + statement.k);
}
function boundedCost(program) {
  return capped(program.requires.reduce((sum, e) => sum + expressionCost(e), 0n) +
    program.locals.reduce((sum, local) => sum + expressionCost(local.e), 0n) +
    blockCost(program.body));
}

// The retained R006 parser carries meaning but not token spans. Its bounded source grammars
// have one semantic unit per source line, so align those units with the canonical Calima view.
// Haskell's total expression body can contain several projected statements on one source line.
function sourceAnchors(source, language, calima, generated) {
  const rows = text => text.replace(/\r\n?/g, "\n").split("\n").map((text, k) => ({text: text.trim(), line: k + 1, column: text.search(/\S/) + 1}));
  const role = (s, origin) => {
    if (origin && language === "Haskell") {
      if (/^-- @mosaic require /.test(s)) return "require";
      if (/^let !/.test(s)) return "var";
      if (/^[a-z][a-z0-9_]*\s*::/.test(s)) return "function";
      if (/^\(?(?:if |mosaic_|\d|[a-z])/.test(s) && !/^--/.test(s) && !/^\w+ .*=$/.test(s)) return "body";
      return null;
    }
    if (/^(?:function|def|func|fn)\s+/.test(s)) return "function";
    if (/^(?:require |# @mosaic require |mosaic_require\()/.test(s)) return "require";
    if (/^(?:var |let mut |let !)/.test(s) || /^[a-z][a-z0-9_]*\s*:\s*(?:I32|U64)\s*=/.test(s)) return "var";
    if (/^return\s+/.test(s)) return "return";
    if (/^(?:while|for)\s+/.test(s)) return "while";
    if (/^if\s+/.test(s)) return "if";
    if (/^[a-z][a-z0-9_]*\s*=/.test(s)) return "assign";
    return null;
  };
  const original = rows(source).map(r => ({...r, role: role(r.text, true)})).filter(r => r.role);
  const projected = rows(calima).map(r => ({...r, role: role(r.text, false)})).filter(r => r.role);
  const lineOrigin = new Map();
  const used = new Set();
  const body = original.find(r => r.role === "body");
  for (const row of projected) {
    let found;
    if (language === "Haskell" && ["return", "if", "while", "assign"].includes(row.role)) found = body;
    else {
      found = original.find((r, k) => r.role === row.role && !used.has(k));
      if (found) used.add(original.indexOf(found));
    }
    if (found) lineOrigin.set(row.line, found);
  }
  return generated.map(anchor => {
    const origin = lineOrigin.get(anchor.sourceLine);
    return origin ? {...anchor, sourceLine: origin.line, sourceColumn: origin.column} : {...anchor, sourceLine: original[0]?.line ?? 1, sourceColumn: original[0]?.column ?? 1};
  });
}

function checkedProjection(source, language) {
  const program = Polyglot.parse(source, language);
  if (!Polyglot.editableFor(program).includes(language))
    throw new Polyglot.Refusal("SOURCE_REFUSED", language + " cannot edit this program shape");
  if (boundedCost(program) > STEP_CAP)
    throw new Polyglot.Refusal("SOURCE_REFUSED", "worst-case semantic steps exceed the 100,000-step profile budget");
  const calima = Polyglot.project(program, "Calima");
  const roundtrip = Polyglot.parse(calima, "Calima");
  if (Polyglot.canonical(roundtrip) !== Polyglot.canonical(program))
    throw new Error("Polyglot projection changed the canonical program");
  return {language, program, semanticId: Polyglot.id(program), calima};
}

// The IDE's HLIR scalar view is a function with semantic declarations.
// The executable Tessera module has separate wrappers and resource bounds.
export function inspectProfile(source, language) {
  if (!Polyglot.VIEWS.includes(language)) throw new RangeError("unknown Polyglot scalar view");
  const view = checkedProjection(source, language);
  const hlir = Polyglot.project(view.program, "HLIR");
  const recovered = Polyglot.parse(hlir, "HLIR");
  if (Polyglot.canonical(recovered) !== Polyglot.canonical(view.program))
    throw new Error("Polyglot HLIR projection changed the canonical program");
  const tessera = Calima.toTessera(Calima.check(Calima.parse(view.calima)));
  return {...view, hlir, tessera};
}

export function compileProfile(source, language, options = {}) {
  if (!LANGUAGES.includes(language)) throw new RangeError("language must be Go, Python, Rust or Haskell");
  const view = checkedProjection(source, language);
  const ast = Calima.check(Calima.parse(view.calima));
  const {tessera, lineMap: generated} = Calima.toTesseraWithMap(ast, options);
  const lineMap = sourceAnchors(source, language, view.calima, generated);
  return {...view, ast, tessera, lineMap};
}

export function runProfile(source, language, args = [], options = {}) {
  const compiled = compileProfile(source, language, options);
  return {semanticId: compiled.semanticId, result: Calima.run(compiled.ast, args, options)};
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const [command, language, file, ...rest] = process.argv.slice(2);
  try {
    if (!["tessera", "run", "semantic", "views"].includes(command) || !language || !file)
      throw new Error("usage: node polyglot/profiles/compile.mjs tessera|run|semantic Go|Python|Rust|Haskell FILE [ARGS for run]\n" +
        "       node polyglot/profiles/compile.mjs views SCALAR_LANGUAGE FILE");
    if (command !== "run" && rest.length) throw new Error("arguments are accepted only by run");
    const source = fs.readFileSync(file, "utf8");
    if (command === "views") {
      console.log(JSON.stringify(inspectProfile(source, language), null, 2));
    } else if (command === "run") {
      const {result} = runProfile(source, language, rest);
      if (result.halt) { console.log("halt " + result.halt); process.exitCode = 2; }
      else console.log(Calima.show(result));
    } else {
      const compiled = compileProfile(source, language);
      process.stdout.write(command === "tessera" ? compiled.tessera : compiled.semanticId + "\n");
    }
  } catch (error) {
    console.error(error instanceof Polyglot.Refusal ? "refused: " + error.message : error.message);
    process.exitCode = 1;
  }
}
