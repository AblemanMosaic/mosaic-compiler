// Calima front end for the Mosaic Compiler.
//
// Calima is the readable, indented surface language of the Mosaic HLIR family; Tessera is the
// S-expression core this repository compiles. This file reads Calima, checks it, prints it back
// in canonical form, evaluates it directly (a reference evaluator on BigInt and JavaScript
// numbers) and lowers it to a Tessera module (profile sh2). calima/README.md is the description
// of the language.
//
//   node calima/calima.mjs compile FILE.calima [-o out.hlir] [--fuel N]
//   node calima/calima.mjs print FILE.calima
//   node calima/calima.mjs run FILE.calima [--fuel N] ARG...     (compiled, through the WASM target)
//   node calima/calima.mjs eval FILE.calima [--fuel N] ARG...    (reference evaluator)
//
// No dependencies. The `run` command and the load/run functions need ../wasm/sh2-wasm-f64-strict.js.

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

// ---- the language's fixed tables ---------------------------------------------------------------

// The integer types. f64 stands beside them (r009): see FLOAT.
export const TYPES = {
  i32: { signed: true, min: -(1n << 31n), max: (1n << 31n) - 1n },
  i64: { signed: true, min: -(1n << 63n), max: (1n << 63n) - 1n },
  u8: { signed: false, min: 0n, max: 255n },
  u32: { signed: false, min: 0n, max: (1n << 32n) - 1n },
  u64: { signed: false, min: 0n, max: (1n << 64n) - 1n },
};
export const FLOAT = "f64";
const isType = t => t === FLOAT || Object.hasOwn(TYPES, t);

// The f64 maths forms, with the number of operands. Each has the name of its Tessera form.
export const MATHS = { fsqrt: 1, ffloor: 1, fceil: 1, ftrunc: 1, fround: 1, fabs: 1, fsin: 1, fcos: 1, ffma: 3 };

// Words a name may not be. The first two lines are Calima's own (the second since r009); the
// rest are reserved by Calima R001 so that a program can also be shown in the other views of the
// family (Python, BASIC, C, Go, Rust, Lisp, Haskell and the S-expression form) without renaming
// anything.
const RESERVED = new Set((
  "function return require effects none var while limit if else true false and or not quotient remainder " +
  "i32 i64 u8 u32 u64 " +
  "f64 length fsqrt ffloor fceil ftrunc fround fabs fsin fcos ffma " +
  "def requires then end dim as long loop do exit mod div fn params locals block assign mosaic_u64 int32 " +
  "uint64 int32_t uint64_t let mut in match where type data for break continue class import pass global " +
  "nonlocal lambda yield try except finally print input rem call sub next step goto gosub select case " +
  "const static struct enum switch default package func map range go chan make new nil bool int char " +
  "float double signed unsigned void public private self crate super use move ref unsafe async await " +
  "impl trait selftype").split(" "));

export const LIMITS = {
  nameLength: 48,        // characters in a name
  parameters: 12,
  locals: 32,
  requires: 16,
  loopLimit: 10000,      // a while or for limit is 1..10000
  indent: 64,            // deepest indentation, in spaces
  statementDepth: 16,    // nesting of if/while/for under the function body
  expressionDepth: 48,   // nesting of operators under an expression's root
  nodes: 2000,           // statements plus expression nodes in one function
  parentheses: 200,      // nesting of ( ) and [ ] in one expression
  arraySize: 10000,      // elements of one array: 1..10000
  stream: 2097168,       // an input or output bound is 1..2097168 (Tessera's own bound)
  cells: 4000000,        // input and output bounds plus all array elements of a file
  floatDigits: 40,       // digits of an f64 literal, counted from the first that is not 0
};

export const DEFAULT_FUEL = 10000000;
const MAX_FUEL = 150000000;   // the Tessera front end's bound on (fuel N)

export const HALTS = {
  4: "an index is out of range, or an argument is missing",
  5: "a value does not fit its type: checked arithmetic overflow, a conversion, a byte to write, fsin or fcos",
  6: "division by zero",
  8: "fuel exhausted",
  9: "loop limit exceeded",
  12: "an argument is outside the parameter type",
  13: "a require is false",
  14: "the entry's result is more than the output bound",
};

export class CalimaError extends Error {
  constructor(line, column, message) {
    super(message);
    this.name = "CalimaError";
    this.line = line;
    this.column = column;
  }
  toString() { return this.line + ":" + this.column + ": " + this.message; }
}
const refuse = (at, message) => { throw new CalimaError(at.line, at.column, message); };

// The effects of a function: {input: N or undefined, output: N or undefined}. `effects none` is {}.
export const effectsOf = fn => fn.effects || {};
export function effectsText(fn) {
  const { input, output } = effectsOf(fn);
  if (input === undefined && output === undefined) return "effects none";
  return "effects" + (input === undefined ? "" : " input " + input) + (output === undefined ? "" : " output " + output);
}

// ---- lines and tokens --------------------------------------------------------------------------

const TOKEN = /[0-9]+(?:\.[0-9]+(?:e[-+]?[0-9]+)?|e[-+]?[0-9]+)|[0-9]+|[A-Za-z_][A-Za-z_0-9]*|==|!=|<=|>=|->|[-+*\/<>=(),:\[\]]/y;

// One entry per line that holds something: its indentation and its tokens. A # starts a comment.
function readLines(text) {
  if (typeof text !== "string") throw new TypeError("Calima source must be a string");
  const rows = [];
  const raw = text.replace(/\r\n?/g, "\n").split("\n");
  raw.forEach((content, k) => {
    const line = k + 1;
    for (let c = 0; c < content.length; c++) {
      const code = content.charCodeAt(c);
      if (code === 9) refuse({ line, column: c + 1 }, "Use spaces, not tabs");
      if (code < 32 || code > 126) refuse({ line, column: c + 1 }, "Only printable ASCII is admitted");
    }
    const hash = content.indexOf("#");
    const code = (hash < 0 ? content : content.slice(0, hash)).trimEnd();
    if (!code.trim()) return;
    const indent = code.length - code.trimStart().length;
    const tokens = [];
    let at = indent;
    while (at < code.length) {
      if (code[at] === " ") { at++; continue; }
      TOKEN.lastIndex = at;
      const m = TOKEN.exec(code);
      if (!m) {
        const hint = code[at] === "%" ? "; use quotient(a, b) and remainder(a, b)" : "";
        refuse({ line, column: at + 1 }, "Unknown symbol " + code[at] + hint);
      }
      const t = m[0];
      const kind = /^[0-9]+$/.test(t) ? "int" : /^[0-9]/.test(t) ? "float" : /^[A-Za-z_]/.test(t) ? "word" : "sym";
      tokens.push({ kind, text: t, line, column: at + 1 });
      at += t.length;
    }
    rows.push({ line, indent, tokens, end: { kind: "end", text: "end of line", line, column: code.length + 1 } });
  });
  return rows;
}

// ---- parser ------------------------------------------------------------------------------------

const BINARY = {
  "or": ["or", 1], "and": ["and", 2],
  "==": ["eq", 3], "!=": ["ne", 3], "<": ["lt", 3], "<=": ["le", 3], ">": ["gt", 3], ">=": ["ge", 3],
  "+": ["add", 5], "-": ["sub", 5], "*": ["mul", 6], "/": ["fdiv", 6],
};
const COMPARISONS = new Set(["eq", "ne", "lt", "le", "gt", "ge"]);

function nameOf(token, what) {
  if (token.kind !== "word") refuse(token, "Expected " + what + ", found " + token.text);
  const s = token.text;
  if (!/^[a-z][a-z0-9_]*$/.test(s)) refuse(token, "A name is a lower-case letter, then lower-case letters, digits or _: " + s);
  if (s.length > LIMITS.nameLength) refuse(token, "Name longer than " + LIMITS.nameLength + " characters: " + s);
  if (RESERVED.has(s) || s.startsWith("mosaic_")) refuse(token, "Reserved word used as " + what + ": " + s);
  return s;
}

// A cursor over the tokens of one line.
function cursor(row) {
  let p = 0;
  const peek = () => row.tokens[p] || row.end;
  const next = () => row.tokens[p++] || row.end;
  const is = text => { const t = peek(); return t.kind !== "end" && t.kind !== "int" && t.kind !== "float" && t.text === text; };
  const take = text => (is(text) ? (p++, true) : false);
  const expect = (text, where) => {
    if (!is(text)) refuse(peek(), "Expected " + text + " " + where + ", found " + peek().text);
    return next();
  };
  const done = what => { if (peek().kind !== "end") refuse(peek(), "Unexpected " + peek().text + " after " + what); };
  return { peek, next, is, take, expect, done, ahead: () => row.tokens[p + 1] };
}

function integerOf(token) {
  if (!/^(0|[1-9][0-9]*)$/.test(token.text)) refuse(token, "Invalid integer (no leading zeros): " + token.text);
  return BigInt(token.text);
}

