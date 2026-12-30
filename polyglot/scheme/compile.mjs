// R025-style, bounded Scheme expression subset -> Tessera (profile sh2).
// Source shape: (define (mosaic-main) (let ((name expr) ...) expr))
// Arithmetic is modular u64; source order and selected-branch evaluation are preserved.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";

const require = createRequire(import.meta.url);
const W = require("../../wasm/sh2-wasm-f64-strict.js");
const MASK = (1n << 64n) - 1n;
const MAX_TOKENS = 8192;
const MAX_SOURCE_BYTES = 2 << 20;
const MAX_DEPTH = 64;
const MAX_LOCALS = 120;
export class Refusal extends Error { constructor(message) { super(message); this.name = "SchemeRefusal"; } }
const refuse = message => { throw new Refusal(message); };

function tokenize(source) {
  if (typeof source !== "string") refuse("source must be text");
  if (/[^\x00-\x7f]/.test(source)) refuse("this profile admits ASCII source only");
  if (source.length > MAX_SOURCE_BYTES) refuse("source exceeds the 2 MiB profile budget");
  const tokens = [];
  const offsets = [];
  const push = (token, offset) => {
    tokens.push(token);
    offsets.push(offset);
    if (tokens.length > MAX_TOKENS) refuse("source exceeds the 8192-token profile budget");
  };
  for (let i = 0; i < source.length;) {
    if (/\s/.test(source[i])) { i++; continue; }
    if (source[i] === "(" || source[i] === ")") { push(source[i], i); i++; continue; }
    let end = i;
    while (end < source.length && !/[\s()]/.test(source[end])) end++;
    const atom = source.slice(i, end);
    if (!/^(?:[0-9]+|mosaic-main|[a-z][a-z0-9_]*|[+*<>=-])$/.test(atom)) refuse("unsupported token " + atom);
    push(atom, i);
    i = end;
  }
  Object.defineProperty(tokens, "offsets", {value: offsets});
  return tokens;
}

function readTree(tokens) {
  let index = 0;
  function read(depth) {
    if (depth > MAX_DEPTH) refuse("source nesting exceeds 64");
    const start = index;
    const token = tokens[index++];
    if (token === undefined) refuse("unexpected end of source");
    if (token === ")") refuse("unexpected closing parenthesis");
    if (token !== "(") return token;
    const list = [];
    Object.defineProperty(list, "sourceOffset", {value: tokens.offsets[start]});
    while (tokens[index] !== ")") {
      if (index >= tokens.length) refuse("unclosed list");
      list.push(read(depth + 1));
    }
    index++;
    return list;
  }
  const tree = read(0);
  if (index !== tokens.length) refuse("trailing source form");
  return tree;
}

function expression(tree, scope) {
  if (typeof tree === "string") {
    if (/^[0-9]+$/.test(tree)) return {k: "literal", value: (BigInt(tree) & MASK).toString(), type: "u64"};
    if (scope.has(tree)) return {k: "variable", name: tree, type: "u64"};
    refuse("unknown variable or unsupported expression " + tree);
  }
  if (!Array.isArray(tree) || tree.length === 0 || typeof tree[0] !== "string") refuse("invalid expression form");
  const [op, ...operands] = tree;
  if (["+", "-", "*", "<", "=", ">"].includes(op)) {
    if (operands.length !== 2) refuse(op + " needs two operands");
    const left = expression(operands[0], scope), right = expression(operands[1], scope);
    if (left.type !== "u64" || right.type !== "u64") refuse(op + " needs u64 operands");
    return {k: ["<", "=", ">"].includes(op) ? "compare" : "arithmetic",
      op, left, right, type: ["<", "=", ">"].includes(op) ? "bool" : "u64"};
  }
  if (op === "if") {
    if (operands.length !== 3) refuse("if needs a condition and two branches");
    const condition = expression(operands[0], scope);
    const yes = expression(operands[1], scope), no = expression(operands[2], scope);
    if (condition.type !== "bool" || yes.type !== "u64" || no.type !== "u64")
      refuse("if needs a comparison and two u64 branches");
    return {k: "if", condition, yes, no, type: "u64"};
  }
  refuse("unsupported form " + op);
}

