// Narrow R025-style line BASIC -> modular-u64 Scheme IR -> Tessera.
// One numbered program of LET bindings followed by RESULT; REM and blanks are accounted for.
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {compileScheme, runScheme, Refusal} from "../scheme/compile.mjs";
export {Refusal};

const MAX_SOURCE_BYTES = 1 << 20;
const MAX_TOKENS = 8192;
const MAX_DEPTH = 64;
const reject = message => { throw new Refusal(message); };

function expression(source, names, budget) {
  const tokens = [];
  for (let i = 0; i < source.length;) {
    if (/\s/.test(source[i])) { i++; continue; }
    const match = /^(?:[0-9]+|[A-Za-z][A-Za-z0-9_]*|[()+*\-])/.exec(source.slice(i));
    if (!match) reject("unsupported BASIC expression token near " + source.slice(i, i + 20));
    tokens.push(match[0]);
    if (++budget.count > MAX_TOKENS) reject("source exceeds the 8192-token profile budget");
    i += match[0].length;
  }
  let index = 0;
  function primary(depth) {
    if (depth > MAX_DEPTH) reject("expression nesting exceeds 64");
    const token = tokens[index++];
    if (token === "(") {
      const inside = binary(0, depth + 1);
      if (tokens[index++] !== ")") reject("unclosed BASIC expression");
      return inside;
    }
    if (token === undefined || token === ")" || ["+", "-", "*"].includes(token))
      reject("expected a BASIC value");
    if (/^[0-9]+$/.test(token)) return token;
    const name = token.toLowerCase();
    if (!names.has(name)) reject("unknown or forward BASIC variable " + token);
    return name;
  }
  function binary(minimum, depth) {
    let left = primary(depth);
    while (true) {
      const op = tokens[index];
      const precedence = op === "*" ? 2 : (op === "+" || op === "-") ? 1 : 0;
      if (!precedence || precedence < minimum) break;
      index++;
      const right = binary(precedence + 1, depth + 1);
      left = `(${op} ${left} ${right})`;
    }
    return left;
  }
  if (!tokens.length) reject("empty BASIC expression");
  const result = binary(0, 0);
  if (index !== tokens.length) reject("trailing BASIC expression tokens");
  return result;
}

export function parseBasic(source) {
  if (typeof source !== "string") reject("source must be text");
  if (Buffer.byteLength(source, "utf8") > MAX_SOURCE_BYTES) reject("source exceeds the 1 MiB profile budget");
  if (/[^\x00-\x7f]/.test(source)) reject("this profile admits ASCII source only");
  const names = new Set(), bindings = [], budget = {count: 0};
  let previous = -1n, result = null, admitted = 0, ignored = 0;
  const sourceUnits = [];
  for (const [index, raw] of source.split(/\r?\n/).entries()) {
    if (!raw.trim()) { ignored++; continue; }
    const numbered = /^\s*([0-9]+)\s+(.+?)\s*$/.exec(raw);
    if (!numbered) reject("every BASIC statement needs a line number");
    const line = BigInt(numbered[1]);
    if (line <= previous) reject("BASIC line numbers must increase");
    previous = line;
    const body = numbered[2];
    if (/^REM(?:\s|$)/i.test(body)) { ignored++; continue; }
    const letLine = /^LET\s+([A-Za-z][A-Za-z0-9_]*)\s*=\s*(.+)$/i.exec(body);
    if (letLine && result === null) {
      const name = letLine[1].toLowerCase();
      if (name.length > 48 || names.has(name)) reject("invalid or duplicate BASIC binding " + letLine[1]);
      const value = expression(letLine[2], names, budget);
      bindings.push(`(${name} ${value})`);
      sourceUnits.push({sourceLine: index + 1, sourceColumn: raw.search(/LET/i) + 1});
      names.add(name);
      admitted++;
      continue;
    }
    const resultLine = /^RESULT\s+(.+)$/i.exec(body);
    if (resultLine && result === null) {
      result = expression(resultLine[1], names, budget);
      sourceUnits.push({sourceLine: index + 1, sourceColumn: raw.search(/RESULT/i) + 1});
      admitted++;
      continue;
    }
    reject("unsupported BASIC statement or statement after RESULT");
  }
  if (result === null) reject("BASIC program needs one RESULT statement");
  const scheme = `(define (mosaic-main) (let (${bindings.join(" ")}) ${result}))`;
  const basic = {profile: "mosaic.basic.modular-u64.v1", scheme,
    admission: {admittedUnits: admitted, ignoredUnits: ignored, completeSourceAccounting: true}};
  Object.defineProperty(basic, "sourceUnits", {value: sourceUnits});
  return basic;
}

export function compileBasic(source, options = {}) {
  const basic = parseBasic(source);
  const compiled = compileScheme(basic.scheme, options);
  return {...compiled, basic, lineMap: compiled.lineMap.map(anchor => ({...anchor, ...basic.sourceUnits[anchor.sourceUnit]}))};
}

export function runBasic(source, options = {}) {
  const basic = parseBasic(source);
  return {...runScheme(basic.scheme, options), admission: basic.admission};
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const [command, file] = process.argv.slice(2);
  try {
    if (!["tessera", "run", "semantic"].includes(command) || !file || process.argv.length !== 4)
      throw new Error("usage: node polyglot/basic/compile.mjs tessera|run|semantic FILE.bas");
    const source = fs.readFileSync(file, "utf8");
    const compiled = compileBasic(source);
    if (command === "tessera") process.stdout.write(compiled.tessera);
    else if (command === "semantic") console.log(compiled.semanticId);
    else {
      const outcome = runBasic(source);
      if (outcome.halt) { console.log("halt " + outcome.halt); process.exitCode = 2; }
      else console.log(outcome.value);
    }
  } catch (error) {
    console.error(error instanceof Refusal ? "refused: " + error.message : error.message);
    process.exitCode = 1;
  }
}