// An f64 literal: digits, a point, digits, and/or an exponent. Its value is the nearest f64; it
// must be zero or a normal number, as Tessera wants of (f64 ...).
const LEAST_NORMAL = 2.2250738585072014e-308;
function floatOf(token) {
  const s = token.text;
  if (!/^(0|[1-9][0-9]*)([.e]|$)/.test(s)) refuse(token, "Invalid f64 literal (no leading zeros): " + s);
  const digits = s.replace(/e.*$/, "").replace(".", "").replace(/^0+/, "");
  if (digits.length > LIMITS.floatDigits) refuse(token, "f64 literal of more than " + LIMITS.floatDigits + " digits");
  const value = Number(s);
  if (!Number.isFinite(value) || (digits.length > 0 && Math.abs(value) < LEAST_NORMAL))
    refuse(token, "f64 literal outside the normal numbers: " + s);
  return value;
}

function parseExpression(c) {
  let open = 0;
  const node = (kind, at, fields) => ({ kind, ...fields, line: at.line, column: at.column });
  const deeper = t => { if (++open > LIMITS.parentheses) refuse(t, "Parentheses nested too deep"); };

  function atom() {
    const t = c.next();
    if (t.kind === "end") refuse(t, "Incomplete expression");
    if (t.kind === "int") return node("int", t, { value: integerOf(t) });
    if (t.kind === "float") return node("float", t, { text: t.text, value: floatOf(t) });
    if (t.kind === "sym") {
      if (t.text === "(") {
        deeper(t);
        const e = read(0);
        c.expect(")", "to close the parenthesis");
        open--;
        return e;
      }
      if (t.text === "-") {
        // minus on a literal is the negative literal; on anything else it is negation
        const e = atom();
        if (e.kind === "int") return node("int", t, { value: -e.value });
        if (e.kind === "float") return node("float", t, { text: e.text.startsWith("-") ? e.text.slice(1) : "-" + e.text, value: -e.value });
        return node("neg", t, { args: [e] });
      }
      refuse(t, "Unexpected " + t.text + " in expression");
    }
    if (t.text === "not") return node("not", t, { args: [read(3)] });
    if (t.text === "true" || t.text === "false") return node("bool", t, { value: t.text === "true" });
    if (t.text === "quotient" || t.text === "remainder") {
      c.expect("(", "after " + t.text);
      const a = read(0);
      c.expect(",", "between the two operands of " + t.text);
      const b = read(0);
      c.expect(")", "to close " + t.text);
      return node(t.text === "quotient" ? "div" : "mod", t, { args: [a, b] });
    }
    if (isType(t.text)) {                                   // f64(E), u64(E): a conversion
      c.expect("(", "after " + t.text + " (a conversion is " + t.text + "(VALUE))");
      const a = read(0);
      c.expect(")", "to close " + t.text + "(");
      return node("conv", t, { to: t.text, args: [a] });
    }
    if (Object.hasOwn(MATHS, t.text)) {
      c.expect("(", "after " + t.text);
      const args = [read(0)];
      for (let k = 1; k < MATHS[t.text]; k++) {
        c.expect(",", "between the operands of " + t.text);
        args.push(read(0));
      }
      c.expect(")", "to close " + t.text);
      return node("math", t, { name: t.text, args });
    }
    if (t.text === "length") {
      c.expect("(", "after length");
      const of = c.next();
      const name = of.kind === "word" && of.text === "input" ? "input" : nameOf(of, "an array name");
      c.expect(")", "to close length");
      return node("length", t, { name });
    }
    if (t.text === "input") {
      const bracket = c.expect("[", "after input (a byte of the input is input[INDEX])");
      deeper(bracket);
      const index = read(0);
      c.expect("]", "to close the index");
      open--;
      return node("index", t, { name: "input", args: [index] });
    }
    const name = nameOf(t, "a name");
    if (c.take("(")) {
      const args = [];
      if (!c.take(")")) {
        do args.push(read(0)); while (c.take(","));
        c.expect(")", "to close the call of " + name);
      }
      return node("call", t, { name, args });
    }
    if (c.is("[")) {
      deeper(c.next());
      const index = read(0);
      c.expect("]", "to close the index");
      open--;
      return node("index", t, { name, args: [index] });
    }
    return node("var", t, { name });
  }

  // Precedence climbing: or < and < comparison < + - < * /. Binary operators group to the left.
  // One comparison only at a level: a < b < c is refused, (a < b) == (c < d) is fine.
  function read(min) {
    let x = atom();
    let compared = false;
    for (;;) {
      const t = c.peek();
      const entry = t.kind === "word" || t.kind === "sym" ? (Object.hasOwn(BINARY, t.text) ? BINARY[t.text] : null) : null;
      if (!entry || entry[1] < min) break;
      if (COMPARISONS.has(entry[0])) {
        if (compared) refuse(t, "Chained comparisons need parentheses or and/or");
        compared = true;
      }
      c.next();
      x = node(entry[0], t, { args: [x, read(entry[1] + 1)] });
    }
    return x;
  }
  return read(0);
}

function typeOf(token, what) {
  if (token.kind !== "word" || !isType(token.text))
    refuse(token, "Expected a type (i32, i64, u8, u32, u64 or f64) for " + what + ", found " + token.text);
  return token.text;
}

export function parse(text) {
  const rows = readLines(text);
  let p = 0;
  const functions = [];
  if (!rows.length) refuse({ line: 1, column: 1 }, "Expected a function");

  function header(row) {
    const c = cursor(row);
    const start = c.peek();
    if (!c.is("function")) refuse(start, "Expected function NAME(...) -> TYPE:");
    c.next();
    const name = nameOf(c.next(), "a function name");
    c.expect("(", "after the function name");
    const params = [];
    if (!c.take(")")) {
      do {
        const t = c.next();
        const param = nameOf(t, "a parameter name");
        c.expect(":", "after parameter " + param);
        params.push({ name: param, type: typeOf(c.next(), "parameter " + param), line: t.line, column: t.column });
      } while (c.take(","));
      c.expect(")", "to close the parameters");
    }
    c.expect("->", "before the result type");
    const type = typeOf(c.next(), "the result");
    c.expect(":", "to end the function header");
    c.done("the function header");
    return { kind: "function", name, type, params, requires: [], effects: {}, locals: [], body: [], line: start.line, column: start.column };
  }

  // the N of a `limit N`, `input N`, `output N` or `[N]`
  function count(c, what) {
    const n = c.next();
    if (n.kind !== "int") refuse(n, "Expected " + what + ", a decimal number");
    return n;
  }

  // The statements at exactly `depth` spaces, to the first line that is shallower.
  function block(depth, afterIf) {
    const out = [];
    while (p < rows.length && rows[p].indent >= depth) {
      const row = rows[p];
      const c = cursor(row);
      const first = c.peek();
      if (row.indent !== depth) refuse(first, "Invalid indentation: expected " + depth + " spaces");
      if (c.is("else")) {
        if (!afterIf) refuse(first, "else without an if at this indentation");
        break;
      }
      p++;
      const second = c.ahead();
      if (c.take("return")) {
        const value = parseExpression(c);
        c.done("the returned expression");
        out.push({ kind: "return", value, line: first.line, column: first.column });
      } else if (c.take("if")) {
        const test = parseExpression(c);
        c.expect(":", "to end the if line");
        c.done("the if line");
        const then = nested(depth, first, "Empty if body", true);
        let otherwise = [];
        if (p < rows.length && rows[p].indent === depth && rows[p].tokens[0].text === "else" && rows[p].tokens[0].kind === "word") {
          const e = cursor(rows[p]);
          const word = e.next();
          e.expect(":", "after else");
          e.done("else:");
          p++;
          otherwise = nested(depth, word, "Empty else body", false);
        }
        out.push({ kind: "if", test, then, else: otherwise, line: first.line, column: first.column });
      } else if (c.take("while")) {
        const test = parseExpression(c);
        c.expect("limit", "after the loop condition (while CONDITION limit N:)");
        const n = count(c, "the loop limit");
        c.expect(":", "to end the while line");
        c.done("the while line");
        const body = nested(depth, first, "Empty loop body", false);
        out.push({ kind: "while", test, limit: BigInt(n.text), body, line: first.line, column: first.column, limitAt: { line: n.line, column: n.column } });
      } else if (c.take("for")) {
        const name = nameOf(c.next(), "the loop variable");
        c.expect("from", "after the loop variable (for NAME from FIRST to END limit N:)");
        const from = parseExpression(c);
        c.expect("to", "after the first value (for NAME from FIRST to END limit N:)");
        const to = parseExpression(c);
        c.expect("limit", "after the end value (for NAME from FIRST to END limit N:)");
        const n = count(c, "the loop limit");
        c.expect(":", "to end the for line");
        c.done("the for line");
        const body = nested(depth, first, "Empty loop body", false);
        out.push({ kind: "for", name, from, to, limit: BigInt(n.text), body, line: first.line, column: first.column, limitAt: { line: n.line, column: n.column } });
      } else if (first.kind === "word" && second && second.kind === "sym" && second.text === "=") {
        c.next(); c.next();
        const name = nameOf(first, "a variable name");
        const value = parseExpression(c);
        c.done("the assigned expression");
        out.push({ kind: "assign", name, value, line: first.line, column: first.column });
      } else if (first.kind === "word" && second && second.kind === "sym" && second.text === "[") {
        c.next(); c.next();
        if (first.text === "input") refuse(first, "The input cannot be written");
        const name = nameOf(first, "an array name");
        const index = parseExpression(c);
        c.expect("]", "to close the index");
        c.expect("=", "after the element (NAME[INDEX] = VALUE)");
        const value = parseExpression(c);
        c.done("the stored expression");
        out.push({ kind: "put", name, index, value, line: first.line, column: first.column });
      } else {
        const hint = first.text === "var" ? " (var lines go between the effects line and the first statement)"
          : first.text === "require" ? " (require lines go before the effects line)"
          : first.text === "effects" ? " (one effects line, after the require lines)" : "";
        refuse(first, "Unsupported statement" + hint);
      }
    }
    return out;
  }
  function nested(depth, owner, emptyMessage, afterIf) {
    if (depth + 4 > LIMITS.indent) refuse(owner, "Nesting too deep");
    const inner = block(depth + 4, afterIf);
    if (!inner.length) refuse(owner, emptyMessage);
    return inner;
  }

  while (p < rows.length) {
    const row = rows[p];
    if (row.indent !== 0) refuse(row.tokens[0], functions.length ? "Invalid indentation" : "Expected a function header at the start of a line");
    const fn = header(row);
    p++;
    // declarations: require lines, then the effects line, then var lines
    let effects = false;
    while (p < rows.length && rows[p].indent === 4) {
      const c = cursor(rows[p]);
      const first = c.peek();
      if (c.is("require")) {
        if (effects) refuse(first, "Requirements must precede effects none and the var lines");
        c.next();
        const e = parseExpression(c);
        c.done("the require expression");
        fn.requires.push(e);
      } else if (c.is("effects")) {
        c.next();
        if (c.take("none")) c.done("effects none");
        else {
          if (!c.is("input") && !c.is("output")) refuse(c.peek(), "Only effects none, or effects with input N and output N, is admitted");
          if (c.take("input")) fn.effects.input = count(c, "the input bound");
          if (c.take("output")) fn.effects.output = count(c, "the output bound");
          c.done("the effects line (effects input N output N, in this order)");
          for (const key of ["input", "output"]) {
            if (fn.effects[key] === undefined) continue;
            const n = integerOf(fn.effects[key]);
            if (n < 1n || n > BigInt(LIMITS.stream)) refuse(fn.effects[key], "The " + key + " bound must be 1.." + LIMITS.stream);
            fn.effects[key] = Number(n);
          }
        }
        if (effects) refuse(first, "Duplicate effects declaration");
        effects = true;
        fn.effectsAt = { line: first.line, column: first.column };
      } else if (c.is("var")) {
        if (!effects) refuse(first, "Declare effects none before the var lines");
        c.next();
        const t = c.next();
        const name = nameOf(t, "a variable name");
        c.expect(":", "after var " + name);
        const type = typeOf(c.next(), "var " + name);
        const local = { name, type, line: t.line, column: t.column };
        if (c.take("[")) {
          const n = count(c, "the number of elements");
          c.expect("]", "after the number of elements");
          const size = integerOf(n);
          if (size < 1n || size > BigInt(LIMITS.arraySize)) refuse(n, "The number of elements must be 1.." + LIMITS.arraySize);
          local.size = Number(size);
        }
        c.expect("=", "after the type of var " + name);
        if (local.size !== undefined && c.take("[")) {
          const items = [];
          if (!c.take("]")) {
            do items.push(parseExpression(c)); while (c.take(","));
            c.expect("]", "to close the array initializer");
          }
          local.init = {kind: "arrayInit", items, line: t.line, column: t.column};
        } else local.init = parseExpression(c);
        c.done("the initial value of " + name);
        fn.locals.push(local);
      } else break;
      p++;
    }
    if (!effects) refuse(p < rows.length && rows[p].indent > 0 ? rows[p].tokens[0] : row.tokens[0], "Explicit effects none declaration required");
    fn.body = block(4, false);
    if (p < rows.length && rows[p].indent !== 0) refuse(rows[p].tokens[0], "Invalid indentation");
    functions.push(fn);
  }
  return { kind: "module", functions };
}