export function parseScheme(source) {
  const tree = readTree(tokenize(source));
  if (!Array.isArray(tree) || tree.length !== 3 || tree[0] !== "define" ||
      !Array.isArray(tree[1]) || tree[1].length !== 1 || tree[1][0] !== "mosaic-main")
    refuse("expected one (define (mosaic-main) ...) form");
  const body = tree[2];
  if (!Array.isArray(body) || body.length !== 3 || body[0] !== "let" || !Array.isArray(body[1]))
    refuse("mosaic-main needs one let body");
  const scope = new Set(), bindings = [];
  const origins = [];
  const position = offset => {
    const before = source.slice(0, offset);
    return {sourceLine: before.split("\n").length, sourceColumn: offset - before.lastIndexOf("\n")};
  };
  for (const item of body[1]) {
    if (!Array.isArray(item) || item.length !== 2 || typeof item[0] !== "string" ||
        !/^[a-z][a-z0-9_]{0,47}$/.test(item[0])) refuse("invalid let binding");
    const name = item[0];
    if (scope.has(name)) refuse("duplicate let binding " + name);
    const value = expression(item[1], scope);
    if (value.type !== "u64") refuse("let binding needs u64 value");
    bindings.push({name, value});
    origins.push(position(item.sourceOffset));
    scope.add(name);
  }
  const result = expression(body[2], scope);
  if (result.type !== "u64") refuse("mosaic-main must return u64");
  const program = {profile: "mosaic.scheme.modular-u64.v1", bindings, result};
  Object.defineProperty(program, "origins", {value: [...origins, position(body[2]?.sourceOffset ?? source.lastIndexOf(body[2]))]});
  return program;
}

export function compileScheme(source, options = {}) {
  const program = parseScheme(source);
  const fuel = options.fuel ?? 10000000;
  if (!Number.isInteger(fuel) || fuel < 1 || fuel > 150000000) refuse("fuel must be 1..150000000");
  const locals = program.bindings.map(binding => [`v_${binding.name}`, "u64"]);
  const statements = [];
  const lineMap = [];
  let sourceUnit = -1;
  let temporary = 0;
  const fresh = type => {
    if (locals.length >= MAX_LOCALS) refuse("program exceeds the 120-local profile budget");
    const name = `t${temporary++}`;
    locals.push([name, type]);
    return name;
  };
  const add = (depth, line) => {
    statements.push(" ".repeat(depth) + line);
    if (sourceUnit >= 0) lineMap.push({generatedLine: statements.length + 3, ...program.origins[sourceUnit], sourceUnit});
  };
  function emit(expr, destination, depth) {
    if (expr.k === "literal") return add(depth, `(assign ${destination} (u64 ${expr.value}))`);
    if (expr.k === "variable") return add(depth, `(assign ${destination} v_${expr.name})`);
    if (expr.k === "if") {
      const condition = fresh("bool");
      emit(expr.condition, condition, depth);
      add(depth, `(if ${condition}`);
      add(depth + 2, "(block");
      emit(expr.yes, destination, depth + 4);
      add(depth + 2, ")");
      add(depth + 2, "(block");
      emit(expr.no, destination, depth + 4);
      add(depth + 2, "))");
      return;
    }
    const left = fresh("u64"), right = fresh("u64");
    emit(expr.left, left, depth);
    emit(expr.right, right, depth);
    const operation = {"+": "add", "-": "sub", "*": "mul", "<": "lt", "=": "eq", ">": "lt"}[expr.op];
    const operands = expr.op === ">" ? `${right} ${left}` : `${left} ${right}`;
    add(depth, `(assign ${destination} (${operation} ${operands}))`);
  }
  for (const [k, binding] of program.bindings.entries()) { sourceUnit = k; emit(binding.value, `v_${binding.name}`, 6); }
  const result = fresh("u64");
  sourceUnit = program.bindings.length;
  emit(program.result, result, 6);
  const declarations = locals.map(([name, type]) => `(${name} ${type})`).join(" ");
  const tessera = `(module scheme_main (profile sh2) (entry main) (fuel ${fuel}) (effects bounded_stream) (input 1) (output 8)\n` +
    `  (fn main (params) (locals ${declarations}) (returns u64)\n` +
    `    (block\n${statements.join("\n")}\n      (putword output byte (u64 0) ${result})\n      (return (u64 8)))))\n`;
  const semanticId = crypto.createHash("sha256").update(JSON.stringify(program)).digest("hex");
  return {program, semanticId, tessera, lineMap};
}

export function runScheme(source, options = {}) {
  const compiled = compileScheme(source, options);
  const result = W.instantiate(W.compile(compiled.tessera)).run(new Uint8Array(0));
  if (result.halt) return {halt: result.halt, semanticId: compiled.semanticId};
  return {value: Buffer.from(result.output).readBigUInt64LE(0).toString(), semanticId: compiled.semanticId};
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const [command, file] = process.argv.slice(2);
  try {
    if (!["tessera", "run", "semantic"].includes(command) || !file || process.argv.length !== 4)
      throw new Error("usage: node polyglot/scheme/compile.mjs tessera|run|semantic FILE.scm");
    const source = fs.readFileSync(file, "utf8");
    const compiled = compileScheme(source);
    if (command === "tessera") process.stdout.write(compiled.tessera);
    else if (command === "semantic") console.log(compiled.semanticId);
    else {
      const result = runScheme(source);
      if (result.halt) { console.log("halt " + result.halt); process.exitCode = 2; }
      else console.log(result.value);
    }
  } catch (error) {
    console.error(error instanceof Refusal ? "refused: " + error.message : error.message);
    process.exitCode = 1;
  }
}