// ---- type checker ------------------------------------------------------------------------------

// The entry: the function named main, or else the last one.
export function entryOf(ast) {
  return ast.functions.find(f => f.name === "main") || ast.functions.at(-1);
}

// The integer type of a function: the one integer type its result, parameters and var lines
// name, or null when they are all f64.
export function integerTypeOf(fn) {
  if (fn.type !== FLOAT) return fn.type;
  const first = [...fn.params, ...fn.locals].find(v => v.type !== FLOAT);
  return first ? first.type : null;
}

// Refuses (CalimaError) what is not a well-typed program; returns the AST it was given. It
// writes the type of every expression into its node (`type`): the lowering reads it.
export function check(ast) {
  if (!ast || ast.kind !== "module" || !Array.isArray(ast.functions) || !ast.functions.length)
    refuse({ line: 1, column: 1 }, "Expected a function");
  const all = new Set(ast.functions.map(f => f.name));
  const earlier = new Map();
  const bounds = {};                 // the one input bound and the one output bound of the file
  let cells = 0;
  for (const fn of ast.functions) {
    const type = fn.type;
    if (!isType(type)) refuse(fn, "Unsupported type " + type);
    const integer = integerTypeOf(fn);
    const range = integer === null ? null : TYPES[integer];
    const effects = effectsOf(fn);
    const effectsAt = fn.effectsAt || fn;
    if (earlier.has(fn.name)) refuse(fn, "Duplicate function " + fn.name);
    if (fn.params.length > LIMITS.parameters) refuse(fn, "More than " + LIMITS.parameters + " parameters");
    if (fn.locals.length > LIMITS.locals) refuse(fn.locals[LIMITS.locals], "More than " + LIMITS.locals + " var lines");
    if (fn.requires.length > LIMITS.requires) refuse(fn.requires[LIMITS.requires], "More than " + LIMITS.requires + " require lines");
    for (const key of ["input", "output"]) {
      const n = effects[key];
      if (n === undefined) continue;
      if (!Number.isInteger(n) || n < 1 || n > LIMITS.stream) refuse(effectsAt, "The " + key + " bound must be 1.." + LIMITS.stream);
      if (bounds[key] !== undefined && bounds[key] !== n) refuse(effectsAt, "Every function with effects " + key + " states the same bound: " + bounds[key] + ", not " + n);
      bounds[key] = n;
      if (range && BigInt(n) > range.max) refuse(effectsAt, "The " + key + " bound " + n + " does not fit " + integer + ", the integer type of the function");
    }
    const scope = new Map();         // name -> {type, size} (size: an array)
    const mutable = new Set();       // the scalar var lines
    const looping = new Set();       // the loop variables of the for statements around this point
    let nodes = 0;
    const admit = v => {
      if (!isType(v.type)) refuse(v, "Unsupported type " + v.type);
      if (v.type !== FLOAT && v.type !== integer) refuse(v, "Mixed integer widths are not admitted: " + v.name + " is " + v.type + " in a function of " + integer);
    };
    const bind = (v, isLocal) => {
      admit(v);
      if (all.has(v.name)) refuse(v, "Name already used by a function: " + v.name);
      if (scope.has(v.name)) refuse(v, "Duplicate name: " + v.name);
      if (v.name === "output" && effects.output !== undefined) refuse(v, "Duplicate name: output is the output of this function");
      scope.set(v.name, { type: v.type, size: v.size });
      if (isLocal && v.size === undefined) mutable.add(v.name);
    };
    const budget = at => { if (++nodes > LIMITS.nodes) refuse(at, "Function too large (more than " + LIMITS.nodes + " nodes)"); };
    const needInteger = at => { if (integer === null) refuse(at, "This function names no integer type (an f64 literal has a point: 2.0)"); return integer; };
    const index = (e, depth) => { if (ex(e, depth) !== needInteger(e)) refuse(e, "An index must be " + integer); };

    function ex(e, depth) { return (e.type = typed(e, depth)); }
    function typed(e, depth) {
      budget(e);
      if (depth > LIMITS.expressionDepth) refuse(e, "Expression nested too deep");
      switch (e.kind) {
        case "int":
          needInteger(e);
          if (e.value < range.min || e.value > range.max) refuse(e, "Literal outside " + integer + ": " + e.value);
          return integer;
        case "float": return FLOAT;
        case "bool": return "bool";
        case "var": {
          const v = scope.get(e.name);
          if (!v) refuse(e, "Unknown variable " + e.name);
          if (v.size !== undefined) refuse(e, "An array is read by element: " + e.name + "[INDEX]");
          return v.type;
        }
        case "call": {
          const callee = earlier.get(e.name);
          if (!callee) refuse(e, all.has(e.name) ? "A function may call only functions defined before it: " + e.name : "Unknown function " + e.name);
          const theirs = integerTypeOf(callee);
          if (theirs !== null && theirs !== integer)
            refuse(e, "Mixed integer widths are not admitted: " + e.name + " is " + theirs + ", called from a function of " + (integer === null ? "no integer type" : integer));
          for (const key of ["input", "output"])
            if (effectsOf(callee)[key] !== undefined && effects[key] === undefined)
              refuse(e, e.name + " has effects " + key + ", which this function does not declare");
          if (e.args.length !== callee.params.length) refuse(e, e.name + " takes " + callee.params.length + " argument(s), not " + e.args.length);
          e.args.forEach((a, k) => { if (ex(a, depth + 1) !== callee.params[k].type) refuse(a, "Argument of " + e.name + " must be " + callee.params[k].type); });
          return callee.type;
        }
        case "index": {
          if (e.name === "input") {
            if (effects.input === undefined) refuse(e, "input[INDEX] needs effects input N");
            index(e.args[0], depth + 1);
            return integer;
          }
          const v = scope.get(e.name);
          if (!v && e.name === "output" && effects.output !== undefined) refuse(e, "The output is written, not read");
          if (!v) refuse(e, "Unknown array " + e.name);
          if (v.size === undefined) refuse(e, e.name + " is not an array");
          index(e.args[0], depth + 1);
          return v.type;
        }
        case "length": {
          needInteger(e);
          if (e.name === "input") {
            if (effects.input === undefined) refuse(e, "length(input) needs effects input N");
            return integer;
          }
          const v = scope.get(e.name);
          if (!v && e.name === "output" && effects.output !== undefined) refuse(e, "The output has no length to read: its bound is in the effects line");
          if (!v) refuse(e, "Unknown array " + e.name);
          if (v.size === undefined) refuse(e, e.name + " is not an array");
          if (BigInt(v.size) > range.max) refuse(e, "length(" + e.name + ") is " + v.size + ", outside " + integer);
          return integer;
        }
        case "conv": {
          const from = ex(e.args[0], depth + 1);
          if (e.to === FLOAT) {
            if (from === FLOAT || from === "bool") refuse(e, "f64(VALUE) converts an integer");
            return FLOAT;
          }
          if (e.to !== integer) refuse(e, "Mixed integer widths are not admitted: " + e.to + "(VALUE) in a function of " + (integer === null ? "no integer type" : integer));
          if (from !== FLOAT) refuse(e, e.to + "(VALUE) converts an f64 value");
          return integer;
        }
        case "math":
          if (!Object.hasOwn(MATHS, e.name) || e.args.length !== MATHS[e.name]) refuse(e, "Unknown maths form " + e.name);
          e.args.forEach(a => { if (ex(a, depth + 1) !== FLOAT) refuse(a, "Operand of " + e.name + " must be f64"); });
          return FLOAT;
      }
      const ts = e.args.map(a => ex(a, depth + 1));
      const boolean = ts.every(t => t === "bool");
      const numeric = ts.every(t => t !== "bool");
      const alike = ts.every(t => t === ts[0]);
      switch (e.kind) {
        case "add": case "sub": case "mul": case "neg":
          if (!numeric) refuse(e, "Arithmetic requires integers or f64 values");
          if (!alike) refuse(e, "Both operands must have one type: convert with f64(VALUE) or " + integer + "(VALUE)");
          return ts[0];
        case "div": case "mod":
          if (!numeric) refuse(e, "Arithmetic requires integers or f64 values");
          if (ts.some(t => t === FLOAT)) refuse(e, "quotient and remainder take integers; f64 values are divided with /");
          return ts[0];
        case "fdiv":
          if (!numeric) refuse(e, "Arithmetic requires integers or f64 values");
          if (ts.some(t => t !== FLOAT)) refuse(e, "/ divides f64 values; for integers use quotient(a, b) and remainder(a, b)");
          return FLOAT;
        case "lt": case "le": case "gt": case "ge":
          if (!numeric) refuse(e, "Comparison requires integers or f64 values");
          if (!alike) refuse(e, "Both operands must have one type: convert with f64(VALUE) or " + integer + "(VALUE)");
          return "bool";
        case "eq": case "ne":
          if (!alike) refuse(e, "Equality types must match");
          return "bool";
        case "and": case "or": case "not":
          if (!boolean) refuse(e, "Logic requires booleans");
          return "bool";
      }
      refuse(e, "Unknown expression kind " + e.kind);
    }

    fn.params.forEach(v => bind(v, false));
    for (const r of fn.requires) if (ex(r, 0) !== "bool") refuse(r, "Requirement must be boolean");
    for (const v of fn.locals) {
      admit(v);
      if (v.size !== undefined) {
        if (!Number.isInteger(v.size) || v.size < 1 || v.size > LIMITS.arraySize) refuse(v, "The number of elements must be 1.." + LIMITS.arraySize);
        if (v.init.kind === "arrayInit") {
          if (v.init.items.length !== v.size) refuse(v.init, "Array " + v.name + " needs exactly " + v.size + " initial values");
          for (const item of v.init.items)
            if (ex(item, 0) !== v.type) refuse(item, "Initial element of " + v.name + " must be " + v.type);
        } else if (v.init.kind !== "int" && v.init.kind !== "float")
          refuse(v.init, "An array starts filled with one literal or an exact initializer list");
        cells += v.size;
      }
      if (v.init.kind !== "arrayInit" && ex(v.init, 0) !== v.type)
        refuse(v.init, "Initial value of " + v.name + " must be " + v.type);
      bind(v, true);
    }
    const limit = s => { if (s.limit < 1n || s.limit > BigInt(LIMITS.loopLimit)) refuse(s.limitAt || s, "Loop limit must be 1.." + LIMITS.loopLimit); };
    // true when every path through the block ends in a return
    function blk(list, depth) {
      let returned = false;
      for (const s of list) {
        budget(s);
        if (depth > LIMITS.statementDepth) refuse(s, "Statements nested too deep");
        if (returned) refuse(s, "Unreachable statement after a return");
        if (s.kind === "assign") {
          const v = scope.get(s.name);
          if (v && v.size !== undefined) refuse(s, "An array is assigned by element: " + s.name + "[INDEX] = VALUE");
          if (!mutable.has(s.name)) refuse(s, v ? "A parameter cannot be assigned: " + s.name : "Assignment to an undeclared variable: " + s.name);
          if (looping.has(s.name)) refuse(s, "The loop variable " + s.name + " cannot be assigned inside its for");
          if (ex(s.value, 0) !== v.type) refuse(s.value, "Assigned value must be " + v.type);
        } else if (s.kind === "put") {
          const v = scope.get(s.name);
          if (!v && s.name === "output" && effects.output !== undefined) {
            index(s.index, 0);
            if (ex(s.value, 0) !== integer) refuse(s.value, "A byte written to the output must be " + integer);
          } else {
            if (!v) refuse(s, s.name === "output" ? "output[INDEX] = VALUE needs effects output N" : "Unknown array " + s.name);
            if (v.size === undefined) refuse(s, s.name + " is not an array");
            index(s.index, 0);
            if (ex(s.value, 0) !== v.type) refuse(s.value, "Stored value must be " + v.type);
          }
        } else if (s.kind === "return") {
          if (ex(s.value, 0) !== type) refuse(s.value, "Returned value must be " + type);
          returned = true;
        } else if (s.kind === "while") {
          limit(s);
          if (ex(s.test, 0) !== "bool") refuse(s.test, "Loop condition must be boolean");
          if (!s.body.length) refuse(s, "Empty loop body");
          blk(s.body, depth + 1);
        } else if (s.kind === "for") {
          limit(s);
          const v = scope.get(s.name);
          if (!v) refuse(s, "Unknown variable " + s.name + " (the loop variable of a for is declared by a var line)");
          if (!mutable.has(s.name) || v.type === FLOAT) refuse(s, "The loop variable of a for is a var of the function's integer type: " + s.name);
          if (looping.has(s.name)) refuse(s, "The loop variable " + s.name + " cannot be assigned inside its for");
          if (ex(s.from, 0) !== integer) refuse(s.from, "The first value of a for must be " + integer);
          if (ex(s.to, 0) !== integer) refuse(s.to, "The end value of a for must be " + integer);
          if (!s.body.length) refuse(s, "Empty loop body");
          looping.add(s.name);
          blk(s.body, depth + 1);
          looping.delete(s.name);
        } else if (s.kind === "if") {
          if (ex(s.test, 0) !== "bool") refuse(s.test, "If condition must be boolean");
          if (!s.then.length) refuse(s, "Empty if body");
          const yes = blk(s.then, depth + 1), no = blk(s.else, depth + 1);
          returned = yes && no;
        } else refuse(s, "Unknown statement kind " + s.kind);
      }
      return returned;
    }
    if (!blk(fn.body, 0)) refuse(fn, "Function " + fn.name + " must end in a return on every path");
    earlier.set(fn.name, fn);
  }
  // the streams belong to the whole program: the entry function states them
  const entry = entryOf(ast);
  const mine = effectsOf(entry);
  for (const fn of ast.functions)
    for (const key of ["input", "output"])
      if (effectsOf(fn)[key] !== undefined && mine[key] === undefined)
        refuse(fn.effectsAt || fn, fn.name + " has effects " + key + ", which the entry function " + entry.name + " does not declare");
  if (mine.input !== undefined && entry.params.length) refuse(entry, "The entry function reads the input bytes (effects input), so it takes no parameters");
  if (mine.output !== undefined && entry.type === FLOAT) refuse(entry, "The entry function writes the output (effects output), so it returns an integer: the number of bytes");
  cells += (mine.input === undefined ? Math.max(1, entry.params.length) * 8 : mine.input) + (mine.output === undefined ? 8 : mine.output);
  if (cells > LIMITS.cells) refuse(entry, "The bounds and arrays of the file hold " + cells + " cells, more than " + LIMITS.cells);
  return ast;
}

// ---- canonical printer -------------------------------------------------------------------------

const SYMBOL = { add: "+", sub: "-", mul: "*", fdiv: "/", eq: "==", ne: "!=", lt: "<", le: "<=", gt: ">", ge: ">=", and: "and", or: "or" };

function printExpression(e) {
  switch (e.kind) {
    case "arrayInit": return "[" + e.items.map(printExpression).join(", ") + "]";
    case "int": return e.value.toString();
    case "float": return e.text;
    case "bool": return e.value ? "true" : "false";
    case "var": return e.name;
    case "call": return e.name + "(" + e.args.map(printExpression).join(", ") + ")";
    case "math": return e.name + "(" + e.args.map(printExpression).join(", ") + ")";
    case "conv": return e.to + "(" + printExpression(e.args[0]) + ")";
    case "index": return e.name + "[" + printExpression(e.args[0]) + "]";
    case "length": return "length(" + e.name + ")";
    case "neg": return "(-" + printExpression(e.args[0]) + ")";
    case "not": return "(not " + printExpression(e.args[0]) + ")";
    case "div": case "mod":
      return (e.kind === "div" ? "quotient" : "remainder") + "(" + e.args.map(printExpression).join(", ") + ")";
    default: return "(" + printExpression(e.args[0]) + " " + SYMBOL[e.kind] + " " + printExpression(e.args[1]) + ")";
  }
}

// Canonical Calima text: every operator application in parentheses, 4-space indents, no comments,
// one blank line between functions, no line end after the last line.
export function print(ast) {
  const rows = [];
  const add = (depth, s) => rows.push(" ".repeat(depth) + s);
  const block = (list, depth) => {
    for (const s of list) {
      if (s.kind === "return") add(depth, "return " + printExpression(s.value));
      else if (s.kind === "assign") add(depth, s.name + " = " + printExpression(s.value));
      else if (s.kind === "put") add(depth, s.name + "[" + printExpression(s.index) + "] = " + printExpression(s.value));
      else if (s.kind === "while") {
        add(depth, "while " + printExpression(s.test) + " limit " + s.limit + ":");
        block(s.body, depth + 4);
      } else if (s.kind === "for") {
        add(depth, "for " + s.name + " from " + printExpression(s.from) + " to " + printExpression(s.to) + " limit " + s.limit + ":");
        block(s.body, depth + 4);
      } else {
        add(depth, "if " + printExpression(s.test) + ":");
        block(s.then, depth + 4);
        if (s.else.length) { add(depth, "else:"); block(s.else, depth + 4); }
      }
    }
  };
  ast.functions.forEach((fn, k) => {
    if (k) rows.push("");
    add(0, "function " + fn.name + "(" + fn.params.map(v => v.name + ": " + v.type).join(", ") + ") -> " + fn.type + ":");
    fn.requires.forEach(e => add(4, "require " + printExpression(e)));
    add(4, effectsText(fn));
    fn.locals.forEach(v => add(4, "var " + v.name + ": " + v.type + (v.size === undefined ? "" : "[" + v.size + "]") + " = " + printExpression(v.init)));
    block(fn.body, 4);
  });
  return rows.join("\n");
}
export const fromAst = print;

// ---- lowering to Tessera -----------------------------------------------------------------------
//
// Every Calima function NAME becomes (fn c_NAME ...), every parameter or var NAME becomes v_NAME:
// no Calima name can then meet a Tessera reserved word, or the generated main and its variables.
// An array NAME becomes a record arena aK_NAME of one field `item` (K counts the arrays of the
// file from 1); the variable k0 of a function with arrays counts their first filling.
//
// The generated main reads one 8-byte little-endian word per parameter of the entry function,
// checks it against the parameter type (require code 12), calls the entry function, writes the
// result as one 8-byte word (sign-extended when signed, the 64 bits of an f64) and returns 8.
// An entry function with `effects input` takes the input bytes instead of argument words; one
// with `effects output` returns the number of output bytes it wrote (require code 14).

const HALT_ARGUMENT = 12, HALT_REQUIRE = 13, HALT_OUTPUT = 14;
const simple = e => e.kind === "int" || e.kind === "float" || e.kind === "bool" || e.kind === "var";

// The f64 value x as a value of the integer type, or halt 5. (ftoi x) truncates toward zero and
// halts 5 unless -2^63 <= x < 2^63; its u64 result holds the 64 bits of the signed value. A
// checked multiplication by 2^(64 - width) then overflows (halt 5) exactly when the value is
// outside the type, and the shift brings it back.
function fromFloat(type, x) {
  const narrow = (bits, shift, word) => "(cast " + type + " (" + shift + " (cmul " + word + " (" + (shift === "ashr" ? "i64 " : "u64 ") + (1n << BigInt(64 - bits)) + ")) (" + (shift === "ashr" ? "i64 " : "u64 ") + (64 - bits) + ")))";
  const word = "(ftoi " + x + ")";
  if (type === "i64") return "(cast i64 " + word + ")";
  if (type === "i32") return narrow(32, "ashr", "(cast i64 " + word + ")");
  if (type === "u64") return "(lshr (cmul " + word + " (u64 2)) (u64 1))";
  return narrow(type === "u8" ? 8 : 32, "lshr", word);
}

// The integer x (of the type) as a byte, or halt 5 when it is outside 0..255: the same checked
// multiplication, on the 64-bit form of x.
function asByte(type, x) {
  if (type === "u8") return x;
  return "(cast u8 (lshr (cmul " + (type === "u64" ? x : "(cast u64 " + x + ")") + " (u64 " + (1n << 56n) + ")) (u64 56)))";
}

// context: {type: the function's integer type or null, arenas: Map from array name to arena name}
function lowerExpression(e, context) {
  const type = context.type;
  const go = x => lowerExpression(x, context);
  const index = x => type === "u64" ? go(x) : "(cast u64 " + go(x) + ")";
  const float = e.args && e.args.length ? e.args[0].type === FLOAT : false;
  switch (e.kind) {
    case "int": return "(" + type + " " + e.value + ")";
    case "float": return "(f64 " + e.text + ")";
    case "bool": return e.value ? "true" : "false";
    case "var": return "v_" + e.name;
    case "call": return "(call c_" + e.name + e.args.map(a => " " + go(a)).join("") + ")";
    case "math": return "(" + e.name + e.args.map(a => " " + go(a)).join("") + ")";
    case "neg": return float ? "(fnegate " + go(e.args[0]) + ")" : "(csub (" + type + " 0) " + go(e.args[0]) + ")";
    case "not": return "(not " + go(e.args[0]) + ")";
    case "index": {
      if (e.name !== "input") return "(get " + context.arenas.get(e.name) + " item " + index(e.args[0]) + ")";
      const byte = "(get input byte " + index(e.args[0]) + ")";
      return type === "u8" ? byte : "(cast " + type + " " + byte + ")";
    }
    case "length":
      if (e.name !== "input") return "(" + type + " " + context.sizes.get(e.name) + ")";
      return type === "u64" ? "(len input)" : "(cast " + type + " (len input))";
    case "conv": {
      const x = go(e.args[0]);
      if (e.to !== FLOAT) return fromFloat(e.to, x);
      const from = e.args[0].type;
      return from === "u64" ? "(utof " + x + ")" : TYPES[from].signed ? "(itof " + x + ")" : "(utof (cast u64 " + x + "))";
    }
  }
  const [x, y] = e.args;
  // Tessera has eq and lt. `a > b` is `b < a`, but that would evaluate b first, and the order
  // shows when both sides can halt. So the operands are swapped only when one of them is a
  // literal or a variable; otherwise both are reversed, which reverses the order of the values
  // and keeps the order of evaluation: a > b exactly when (bnot a) < (bnot b) for integers and
  // when (fnegate a) < (fnegate b) for f64 values.
  const reverse = float ? "fnegate " : "bnot ";
  const greater = () => simple(x) || simple(y)
    ? "(lt " + go(y) + " " + go(x) + ")"
    : "(lt (" + reverse + go(x) + ") (" + reverse + go(y) + "))";
  switch (e.kind) {
    case "add": return "(" + (float ? "add " : "cadd ") + go(x) + " " + go(y) + ")";
    case "sub": return "(" + (float ? "sub " : "csub ") + go(x) + " " + go(y) + ")";
    case "mul": return "(" + (float ? "mul " : "cmul ") + go(x) + " " + go(y) + ")";
    case "fdiv": return "(fdiv " + go(x) + " " + go(y) + ")";
    case "div": return "(" + (TYPES[type].signed ? "sdiv " : "udiv ") + go(x) + " " + go(y) + ")";
    case "mod": return "(" + (TYPES[type].signed ? "srem " : "urem ") + go(x) + " " + go(y) + ")";
    case "eq": return "(eq " + go(x) + " " + go(y) + ")";
    case "ne": return "(not (eq " + go(x) + " " + go(y) + "))";
    case "lt": return "(lt " + go(x) + " " + go(y) + ")";
    case "ge": return "(not (lt " + go(x) + " " + go(y) + "))";
    case "gt": return greater();
    case "le": return "(not " + greater() + ")";
    case "and": return "(andthen " + go(x) + " " + go(y) + ")";
    case "or": return "(orelse " + go(x) + " " + go(y) + ")";
  }
  throw new Error("unknown expression kind " + e.kind);
}

// The test that a 64-bit word w holds a value of the type, or null when every word does.
function wordInRange(type, w) {
  if (type === "u8") return "(lt " + w + " (u64 256))";
  if (type === "u32") return "(lt " + w + " (u64 4294967296))";
  if (type === "i32") return "(eq (cast i64 (cast i32 " + w + ")) (cast i64 " + w + "))";
  return null;
}

function fuelOf(options) {
  const fuel = options && options.fuel !== undefined ? Number(options.fuel) : DEFAULT_FUEL;
  if (!Number.isInteger(fuel) || fuel < 1 || fuel > MAX_FUEL) throw new RangeError("fuel must be 1.." + MAX_FUEL);
  return fuel;
}

// Tessera source text of a whole module for the program. options: {fuel}.
export function toTessera(ast, options = {}) {
  check(ast);
  const fuel = fuelOf(options);
  const entry = entryOf(ast);
  const streams = effectsOf(entry);
  const rows = [];
  const add = (depth, s, origin = null) => {
    rows.push(" ".repeat(depth) + s);
    if (origin && options.lineMap) options.lineMap.push({generatedLine: rows.length,
      sourceLine: origin.line, sourceColumn: origin.column});
  };
  const block = (list, depth, context) => {
    const type = context.type;
    const lower = e => lowerExpression(e, context);
    const index = e => type === "u64" ? lower(e) : "(cast u64 " + lower(e) + ")";
    for (const s of list) {
      if (s.kind === "return") add(depth, "(return " + lower(s.value) + ")", s);
      else if (s.kind === "assign") add(depth, "(assign v_" + s.name + " " + lower(s.value) + ")", s);
      else if (s.kind === "put") {
        if (context.arenas.has(s.name)) add(depth, "(put " + context.arenas.get(s.name) + " item " + index(s.index) + " " + lower(s.value) + ")", s);
        else add(depth, "(put output byte " + index(s.index) + " " + asByte(type, lower(s.value)) + ")", s);
      } else if (s.kind === "while") {
        add(depth, "(while " + s.limit + " " + lower(s.test), s);
        add(depth + 2, "(block");
        block(s.body, depth + 4, context);
        rows[rows.length - 1] += "))";
      } else if (s.kind === "for") {
        // Tessera's for counts in u64 only. For another integer type the loop is written as
        // the assign and the while that Tessera defines its for to be, in that type.
        if (type === "u64") add(depth, "(for " + s.limit + " v_" + s.name + " " + lower(s.from) + " " + lower(s.to), s);
        else {
          add(depth, "(assign v_" + s.name + " " + lower(s.from) + ")", s);
          add(depth, "(while " + s.limit + " (lt v_" + s.name + " " + lower(s.to) + ")", s);
        }
        add(depth + 2, "(block");
        block(s.body, depth + 4, context);
        if (type !== "u64") add(depth + 4, "(assign v_" + s.name + " (add v_" + s.name + " (" + type + " 1)))");
        rows[rows.length - 1] += "))";
      } else {
        add(depth, "(if " + lower(s.test), s);
        add(depth + 2, "(block");
        block(s.then, depth + 4, context);
        rows[rows.length - 1] += ")";
        if (s.else.length) {
          add(depth + 2, "(block");
          block(s.else, depth + 4, context);
          rows[rows.length - 1] += "))";
        } else add(depth + 2, "(block))");
      }
    }
  };
  add(0, "; Tessera (profile sh2) generated from Calima by calima/calima.mjs. Entry function: " + entry.name + ".");
  add(0, "; Input: " + (streams.input === undefined ? "one 8-byte little-endian word per argument." : "the input bytes, at most " + streams.input + ".") +
         " Output: " + (streams.output === undefined ? "the result, one 8-byte word." : "the bytes written; the result is their number."));
  add(0, "(module calima_" + entry.name + " (profile sh2) (entry main) (fuel " + fuel + ") (effects bounded_stream)" +
         " (input " + (streams.input === undefined ? Math.max(1, entry.params.length) * 8 : streams.input) + ")" +
         " (output " + (streams.output === undefined ? 8 : streams.output) + ")");
  // the arrays: one record arena each
  const contexts = new Map();
  let arrays = 0;
  for (const fn of ast.functions) {
    const context = { type: integerTypeOf(fn), arenas: new Map(), sizes: new Map() };
    for (const v of fn.locals) {
      if (v.size === undefined) continue;
      context.arenas.set(v.name, "a" + ++arrays + "_" + v.name);
      context.sizes.set(v.name, v.size);
      add(2, "(arena " + context.arenas.get(v.name) + " " + v.size + " (record (item " + v.type + ")))");
    }
    contexts.set(fn, context);
  }
  for (const fn of ast.functions) {
    const context = contexts.get(fn);
    const vars = list => list.filter(v => v.size === undefined).map(v => "(v_" + v.name + " " + v.type + ")");
    const locals = vars(fn.locals);
    if (context.arenas.size) locals.push("(k0 u64)");
    add(2, "(fn c_" + fn.name + " (params" + (fn.params.length ? " " : "") + vars(fn.params).join(" ") + ")" +
           " (locals" + (locals.length ? " " : "") + locals.join(" ") + ") (returns " + fn.type + ")", fn);
    add(4, "(block");
    for (const r of fn.requires) add(6, "(require " + lowerExpression(r, context) + " " + HALT_REQUIRE + ")", r);
    for (const v of fn.locals) {
      if (v.size === undefined) add(6, "(assign v_" + v.name + " " + lowerExpression(v.init, context) + ")", v);
      else if (v.init.kind === "arrayInit") {
        for (const [index, item] of v.init.items.entries())
          add(6, "(put " + context.arenas.get(v.name) + " item (u64 " + index + ") " + lowerExpression(item, context) + ")", item);
      }
      else {
        add(6, "(for " + v.size + " k0 (u64 0) (u64 " + v.size + ")", v);
        add(8, "(block");
        add(10, "(put " + context.arenas.get(v.name) + " item k0 " + lowerExpression(v.init, context) + ")))");
      }
    }
    block(fn.body, 6, context);
    // Tessera wants a return as the last statement; after an if whose branches all return,
    // this one is never reached.
    if (fn.body.at(-1).kind !== "return") add(6, "(return (" + fn.type + " 0))");
    rows[rows.length - 1] += "))";
  }
  const type = entry.type;
  const words = entry.params.map((_, k) => "w" + k);
  add(2, "(fn main (params) (locals " + words.map(w => "(" + w + " u64) ").join("") + "(r " + type + ")) (returns u64)");
  add(4, "(block");
  entry.params.forEach((v, k) => {
    add(6, "(assign w" + k + " (getword input byte (u64 " + 8 * k + ")))");
    const test = wordInRange(v.type, "w" + k);
    if (test) add(6, "(require " + test + " " + HALT_ARGUMENT + ")");
  });
  add(6, "(assign r (call c_" + entry.name + entry.params.map((v, k) => " " + (v.type === "u64" ? "w" + k : "(cast " + v.type + " w" + k + ")")).join("") + "))");
  const word = type === "u64" ? "r" : "(cast u64 r)";
  if (streams.output === undefined) {
    add(6, "(putword output byte (u64 0) " + word + ")");
    add(6, "(return (u64 8)))))");
  } else {
    add(6, "(require (not (lt (u64 " + streams.output + ") " + word + ")) " + HALT_OUTPUT + ")");
    add(6, "(return " + word + "))))");
  }
  return rows.join("\n") + "\n";
}

// Exact source anchors for generated function, declaration and statement lines. Existing
// toTessera output stays byte-for-byte the same; map consumers join these anchors to map2.
export function toTesseraWithMap(ast, options = {}) {
  const lineMap = [];
  const tessera = toTessera(ast, {...options, lineMap});
  return {tessera, lineMap};
}

// ---- f64 helpers of the reference evaluator ----------------------------------------------------

const F64 = new Float64Array(1), U64 = new BigUint64Array(F64.buffer);
const bitsOf = x => { F64[0] = x; return U64[0]; };
const fromBits = b => { U64[0] = b; return F64[0]; };

// nearest integer, ties to even (Tessera's fround)
function roundEven(x) {
  if (!Number.isFinite(x) || Math.abs(x) >= 4503599627370496) return x;
  const floor = Math.floor(x), part = x - floor;
  const r = part < 0.5 ? floor : part > 0.5 ? floor + 1 : floor % 2 === 0 ? floor : floor + 1;
  return r === 0 && (x < 0 || Object.is(x, -0)) ? -0 : r;
}

// a * b + c with one rounding (Tessera's ffma), by exact integer arithmetic
function fusedMultiplyAdd(a, b, c) {
  if (!Number.isFinite(a) || !Number.isFinite(b) || a === 0 || b === 0) return a * b + c;
  if (!Number.isFinite(c)) return c;              // the exact product is finite, whatever a * b rounds to
  // |x| = mantissa * 2^exponent, exactly
  const parts = x => {
    const bits = bitsOf(x), exponent = Number((bits >> 52n) & 0x7ffn), fraction = bits & ((1n << 52n) - 1n);
    return exponent === 0 ? [fraction, -1074] : [fraction | (1n << 52n), exponent - 1075];
  };
  const [ma, ea] = parts(a), [mb, eb] = parts(b);
  let sum = (a < 0) !== (b < 0) ? -(ma * mb) : ma * mb;
  let e = ea + eb;
  if (c !== 0) {
    let [mc, ec] = parts(c);
    if (c < 0) mc = -mc;
    if (ec < e) { sum <<= BigInt(e - ec); e = ec; } else mc <<= BigInt(ec - e);
    sum += mc;
  }
  if (sum === 0n) return 0;                       // an exact zero sum of non-zero terms is +0
  const negative = sum < 0n;
  if (negative) sum = -sum;
  const shift = Math.max(sum.toString(2).length - 53, -1074 - e);
  if (shift > 0) {
    const s = BigInt(shift), kept = sum >> s, rest = sum - (kept << s), half = 1n << (s - 1n);
    sum = kept + (rest > half || (rest === half && (kept & 1n) === 1n) ? 1n : 0n);
    e += shift;
  }
  // a power of two above 2^1023 cannot be written, so a large exponent is applied in two steps
  const scaled = e > 900 ? Number(sum) * 2 ** 900 * 2 ** (e - 900) : Number(sum) * 2 ** e;
  return negative ? -scaled : scaled;
}

// Mosaic's own fsin and fcos: the operations of source/mosaic_libm.py (function model), in the
// same order. undefined outside the domain (the program halts 5 there).
const HW = (high, low) => fromBits((BigInt(high) << 32n) | BigInt(low));
const TRIG = {
  invpio2: HW(0x3FE45F30, 0x6DC9C883),
  pio2: [[HW(0x3FF921FB, 0x54400000), HW(0x3DD0B461, 0x1A626331)], [HW(0x3DD0B461, 0x1A600000), HW(0x3BA3198A, 0x2E037073)],
         [HW(0x3BA3198A, 0x2E000000), HW(0x397B839A, 0x252049C1)]],
  s: [HW(0xBFC55555, 0x55555549), HW(0x3F811111, 0x1110F8A6), HW(0xBF2A01A0, 0x19C161D5),
      HW(0x3EC71DE3, 0x57B1FE7D), HW(0xBE5AE5E6, 0x8A2B9CEB), HW(0x3DE5D93A, 0x5ACFD57C)],
  c: [HW(0x3FA55555, 0x5555554C), HW(0xBF56C16C, 0x16C15177), HW(0x3EFA01A0, 0x19CB1590),
      HW(0xBE927E4F, 0x809C52AD), HW(0x3E21EE9E, 0xBDB4B1C4), HW(0xBDA8FAE9, 0xBE8838D4)],
  domain: 0x413921FC00000000n,
};
function trig(x, cosine) {
  const magnitude = bitsOf(x) & 0x7FFFFFFFFFFFFFFFn;
  if (magnitude >= TRIG.domain) return undefined;
  const exponent = v => Number((bitsOf(v) >> 52n) & 0x7ffn);
  const fn = roundEven(x * TRIG.invpio2) + 0.0;
  let r = x - fn * TRIG.pio2[0][0], w = fn * TRIG.pio2[0][1], y0 = r - w;
  const j = exponent(x);
  const step = ([p, pt]) => {
    const t = r;
    w = fn * p;
    r = t - w;
    w = fn * pt - ((t - r) - w);
    y0 = r - w;
  };
  if (j - exponent(y0) > 16) {
    step(TRIG.pio2[1]);
    if (j - exponent(y0) > 49) step(TRIG.pio2[2]);
  }
  const y1 = (r - y0) - w;
  const q = (fn + (cosine ? 1 : 0)) & 3;
  const z = y0 * y0;
  let v;
  if ((q & 1) === 0) {
    const S = TRIG.s, cube = z * y0;
    const poly = S[1] + z * (S[2] + z * (S[3] + z * (S[4] + z * S[5])));
    v = y0 - ((z * (0.5 * y1 - cube * poly) - y1) - cube * S[0]);
  } else {
    const C = TRIG.c;
    const poly = z * (C[0] + z * (C[1] + z * (C[2] + z * (C[3] + z * (C[4] + z * C[5])))));
    const high = Number((bitsOf(y0) & 0x7FFFFFFFFFFFFFFFn) >> 32n);
    if (high < 0x3FD33333) v = 1.0 - (0.5 * z - (z * poly - y0 * y1));
    else {
      const qx = high > 0x3FE90000 ? 0.28125 : fromBits(BigInt(high - 0x00200000) << 32n);
      const hz = 0.5 * z - qx, a = 1.0 - qx;
      v = a - (hz - (z * poly - y0 * y1));
    }
  }
  return q & 2 ? -v : v;
}

// ---- arguments ---------------------------------------------------------------------------------

function integerArgument(a) {
  if (typeof a === "bigint") return a;
  if (typeof a === "number" && Number.isSafeInteger(a)) return BigInt(a);
  if (typeof a === "string" && /^-?[0-9]+$/.test(a.trim())) return BigInt(a.trim());
  throw new TypeError("argument is not an integer: " + String(a));
}
function floatArgument(a) {
  if (typeof a === "number") return a;
  if (typeof a === "bigint") return Number(a);
  if (typeof a === "string" && /^-?([0-9]+(\.[0-9]+)?(e[-+]?[0-9]+)?|Infinity)$|^NaN$/.test(a.trim())) return Number(a.trim());
  throw new TypeError("argument is not a number: " + String(a));
}

// The arguments of a run as values. An entry function with `effects input` takes bytes (0..255,
// at most its bound); any other takes one value per parameter, a JavaScript number for f64.
function argumentsOf(entry, args) {
  const bound = effectsOf(entry).input;
  if (bound !== undefined) {
    const bytes = args.map(integerArgument);
    if (bytes.length > bound) throw new RangeError(entry.name + " takes " + bound + " input byte(s) at most, not " + bytes.length);
    for (const b of bytes) if (b < 0n || b > 255n) throw new RangeError("an input byte is 0..255, not " + b);
    return { bytes: Uint8Array.from(bytes, Number) };
  }
  if (args.length > entry.params.length) throw new RangeError(entry.name + " takes " + entry.params.length + " argument(s), not " + args.length);
  return { values: args.map((a, k) => entry.params[k].type === FLOAT ? floatArgument(a) : integerArgument(a)) };
}

// The input bytes of the generated module for the arguments: {input}, or {halt: 12} when an
// integer argument has no 64-bit word of the parameter's signedness.
export function inputOf(ast, args = []) {
  const entry = entryOf(ast);
  const given = argumentsOf(entry, args);
  if (given.bytes) return { input: given.bytes };
  const input = new Uint8Array(given.values.length * 8);
  const view = new DataView(input.buffer);
  for (let k = 0; k < given.values.length; k++) {
    const v = given.values[k], type = entry.params[k].type;
    if (type === FLOAT) view.setFloat64(8 * k, v, true);
    else {
      if (TYPES[type].signed ? v < -(1n << 63n) || v >= 1n << 63n : v < 0n || v >= 1n << 64n) return { halt: HALT_ARGUMENT };
      view.setBigUint64(8 * k, BigInt.asUintN(64, v), true);
    }
  }
  return { input };
}

// ---- reference evaluator -----------------------------------------------------------------------
//
// Runs the program on BigInt (integers) and JavaScript numbers (f64), with the halts and the
// fuel of the generated Tessera module: one unit of fuel for each executed statement (a require
// line, a var line and each statement of the generated main included) and one for each loop
// test; a for costs what its assign and its while cost, and the var line of an array of N
// elements costs 3N + 3 (the for that fills it).
// Returns {value, fuel} or {halt, fuel}; fuel is the amount used. With `effects output` in the
// entry function the result has {output} too: the bytes written.

class Halt { constructor(code) { this.code = code; } }

export function evaluate(ast, args = [], options = {}) {
  check(ast);
  const budget = fuelOf(options);
  const entry = entryOf(ast);
  const streams = effectsOf(entry);
  const functions = new Map(ast.functions.map(f => [f.name, f]));
  const given = argumentsOf(entry, args);
  const input = given.bytes || new Uint8Array(0);
  const output = new Uint8Array(streams.output === undefined ? 0 : streams.output);
  let fuel = budget;
  const tick = () => { if (fuel === 0) throw new Halt(8); fuel--; };

  function call(fn, actuals) {
    const integer = integerTypeOf(fn);
    const { min, max } = integer === null ? {} : TYPES[integer];
    const env = new Map(fn.params.map((v, k) => [v.name, actuals[k]]));
    const arrays = new Map();
    const checked = x => { if (x < min || x > max) throw new Halt(5); return x; };
    // the element, after the range test that Tessera's get and put make
    const at = (e, length) => {
      const i = ev(e);
      if (i < 0n || i >= BigInt(length)) throw new Halt(4);
      return Number(i);
    };
    function ev(e) {
      switch (e.kind) {
        case "int": case "bool": case "float": return e.value;
        case "var": return env.get(e.name);
        case "call": return call(functions.get(e.name), e.args.map(ev));
        case "neg": { const x = ev(e.args[0]); return typeof x === "number" ? -x : checked(-x); }
        case "not": return !ev(e.args[0]);
        case "and": return ev(e.args[0]) && ev(e.args[1]);     // the right side only when needed
        case "or": return ev(e.args[0]) || ev(e.args[1]);
        case "index":
          if (e.name === "input") return BigInt(input[at(e.args[0], input.length)]);
          return arrays.get(e.name)[at(e.args[0], arrays.get(e.name).length)];
        case "length": return BigInt(e.name === "input" ? input.length : arrays.get(e.name).length);
        case "conv": {
          const x = ev(e.args[0]);
          if (e.to === FLOAT) return Number(x);                // the nearest f64, ties to even
          if (!(x >= -9223372036854775808 && x < 9223372036854775808)) throw new Halt(5);
          return checked(BigInt(Math.trunc(x)));
        }
        case "math": {
          const [x, y, z] = e.args.map(ev);
          switch (e.name) {
            case "fsqrt": return Math.sqrt(x);
            case "ffloor": return Math.floor(x);
            case "fceil": return Math.ceil(x);
            case "ftrunc": return Math.trunc(x);
            case "fround": return roundEven(x);
            case "fabs": return Math.abs(x);
            case "ffma": return fusedMultiplyAdd(x, y, z);
            default: { const v = trig(x, e.name === "fcos"); if (v === undefined) throw new Halt(5); return v; }
          }
        }
      }
      const x = ev(e.args[0]), y = ev(e.args[1]);              // left to right
      const float = typeof x === "number";
      switch (e.kind) {
        case "add": return float ? x + y : checked(x + y);
        case "sub": return float ? x - y : checked(x - y);
        case "mul": return float ? x * y : checked(x * y);
        case "fdiv": return x / y;
        case "div": if (y === 0n) throw new Halt(6); return checked(x / y);   // toward zero
        case "mod": if (y === 0n) throw new Halt(6); return x % y;            // sign of the dividend
        case "eq": return x === y;
        case "ne": return x !== y;
        case "lt": return x < y;
        case "le": return !(x > y);
        case "gt": return x > y;
        case "ge": return !(x < y);
      }
      throw new Error("unknown expression kind " + e.kind);
    }
    // the returned value, or undefined when the block ran to its end
    function block(list) {
      for (const s of list) {
        tick();
        if (s.kind === "return") return ev(s.value);
        if (s.kind === "assign") env.set(s.name, ev(s.value));
        else if (s.kind === "put") {
          // the index is evaluated and tested before the value is evaluated
          if (arrays.has(s.name)) {
            const array = arrays.get(s.name), i = at(s.index, array.length);
            array[i] = ev(s.value);
          } else {
            const i = at(s.index, output.length), byte = ev(s.value);
            if (byte < 0n || byte > 255n) throw new Halt(5);
            output[i] = Number(byte);
          }
        } else if (s.kind === "if") {
          const r = block(ev(s.test) ? s.then : s.else);
          if (r !== undefined) return r;
        } else {
          const counted = s.kind === "for";
          if (counted) { env.set(s.name, ev(s.from)); tick(); }  // the assign, then the while
          let count = 0n;
          for (;;) {
            tick();
            if (!(counted ? env.get(s.name) < ev(s.to) : ev(s.test))) break;
            if (count >= s.limit) throw new Halt(9);
            count++;
            const r = block(s.body);
            if (r !== undefined) return r;
            if (counted) { tick(); env.set(s.name, env.get(s.name) + 1n); }
          }
        }
      }
      return undefined;
    }
    for (const r of fn.requires) { tick(); if (!ev(r)) throw new Halt(HALT_REQUIRE); }
    for (const v of fn.locals) {
      if (v.size === undefined) { tick(); env.set(v.name, ev(v.init)); continue; }
      if (v.init.kind === "arrayInit") {
        const values = [];
        for (const item of v.init.items) { tick(); values.push(ev(item)); }
        arrays.set(v.name, values);
        continue;
      }
      for (let k = 3 * v.size + 3; k > 0; k--) tick();          // the for that fills the array
      arrays.set(v.name, new Array(v.size).fill(ev(v.init)));
    }
    return block(fn.body);
  }

  try {
    entry.params.forEach((v, k) => {
      tick();                                              // (assign wK (getword ...))
      if (k >= given.values.length) throw new Halt(4);
      if (v.type === FLOAT) return;
      if (wordInRange(v.type, "w") !== null) tick();       // (require ... 12)
      if (given.values[k] < TYPES[v.type].min || given.values[k] > TYPES[v.type].max) throw new Halt(HALT_ARGUMENT);
    });
    tick();                                                // (assign r (call ...))
    const value = call(entry, given.values || []);
    tick();                                                // (putword ...), or (require ... 14)
    if (streams.output !== undefined && (value < 0n || value > BigInt(streams.output))) throw new Halt(HALT_OUTPUT);
    tick();                                                // the return of main
    const result = { value, fuel: budget - fuel };
    if (streams.output !== undefined) result.output = output.slice(0, Number(value));
    return result;
  } catch (h) {
    if (!(h instanceof Halt)) throw h;
    return { halt: h.code, fuel: budget - fuel };
  }
}

// ---- compiled runs (through the WebAssembly target of this repository) -------------------------

let target = null;
function wasmTarget() {
  if (!target) {
    const here = path.dirname(fileURLToPath(import.meta.url));
    target = createRequire(import.meta.url)(path.join(here, "..", "wasm", "sh2-wasm-f64-strict.js"));
  }
  return target;
}

// Compiles the program once; the returned run(args) gives {value, fuel} or {halt, fuel} (and
// {output} with `effects output`).
export function load(ast, options = {}) {
  const tessera = toTessera(ast, options);
  const W = wasmTarget();
  const compiled = W.compile(tessera);
  let instance = W.instantiate(compiled);
  const entry = entryOf(ast);
  const writes = effectsOf(entry).output !== undefined;
  function run(args = []) {
    // A word carries a signed value of 64 bits or an unsigned one, not both: an argument that
    // would read as another number in the parameter's signedness is refused here with the code
    // the program gives every other argument outside its type.
    const given = inputOf(ast, args);
    if (given.halt) return { halt: given.halt };
    // An instance keeps its output area from run to run, and a program may count as output a
    // byte it did not write: each run of a program with `effects output` gets a new instance,
    // so that such a byte is 0 as it is in a native program.
    if (writes) instance = W.instantiate(compiled);
    const r = instance.run(given.input);
    const fuel = Number(r.used);
    if (r.halt) return { halt: r.halt, fuel };
    if (writes) return { value: BigInt(r.output.length), output: Uint8Array.from(r.output), fuel };
    if (r.output.length !== 8) throw new Error("the module wrote " + r.output.length + " bytes, not 8");
    const view = new DataView(r.output.buffer, r.output.byteOffset, 8);
    if (entry.type === FLOAT) return { value: view.getFloat64(0, true), fuel };
    const { signed, min, max } = TYPES[entry.type];
    const word = view.getBigUint64(0, true);
    const value = signed ? BigInt.asIntN(64, word) : word;
    if (value < min || value > max) throw new Error("the module returned " + value + ", outside " + entry.type);
    return { value, fuel };
  }
  return { tessera, compiled, run };
}

export function run(ast, args = [], options = {}) {
  return load(ast, options).run(args);
}

// A result as the command line prints it: the output bytes in decimal when the program writes
// its output, or else the value (an f64 with a point or an exponent, so that it reads as one).
export function show(result) {
  if (result.output) return Array.from(result.output).join(" ");
  if (typeof result.value !== "number") return result.value.toString();
  const s = Object.is(result.value, -0) ? "-0" : String(result.value);
  return /^-?[0-9]+$/.test(s) ? s + ".0" : s;
}

// ---- command line ------------------------------------------------------------------------------

const USAGE = `usage:
  node calima/calima.mjs compile FILE.calima [-o OUT.hlir] [--fuel N]   Tessera text (to stdout without -o)
  node calima/calima.mjs print FILE.calima                              canonical Calima text
  node calima/calima.mjs run FILE.calima [--fuel N] ARG...              compile, run on the WASM target
  node calima/calima.mjs eval FILE.calima [--fuel N] ARG...             reference evaluator
Arguments are decimal numbers: one per parameter, or the input bytes of a program with effects input.
Exit code: 0 a result, 2 a halt, 1 a refused source or a usage error.`;

function main(argv) {
  const [command, file, ...rest] = argv;
  if (!["compile", "print", "run", "eval"].includes(command) || !file) { console.error(USAGE); return 1; }
  const options = {};
  const args = [];
  let out = null;
  for (let k = 0; k < rest.length; k++) {
    if (rest[k] === "--fuel" && k + 1 < rest.length) options.fuel = Number(rest[++k]);
    else if (rest[k] === "-o" && k + 1 < rest.length && command === "compile") out = rest[++k];
    else if (/^-?([0-9]+(\.[0-9]+)?(e[-+]?[0-9]+)?|Infinity)$|^NaN$/.test(rest[k]) && (command === "run" || command === "eval")) args.push(rest[k]);
    else { console.error("unexpected argument " + rest[k] + "\n" + USAGE); return 1; }
  }
  let ast;
  try {
    ast = check(parse(fs.readFileSync(file, "utf8")));
    if (command === "print") { process.stdout.write(print(ast) + "\n"); return 0; }
    if (command === "compile") {
      const text = toTessera(ast, options);
      if (out) fs.writeFileSync(out, text); else process.stdout.write(text);
      return 0;
    }
    const result = command === "run" ? run(ast, args, options) : evaluate(ast, args, options);
    if (result.halt) { console.log("halt " + result.halt + " (" + (HALTS[result.halt] || "unknown") + ")"); return 2; }
    console.log(show(result));
    return 0;
  } catch (error) {
    if (error instanceof CalimaError) console.error(file + ":" + error.line + ":" + error.column + ": " + error.message);
    else console.error(error.message);
    return 1;
  }
}

const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
if (process.argv[1] && same(fileURLToPath(import.meta.url), process.argv[1]))
  process.exitCode = main(process.argv.slice(2));
