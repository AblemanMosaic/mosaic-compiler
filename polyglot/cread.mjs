// Mosaic Polyglot C reader (r010): a bounded subset of C11 read into the Polyglot typed model,
// MCIR encoding v1 (the 38-entry legend), with the implicit conversions made explicit as
// `coerce` nodes. The lowering to Tessera is polyglot/lower.mjs. What is admitted, refused and
// not claimed is stated in polyglot/README.md.
//
//   import {readC} from "./cread.mjs";  readC(text) -> MCIR object (throws Refusal)
//
// The MCIR object is {artifact_type, encoding_version, polyglot: {functions, globals, imports,
// legend}, mosaic: {...}}. `polyglot` holds encoding v1 nodes only; what encoding v1 has no
// place for here (loop bounds, record layouts, the module's fuel and stream sizes, initial
// values of tables) is under `mosaic`.

export const LEGEND = ["aggregate", "binary", "bind", "block", "branch", "break", "bytes", "case",
  "character", "choose", "coerce", "constant", "continue", "convert", "decimal", "declare",
  "default", "empty", "field", "for", "group", "index", "input", "integer", "invoke", "jump",
  "label", "procedure", "read", "repeat", "return", "size", "switch", "unary", "update",
  "visibility", "while", "zero"];
const OP = Object.fromEntries(LEGEND.map((name, k) => [name, k]));

export class Refusal extends Error {
  constructor(message, line, column) {
    super((line ? line + ":" + column + ": " : "") + message);
    this.name = "Refusal";
    this.reason = message;
    this.line = line;
    this.column = column;
  }
}

// The admitted scalar types: C spelling -> Tessera type. Widths are the same on Windows x64
// (LLP64) and Linux x64 (LP64) for every one of them.
export const SCALARS = {
  "int": "i32", "unsigned int": "u32", "unsigned char": "u8", "long long": "i64",
  "unsigned long long": "u64", "uint8_t": "u8", "uint32_t": "u32", "int32_t": "i32",
  "uint64_t": "u64", "int64_t": "i64", "size_t": "u64",
};
const STDINT = new Set(["uint8_t", "uint32_t", "int32_t", "uint64_t", "int64_t"]);
const REFUSED_TYPES = {
  "char": "plain char is refused: its signedness is implementation-defined; use unsigned char or uint8_t",
  "signed char": "signed char is refused: Tessera has no signed 8-bit type; use int",
  "short": "short is refused: Tessera has no 16-bit type; use int or uint32_t and mask",
  "unsigned short": "unsigned short is refused: Tessera has no 16-bit type; use uint32_t and mask",
  "long": "long is refused: it is 32 bits on Windows and 64 on Linux; use int, long long or int64_t",
  "unsigned long": "unsigned long is refused: it is 32 bits on Windows and 64 on Linux; use unsigned long long or uint64_t",
  "float": "float is refused: this front end admits integers only",
  "double": "double is refused: this front end admits integers only",
  "_Bool": "_Bool is refused: use int",
  "uint16_t": "uint16_t is refused: Tessera has no 16-bit type; use uint32_t and mask",
  "int16_t": "int16_t is refused: Tessera has no 16-bit type; use int",
  "int8_t": "int8_t is refused: Tessera has no signed 8-bit type; use int",
};
const WIDTH = {u8: 8, u32: 32, u64: 64, i32: 32, i64: 64};
const SIGNED = {u8: false, u32: false, u64: false, i32: true, i64: true};

// ---------------------------------------------------------------- tokens

const PUNCT = ["<<=", ">>=", "...", "->", "++", "--", "<<", ">>", "<=", ">=", "==", "!=", "&&", "||",
  "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "{", "}", "(", ")", "[", "]", ";", ",", ":", "?",
  "=", "<", ">", "+", "-", "*", "/", "%", "&", "|", "^", "~", "!", "."];
const KEYWORDS = new Set(["auto", "break", "case", "char", "const", "continue", "default", "do",
  "double", "else", "enum", "extern", "float", "for", "goto", "if", "inline", "int", "long",
  "register", "restrict", "return", "short", "signed", "sizeof", "static", "struct", "switch",
  "typedef", "union", "unsigned", "void", "volatile", "while", "_Bool", "_Alignas", "_Alignof",
  "_Atomic", "_Generic", "_Noreturn", "_Static_assert", "_Thread_local", "_Complex"]);
const HEADERS = new Set(["stdio.h", "stdint.h", "stddef.h"]);

function tokenize(text) {
  const tokens = [];
  const macros = new Map();
  const includes = new Set();
  const annotations = [];
  let pendingBound = null;
  let i = 0, line = 1, col = 1;
  const at = () => [line, col];
  const advance = (n) => {
    for (let k = 0; k < n; k++) {
      if (text[i] === "\n") { line++; col = 1; } else col++;
      i++;
    }
  };
  let lineStart = true;
  const push = (t) => {
    if (pendingBound) {
      if (!(t.k === "id" && (t.v === "for" || t.v === "while" || t.v === "do"))) throw new Refusal("a /* bound N */ comment must stand directly before for, while or do", pendingBound.line, pendingBound.col);
      t.bound = pendingBound.n;
      pendingBound = null;
    }
    if (t.k === "id" && macros.has(t.v)) {
      for (const m of macros.get(t.v)) tokens.push({...m, line: t.line, col: t.col});
      return;
    }
    tokens.push(t);
  };
  while (i < text.length) {
    const c = text[i];
    const code = text.charCodeAt(i);
    if (code > 126 || (code < 32 && c !== "\n" && c !== "\t" && c !== "\r")) throw new Refusal("character code " + code + " is refused: the source is printable ASCII", ...at());
    if (c === "\n") { advance(1); lineStart = true; continue; }
    if (c === " " || c === "\t" || c === "\r") { advance(1); continue; }
    if (c === "#" && lineStart) {
      const [l, cl] = at();
      let end = text.indexOf("\n", i);
      if (end < 0) end = text.length;
      const directive = text.slice(i, end).replace(/\r$/, "");
      if (/\\\s*$/.test(directive)) throw new Refusal("a preprocessing line continued with a backslash is refused", l, cl);
      let m;
      if ((m = /^#\s*include\s*<([a-z0-9_.]+)>\s*$/.exec(directive))) {
        if (!HEADERS.has(m[1])) throw new Refusal("#include <" + m[1] + "> is refused: the admitted headers are <stdio.h> (getchar, putchar, EOF), <stdint.h> and <stddef.h>", l, cl);
        includes.add(m[1]);
        if (m[1] === "stdio.h") macros.set("EOF", [{k: "p", v: "("}, {k: "p", v: "-"}, {k: "num", v: 1n, text: "1", suffix: ""}, {k: "p", v: ")"}]);
      } else if (/^#\s*define\s+[A-Za-z_][A-Za-z0-9_]*\(/.test(directive)) {
        throw new Refusal("a function-like macro is refused: write a function", l, cl);
      } else if ((m = /^#\s*define\s+([A-Za-z_][A-Za-z0-9_]*)(\s+(.*))?$/.exec(directive))) {
        const body = tokenize((m[3] || "").replace(/\/\/.*$/, "")).tokens;
        if (body.length === 0 || body.some((t) => t.k !== "num" && t.k !== "chr" && !(t.k === "p" && "()+-~*/%<<>>|&^".includes(t.v)) && !(t.k === "id" && macros.has(t.v)))) throw new Refusal("#define " + m[1] + " is refused: a macro is admitted only as a constant integer expression", l, cl);
        if (KEYWORDS.has(m[1])) throw new Refusal("#define of a keyword is refused", l, cl);
        macros.set(m[1], body);
      } else throw new Refusal("preprocessing directive refused: only #include of an admitted header and #define NAME CONSTANT are admitted (" + directive.split(/\s+/)[0] + ")", l, cl);
      advance(end - i);
      continue;
    }
    lineStart = false;
    if (c === "/" && text[i + 1] === "/") {
      let end = text.indexOf("\n", i);
      if (end < 0) end = text.length;
      advance(end - i);
      continue;
    }
    if (c === "/" && text[i + 1] === "*") {
      const [l, cl] = at();
      const end = text.indexOf("*/", i + 2);
      if (end < 0) throw new Refusal("unclosed comment", l, cl);
      const body = text.slice(i + 2, end);
      let m;
      if ((m = /^\s*bound\s+(\S+)\s*$/.exec(body))) {
        if (!/^[1-9][0-9]*$/.test(m[1]) || Number(m[1]) > 150000000) throw new Refusal("a loop bound is a whole number 1..150000000", l, cl);
        if (pendingBound) throw new Refusal("two bound comments before one loop", l, cl);
        pendingBound = {n: Number(m[1]), line: l, col: cl};
      } else if ((m = /^\s*mosaic:([\s\S]*)$/.exec(body))) annotations.push({text: m[1], line: l, col: cl});
      else if (/^\s*bound\b/.test(body)) throw new Refusal("a bound comment is /* bound N */", l, cl);
      advance(end + 2 - i);
      continue;
    }
    const [l, cl] = at();
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(i, i + 256));
      advance(m[0].length);
      push({k: "id", v: m[0], line: l, col: cl});
      continue;
    }
    if (/[0-9]/.test(c)) {
      const m = /^[0-9A-Za-z_.]+/.exec(text.slice(i, i + 128));
      advance(m[0].length);
      push(integerLiteral(m[0], l, cl));
      continue;
    }
    if (c === "'") {
      const m = /^'(\\x[0-9A-Fa-f]{1,2}|\\[0-7]{1,3}|\\[nrt0\\'"abfv?]|[^\\'\n])'/.exec(text.slice(i, i + 8));
      if (!m) throw new Refusal("character literal refused: one character or a simple escape", l, cl);
      const body = m[1];
      let v;
      if (body[0] !== "\\") v = body.charCodeAt(0);
      else if (body[1] === "x") v = parseInt(body.slice(2), 16);
      else if (/[0-7]/.test(body[1])) v = parseInt(body.slice(1), 8);
      else v = {n: 10, r: 13, t: 9, "0": 0, "\\": 92, "'": 39, '"': 34, a: 7, b: 8, f: 12, v: 11, "?": 63}[body[1]];
      if (v > 127) throw new Refusal("a character literal above 127 is refused: its value depends on the signedness of char", l, cl);
      advance(m[0].length);
      push({k: "chr", v, line: l, col: cl});
      continue;
    }
    if (c === '"') throw new Refusal("string literals are refused: write the bytes with putchar or a const uint8_t table", l, cl);
    const p = PUNCT.find((q) => text.startsWith(q, i));
    if (!p) throw new Refusal("character '" + c + "' is refused here", l, cl);
    advance(p.length);
    push({k: "p", v: p, line: l, col: cl});
  }
  if (pendingBound) throw new Refusal("a /* bound N */ comment must stand directly before for, while or do", pendingBound.line, pendingBound.col);
  return {tokens, includes, annotations};
}

function integerLiteral(s, line, col) {
  const m = /^(0[xX][0-9A-Fa-f]+|0[0-7]*|[1-9][0-9]*)([uU]?(ll|LL)?|(ll|LL)[uU])$/.exec(s);
  if (!m) {
    if (/[.eEpP]/.test(s) && !/^0[xX]/.test(s)) throw new Refusal("floating literal " + s + " is refused: this front end admits integers only", line, col);
    if (/^[0-9A-Fa-fxX]+[lL]$/.test(s) || /[uU][lL]$|[lL][uU]$/.test(s)) throw new Refusal("integer suffix in " + s + " is refused: long is 32 bits on Windows and 64 on Linux; use LL or ULL", line, col);
    throw new Refusal("integer literal " + s + " is refused", line, col);
  }
  const digits = m[1];
  const v = /^0[xX]/.test(digits) ? BigInt(digits) : digits.length > 1 && digits[0] === "0" ? BigInt("0o" + digits.slice(1)) : BigInt(digits);
  return {k: "num", v, text: s, suffix: m[2].toLowerCase(), decimal: !/^0/.test(digits) || digits === "0", line, col};
}

// ---------------------------------------------------------------- types

const INT = {k: "s", name: "int", t: "i32"};
const scalar = (name) => ({k: "s", name, t: SCALARS[name]});
export function sortOf(ty) {
  if (ty.k === "s") return ty.name;
  if (ty.k === "v") return "void";
  if (ty.k === "r") return "struct " + ty.name;
  if (ty.k === "a") {
    let base = ty, dims = "";
    while (base.k === "a") { dims += "[" + base.n + "]"; base = base.of; }
    return (ty.c ? "const " : "") + sortOf(base) + dims;
  }
  if (ty.k === "p") return (ty.c ? "const " : "") + sortOf(ty.to) + " *";
  if (ty.k === "f") return sortOf(ty.ret) + " (" + (ty.params.length ? ty.params.map((p) => sortOf(p.ty)).join(", ") : "void") + ")";
  throw new Error("sort of " + JSON.stringify(ty));
}
const fnPointerSort = (ty) => sortOf(ty.ret) + " (*)(" + (ty.params.length ? ty.params.map((p) => sortOf(p.ty)).join(", ") : "void") + ")";
const isScalar = (ty) => ty && ty.k === "s";
const sameTessera = (a, b) => a.t === b.t;
const promote = (ty) => (ty.t === "u8" ? INT : ty);
function arith(a, b) {
  a = promote(a); b = promote(b);
  if (a.t === b.t) return a;
  const sa = SIGNED[a.t], sb = SIGNED[b.t];
  if (sa === sb) return WIDTH[a.t] >= WIDTH[b.t] ? a : b;
  const [u, s] = sa ? [b, a] : [a, b];
  return WIDTH[u.t] >= WIDTH[s.t] ? u : s;
}
const integerType = (ty) => ty && ty.k === "s";

// ---------------------------------------------------------------- MCIR nodes

const node = (op, fields, args = []) => ({args, ...fields, op: OP[op]});
// In-memory provenance only: encoding v1 and its canonical JSON stay unchanged.
export const C_ORIGIN = Symbol("C source origin");
const located = (n, source, precision = "statement") => {
  const origins = n[C_ORIGIN] || (n[C_ORIGIN] = {});
  origins[precision] = {sourceLine: source.line, sourceColumn: source.col, precision};
  return n;
};
export function stringify(value) {
  if (Array.isArray(value)) return "[" + value.map(stringify).join(",") + "]";
  if (value && typeof value === "object") return "{" + Object.keys(value).sort().filter((k) => value[k] !== undefined).map((k) => JSON.stringify(k) + ":" + stringify(value[k])).join(",") + "}";
  return JSON.stringify(value);
}

// ---------------------------------------------------------------- parser

class Parser {
  constructor(tokens) { this.t = tokens; this.i = 0; this.enums = new Map(); this.structs = new Map(); }
  peek(k = 0) { return this.t[this.i + k]; }
  fail(message, tok = this.peek()) { throw new Refusal(message, tok ? tok.line : 0, tok ? tok.col : 0); }
  is(v, k = 0) { const t = this.peek(k); return t && (t.k === "p" || t.k === "id") && t.v === v; }
  eat(v) { if (this.is(v)) return this.t[this.i++]; return null; }
  expect(v) { const t = this.eat(v); if (!t) this.fail("expected '" + v + "'" + (this.peek() ? ", found '" + (this.peek().text || this.peek().v) + "'" : " at the end")); return t; }
  ident() {
    const t = this.peek();
    if (!t || t.k !== "id" || KEYWORDS.has(t.v)) this.fail("expected a name");
    this.i++;
    return t;
  }
  startsType() {
    const t = this.peek();
    if (!t || t.k !== "id") return false;
    return ["const", "unsigned", "signed", "int", "char", "long", "short", "void", "struct", "static", "float", "double", "_Bool", "volatile", "enum", "typedef", "extern", "union"].includes(t.v) || SCALARS[t.v] !== undefined || REFUSED_TYPES[t.v] !== undefined;
  }
  // [static] [const] specifiers -> {ty, isStatic, isConst}
  specifiers() {
    const first = this.peek();
    let isStatic = false, isConst = false;
    const words = [];
    let structName = null;
    for (;;) {
      const t = this.peek();
      if (!t || t.k !== "id") break;
      if (t.v === "static") { isStatic = true; this.i++; continue; }
      if (t.v === "const") { isConst = true; this.i++; continue; }
      if (t.v === "typedef") this.fail("typedef is refused: write struct NAME, or the admitted type itself");
      if (t.v === "extern") this.fail("extern is refused: the program is one translation unit");
      if (t.v === "volatile") this.fail("volatile is refused");
      if (t.v === "union") this.fail("union is refused: one layout rule, a record of cells, is what Tessera has");
      if (t.v === "enum" && !(this.is("{", 1) || this.is("{", 2))) this.fail("a variable of enum type is refused: declare it int (enum constants are admitted)");
      if (t.v === "struct") {
        if (words.length || structName) this.fail("bad type");
        this.i++;
        structName = this.ident().v;
        if (this.is("{")) this.structBody(structName);
        continue;
      }
      if (["unsigned", "signed", "int", "char", "long", "short", "void", "float", "double", "_Bool"].includes(t.v) || SCALARS[t.v] !== undefined || REFUSED_TYPES[t.v] !== undefined) {
        if (SCALARS[t.v] !== undefined && STDINT.has(t.v)) this.needs = (this.needs || new Set()).add("stdint.h");
        if (t.v === "size_t") this.needs = (this.needs || new Set()).add("size_t");
        words.push(t.v); this.i++; continue;
      }
      break;
    }
    if (structName) {
      if (words.length) this.fail("bad type", first);
      if (!this.structs.has(structName)) this.fail("struct " + structName + " is not defined before its use", first);
      return {ty: {k: "r", name: structName}, isStatic, isConst};
    }
    if (!words.length) this.fail("expected a type", first);
    let name = words.join(" ");
    const canon = {"unsigned": "unsigned int", "signed": "int", "signed int": "int", "unsigned int": "unsigned int",
      "long int": "long", "unsigned long int": "unsigned long", "long long int": "long long", "signed long long": "long long",
      "signed long long int": "long long", "unsigned long long int": "unsigned long long", "short int": "short",
      "unsigned short int": "unsigned short", "signed short": "short", "signed long": "long", "long unsigned int": "unsigned long",
      "int unsigned": "unsigned int"};
    name = canon[name] || name;
    if (name === "void") return {ty: {k: "v"}, isStatic, isConst};
    if (REFUSED_TYPES[name]) this.fail(REFUSED_TYPES[name], first);
    if (!SCALARS[name]) this.fail("type '" + name + "' is refused", first);
    return {ty: scalar(name), isStatic, isConst};
  }
  structBody(name) {
    if (this.structs.has(name)) this.fail("struct " + name + " is defined twice");
    this.expect("{");
    const fields = [];
    while (!this.eat("}")) {
      const {ty, isConst} = this.specifiers();
      if (isConst) this.fail("a const field is refused");
      if (!isScalar(ty)) this.fail("a struct field is a scalar or an array of scalars: nested records are refused (Tessera has none; write the inner fields flat)");
      do {
        const nameTok = this.ident();
        let fty = ty;
        if (this.eat("[")) {
          const n = this.constant();
          this.expect("]");
          if (n < 1n || n > 65536n) this.fail("an array field has 1..65536 elements", nameTok);
          if (this.is("[")) this.fail("a two-dimensional array field is refused");
          fty = {k: "a", of: ty, n: Number(n)};
        }
        if (fields.some((f) => f.name === nameTok.v)) this.fail("field " + nameTok.v + " twice", nameTok);
        fields.push({name: nameTok.v, ty: fty});
      } while (this.eat(","));
      this.expect(";");
    }
    if (!fields.length) this.fail("an empty struct is refused");
    this.structs.set(name, fields);
  }
  enumBody() {
    this.expect("enum");
    if (this.peek().k === "id" && !this.is("{")) this.ident();
    this.expect("{");
    let next = 0n;
    while (!this.eat("}")) {
      const n = this.ident();
      if (this.eat("=")) next = this.constant();
      if (next < -2147483648n || next > 2147483647n) this.fail("an enum constant must fit int", n);
      if (this.enums.has(n.v)) this.fail("enum constant " + n.v + " twice", n);
      this.enums.set(n.v, next);
      next++;
      if (!this.eat(",")) { this.expect("}"); break; }
    }
    this.expect(";");
  }
  // integer constant expression, evaluated here (array sizes, case labels, enum values)
  constant() {
    const tok = this.peek();
    const e = this.conditional();
    const v = constValue(e, this.enums);
    if (v === null) this.fail("a constant integer expression is needed here", tok);
    return v;
  }
  program() {
    const items = [];
    while (this.peek()) {
      if (this.is("enum") && (this.is("{", 1) || this.is("{", 2))) { this.enumBody(); continue; }
      const first = this.peek();
      const spec = this.specifiers();
      if (this.eat(";")) { if (spec.ty.k !== "r") this.fail("a declaration without a name", first); continue; }
      const nameTok = this.ident();
      if (this.is("(")) { items.push(this.functionRest(spec, nameTok)); continue; }
      let nt = nameTok;
      for (;;) {
        items.push(this.variableRest(spec, nt, true));
        if (!this.eat(",")) break;
        nt = this.ident();
        if (this.is("(")) this.fail("a function in a declaration list is refused", nt);
      }
      this.expect(";");
    }
    return items;
  }
  variableRest(spec, nameTok, global) {
    let ty = spec.ty;
    if (ty.k === "v") this.fail("a void variable", nameTok);
    const dims = [];
    while (this.eat("[")) {
      if (this.is("]")) this.fail("an array needs its size", nameTok);
      const n = this.constant();
      this.expect("]");
      if (n < 1n || n > 16777216n) this.fail("an array has 1..16777216 elements", nameTok);
      dims.push(Number(n));
    }
    if (dims.length > 2) this.fail("arrays of more than two dimensions are refused", nameTok);
    for (let k = dims.length - 1; k >= 0; k--) ty = {k: "a", of: ty, n: dims[k]};
    if (ty.k === "a" && spec.isConst) ty.c = true;
    let init = null;
    if (this.eat("=")) {
      if (this.is("{")) init = this.initList();
      else init = this.assignment();
    }
    return {d: "var", name: nameTok.v, ty, init, isConst: spec.isConst, isStatic: spec.isStatic, global, line: nameTok.line, col: nameTok.col};
  }
  initList() {
    const open = this.expect("{");
    const items = [];
    while (!this.eat("}")) {
      items.push(this.is("{") ? this.initList() : this.assignment());
      if (!this.eat(",")) { this.expect("}"); break; }
    }
    return {e: "list", items, line: open.line, col: open.col};
  }
  functionRest(spec, nameTok) {
    this.expect("(");
    const params = [];
    if (this.is("void") && this.is(")", 1)) { this.i++; }
    else if (this.is(")")) this.fail("write (void) for a function without parameters: an empty list is an old-style declaration", nameTok);
    else {
      do {
        if (this.is("...")) this.fail("variadic functions are refused");
        const pspec = this.specifiers();
        let ty = pspec.ty;
        if (ty.k === "v") this.fail("a void parameter");
        let pointer = false;
        if (this.eat("*")) pointer = true;
        if (this.is("*")) this.fail("pointers to pointers are refused");
        if (this.is("const")) this.fail("a const pointer parameter is refused: write const before the type");
        const pn = this.ident();
        if (this.eat("[")) {
          if (pointer) this.fail("an array of pointers is refused", pn);
          if (!this.is("]")) this.constant();
          this.expect("]");
          if (this.is("[")) this.fail("a two-dimensional array parameter is refused: pass a one-dimensional array or a struct array", pn);
          pointer = true;
        }
        if (pointer) ty = {k: "p", to: ty, c: pspec.isConst};
        else if (pspec.isConst) ty = {...ty};
        params.push({name: pn.v, ty, line: pn.line, col: pn.col});
      } while (this.eat(","));
    }
    this.expect(")");
    const fty = {k: "f", ret: spec.ty, params};
    if (spec.ty.k === "r") this.fail("a function returning a struct is refused", nameTok);
    if (this.eat(";")) return {d: "proto", name: nameTok.v, ty: fty, line: nameTok.line, col: nameTok.col};
    const body = this.block();
    return {d: "fn", name: nameTok.v, ty: fty, body, isStatic: spec.isStatic, line: nameTok.line, col: nameTok.col};
  }
  block() {
    const open = this.expect("{");
    const items = [];
    while (!this.eat("}")) {
      if (!this.peek()) this.fail("unclosed block", open);
      items.push(this.statement());
    }
    return {s: "block", items, line: open.line, col: open.col};
  }
  declaration() {
    const first = this.peek();
    const spec = this.specifiers();
    if (spec.isStatic) this.fail("a static local is refused: declare it at file level", first);
    if (spec.ty.k === "r") this.fail("a local struct variable is refused: declare it at file level (records live in arenas)", first);
    const decls = [];
    do {
      const n = this.ident();
      decls.push(this.variableRest(spec, n, false));
    } while (this.eat(","));
    this.expect(";");
    return {s: "decl", decls, line: first.line, col: first.col};
  }
  statement() {
    const t = this.peek();
    const at = {line: t.line, col: t.col};
    if (t.k === "id") {
      switch (t.v) {
        case "if": {
          this.i++; this.expect("(");
          const c = this.expression(); this.expect(")");
          const then = this.statement();
          const other = this.eat("else") ? this.statement() : null;
          return {s: "if", c, then, other, ...at};
        }
        case "while": {
          this.i++; this.expect("(");
          const c = this.expression(); this.expect(")");
          return {s: "while", c, body: this.statement(), bound: t.bound, ...at};
        }
        case "do": {
          this.i++;
          const body = this.statement();
          this.expect("while"); this.expect("(");
          const c = this.expression(); this.expect(")"); this.expect(";");
          return {s: "do", c, body, bound: t.bound, ...at};
        }
        case "for": {
          this.i++; this.expect("(");
          let init = null;
          if (this.eat(";")) init = null;
          else if (this.startsType()) init = this.declaration();
          else { init = {s: "expr", e: this.expression(), ...at}; this.expect(";"); }
          const c = this.is(";") ? null : this.expression();
          this.expect(";");
          const post = this.is(")") ? null : this.expression();
          this.expect(")");
          return {s: "for", init, c, post, body: this.statement(), bound: t.bound, ...at};
        }
        case "break": this.i++; this.expect(";"); return {s: "break", ...at};
        case "continue": this.i++; this.expect(";"); return {s: "continue", ...at};
        case "return": {
          this.i++;
          const e = this.is(";") ? null : this.expression();
          this.expect(";");
          return {s: "return", e, ...at};
        }
        case "switch": {
          this.i++; this.expect("(");
          const c = this.expression(); this.expect(")");
          if (!this.is("{")) this.fail("the body of a switch is a block");
          return {s: "switch", c, body: this.block(), ...at};
        }
        case "case": {
          this.i++;
          const v = this.constant();
          this.expect(":");
          return {s: "case", v, stmt: this.is("}") ? this.fail("a case label needs a statement after it") : this.statement(), ...at};
        }
        case "default": {
          this.i++; this.expect(":");
          return {s: "default", stmt: this.is("}") ? this.fail("a default label needs a statement after it") : this.statement(), ...at};
        }
        case "goto": this.fail("goto is refused: use loops with break and continue");
        case "else": this.fail("else without if");
      }
      if (this.peek(1) && this.peek(1).k === "p" && this.peek(1).v === ":" && !KEYWORDS.has(t.v)) this.fail("labels are refused (there is no goto)");
      if (this.startsType()) return this.declaration();
    }
    if (this.is("{")) return this.block();
    if (this.eat(";")) return {s: "empty", ...at};
    const e = this.expression();
    this.expect(";");
    return {s: "expr", e, ...at};
  }
  // expressions
  expression() {
    const e = this.assignment();
    if (this.is(",")) this.fail("the comma operator is refused");
    return e;
  }
  assignment() {
    const left = this.conditional();
    const t = this.peek();
    if (t && t.k === "p" && ["=", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<=", ">>="].includes(t.v)) {
      this.i++;
      return {e: "assign", op: t.v, l: left, r: this.assignment(), line: t.line, col: t.col};
    }
    return left;
  }
  conditional() {
    const c = this.binary(0);
    const t = this.peek();
    if (t && t.k === "p" && t.v === "?") {
      this.i++;
      const a = this.expression();
      this.expect(":");
      const b = this.conditional();
      return {e: "cond", c, a, b, line: t.line, col: t.col};
    }
    return c;
  }
  binary(level) {
    const LEVELS = [["||"], ["&&"], ["|"], ["^"], ["&"], ["==", "!="], ["<", ">", "<=", ">="], ["<<", ">>"], ["+", "-"], ["*", "/", "%"]];
    if (level === LEVELS.length) return this.unary();
    let left = this.binary(level + 1);
    for (;;) {
      const t = this.peek();
      if (!t || t.k !== "p" || !LEVELS[level].includes(t.v)) return left;
      this.i++;
      left = {e: "bin", op: t.v, l: left, r: this.binary(level + 1), line: t.line, col: t.col};
    }
  }
  unary() {
    const t = this.peek();
    if (!t) this.fail("expression expected at the end");
    if (t.k === "p" && ["-", "+", "!", "~", "++", "--"].includes(t.v)) {
      this.i++;
      return {e: "un", op: t.v, x: this.unary(), post: false, line: t.line, col: t.col};
    }
    if (t.k === "p" && t.v === "&") this.fail("the address-of operator is refused: there are no pointers");
    if (t.k === "p" && t.v === "*") this.fail("dereference is refused: index an array instead");
    if (t.k === "id" && t.v === "sizeof") this.fail("sizeof is refused: write the size");
    if (t.k === "p" && t.v === "(" && this.peek(1) && this.peek(1).k === "id" && (["const", "unsigned", "signed", "int", "char", "long", "short", "void", "struct", "float", "double", "_Bool"].includes(this.peek(1).v) || SCALARS[this.peek(1).v] || REFUSED_TYPES[this.peek(1).v])) {
      this.i++;
      const spec = this.specifiers();
      if (this.is("*")) this.fail("a cast to a pointer is refused");
      this.expect(")");
      return {e: "cast", ty: spec.ty, x: this.unary(), line: t.line, col: t.col};
    }
    return this.postfix();
  }
  postfix() {
    let x = this.primary();
    for (;;) {
      const t = this.peek();
      if (!t || t.k !== "p") return x;
      if (t.v === "[") { this.i++; const i = this.expression(); this.expect("]"); x = {e: "index", a: x, i, line: t.line, col: t.col}; continue; }
      if (t.v === ".") { this.i++; const n = this.ident(); x = {e: "member", x, name: n.v, line: n.line, col: n.col}; continue; }
      if (t.v === "->") this.fail("-> is refused: there are no pointers");
      if (t.v === "++" || t.v === "--") { this.i++; x = {e: "un", op: t.v, x, post: true, line: t.line, col: t.col}; continue; }
      if (t.v === "(") {
        if (x.e !== "id") this.fail("only a function name may be called");
        this.i++;
        const args = [];
        if (!this.eat(")")) {
          do args.push(this.assignment()); while (this.eat(","));
          this.expect(")");
        }
        x = {e: "call", name: x.name, args, line: x.line, col: x.col};
        continue;
      }
      return x;
    }
  }
  primary() {
    const t = this.peek();
    if (!t) this.fail("expression expected at the end");
    if (t.k === "num") { this.i++; return {e: "num", v: t.v, suffix: t.suffix, decimal: t.decimal, text: t.text, line: t.line, col: t.col}; }
    if (t.k === "chr") { this.i++; return {e: "chr", v: t.v, line: t.line, col: t.col}; }
    if (t.k === "p" && t.v === "(") { this.i++; const x = this.expression(); this.expect(")"); return {e: "paren", x, line: t.line, col: t.col}; }
    if (t.k === "id" && !KEYWORDS.has(t.v)) {
      this.i++;
      if (t.v === "NULL") this.fail("NULL is refused: there are no pointers", t);
      if (this.enums.has(t.v)) return {e: "enum", name: t.v, v: this.enums.get(t.v), line: t.line, col: t.col};
      return {e: "id", name: t.v, line: t.line, col: t.col};
    }
    this.fail("expression expected, found '" + (t.text || t.v) + "'");
  }
}

function constValue(e, enums) {
  const v = (x) => constValue(x, enums);
  switch (e.e) {
    case "num": return e.v;
    case "chr": return BigInt(e.v);
    case "enum": return e.v;
    case "paren": return v(e.x);
    case "un": {
      if (e.post) return null;
      const x = v(e.x);
      if (x === null) return null;
      return e.op === "-" ? -x : e.op === "+" ? x : e.op === "~" ? ~x : e.op === "!" ? (x ? 0n : 1n) : null;
    }
    case "bin": {
      const a = v(e.l), b = v(e.r);
      if (a === null || b === null) return null;
      switch (e.op) {
        case "+": return a + b; case "-": return a - b; case "*": return a * b;
        case "/": return b ? a / b : null; case "%": return b ? a % b : null;
        case "<<": return b >= 0n && b < 64n ? a << b : null; case ">>": return b >= 0n && b < 64n ? a >> b : null;
        case "&": return a & b; case "|": return a | b; case "^": return a ^ b;
      }
      return null;
    }
  }
  return null;
}

// ---------------------------------------------------------------- checker: AST -> MCIR

const BUILTINS = {
  getchar: {k: "f", ret: INT, params: []},
  putchar: {k: "f", ret: INT, params: [{name: "c", ty: INT}]},
};

class Checker {
  constructor(parser, includes, annotations) {
    this.p = parser;
    this.includes = includes;
    this.globals = new Map();     // name -> {ty, isConst}
    this.functions = new Map();   // name -> {ty, defined}
    this.mosaic = {bounds: {}, records: {}, init: {}};
    this.annotations = annotations;
  }
  fail(message, at) { throw new Refusal(message, at ? at.line : 0, at ? at.col : 0); }
  lookup(name) {
    for (let k = this.scopes.length - 1; k >= 0; k--) if (this.scopes[k].has(name)) return this.scopes[k].get(name);
    if (this.globals.has(name)) return {...this.globals.get(name), global: true};
    return null;
  }
  declareLocal(name, info, at) {
    const top = this.scopes[this.scopes.length - 1];
    if (top.has(name)) this.fail(name + " is declared twice in one scope", at);
    if (this.functions.has(name) || BUILTINS[name] && this.includes.has("stdio.h")) this.fail(name + " is also a function: rename the variable", at);
    top.set(name, info);
  }
  // r: {n: node, ty, lv, isConst, region}
  rvalue(r, at) {
    if (r.ty.k === "a") return {n: node("coerce", {castKind: "ArrayToPointerDecay", sort: sortOf({k: "p", to: r.ty.of, c: r.ty.c})}, [r.n]), ty: {k: "p", to: r.ty.of, c: r.ty.c}, decayed: r};
    if (r.ty.k === "r") this.fail("a struct is not a value here: only whole-record assignment a[i] = b[j] is admitted", at);
    if (r.lv) return {n: node("coerce", {castKind: "LValueToRValue", sort: sortOf(r.ty)}, [r.n]), ty: r.ty, from: r};
    return r;
  }
  scalarValue(e) {
    const r = this.rvalue(this.expr(e), e);
    if (!isScalar(r.ty)) this.fail("an integer value is needed here (an array is not a value)", e);
    return r;
  }
  convert(r, ty) {
    if (!isScalar(r.ty) || !isScalar(ty)) throw new Error("convert");
    if (sameTessera(r.ty, ty)) return r;
    return {n: node("coerce", {castKind: "IntegralCast", sort: sortOf(ty)}, [r.n]), ty};
  }
  literal(e) {
    const v = e.v;
    const s = e.suffix;
    const fits = (name) => {
      const t = SCALARS[name];
      const lo = SIGNED[t] ? -(1n << BigInt(WIDTH[t] - 1)) : 0n;
      const hi = SIGNED[t] ? (1n << BigInt(WIDTH[t] - 1)) - 1n : (1n << BigInt(WIDTH[t])) - 1n;
      return v >= lo && v <= hi;
    };
    let order;
    if (s === "") order = e.decimal ? ["int", "long long"] : ["int", "unsigned int", "long long", "unsigned long long"];
    else if (s === "u") order = ["unsigned int", "unsigned long long"];
    else if (s === "ll") order = e.decimal ? ["long long"] : ["long long", "unsigned long long"];
    else order = ["unsigned long long"];
    const name = order.find(fits);
    if (!name) this.fail("integer literal " + e.text + " does not fit any admitted type", e);
    return {n: node("integer", {sort: name, value: v.toString()}), ty: scalar(name)};
  }
  expr(e) {
    const result = this.exprRaw(e);
    return {...result, n: located(result.n, e, "expression")};
  }
  exprRaw(e) {
    switch (e.e) {
      case "num": return this.literal(e);
      case "chr": return {n: node("character", {sort: "int", value: e.v}), ty: INT};
      case "enum": return {n: node("integer", {sort: "int", value: e.v.toString()}), ty: INT};
      case "paren": {
        const x = this.expr(e.x);
        return {...x, n: node("group", {sort: sortOf(x.ty)}, [x.n])};
      }
      case "id": {
        const info = this.lookup(e.name);
        if (!info) {
          if (this.functions.has(e.name) || BUILTINS[e.name]) this.fail(e.name + " is a function: it may only be called", e);
          this.fail(e.name + " is not declared", e);
        }
        if (info.global) this.uses.add(e.name);
        return {n: node("read", {sort: sortOf(info.ty), symbol: e.name}), ty: info.ty, lv: true, isConst: info.isConst || (info.ty.k === "a" && info.ty.c) || (info.ty.k === "p" && info.ty.c), name: e.name};
      }
      case "index": {
        const base = this.expr(e.a);
        if (base.ty.k !== "a" && base.ty.k !== "p") this.fail("only an array may be indexed", e);
        const b = this.rvalue(base, e);
        const idx = this.scalarValue(e.i);
        const elem = base.ty.k === "a" ? base.ty.of : base.ty.to;
        const isConst = base.isConst || (base.ty.k === "a" && base.ty.c) || (base.ty.k === "p" && base.ty.c);
        return {n: node("index", {sort: sortOf(elem)}, [b.n, idx.n]), ty: elem.k === "a" ? {...elem, c: isConst || elem.c} : elem, lv: true, isConst};
      }
      case "member": {
        const x = this.expr(e.x);
        if (x.ty.k !== "r") this.fail("a member access needs a struct", e);
        const f = this.p.structs.get(x.ty.name).find((q) => q.name === e.name);
        if (!f) this.fail("struct " + x.ty.name + " has no field " + e.name, e);
        return {n: node("field", {isArrow: false, name: e.name, sort: sortOf(f.ty)}, [x.n]), ty: f.ty, lv: true, isConst: x.isConst};
      }
      case "call": return this.call(e);
      case "cast": {
        if (!isScalar(e.ty)) this.fail("a cast to a non-integer type is refused", e);
        const x = this.scalarValue(e.x);
        return {n: node("convert", {castKind: sameTessera(x.ty, e.ty) ? "NoOp" : "IntegralCast", sort: sortOf(e.ty)}, [x.n]), ty: e.ty};
      }
      case "un": return this.unaryExpr(e);
      case "bin": return this.binaryExpr(e);
      case "assign": return this.assignExpr(e);
      case "cond": {
        const c = this.scalarValue(e.c);
        const a = this.scalarValue(e.a), b = this.scalarValue(e.b);
        const ty = arith(a.ty, b.ty);
        return {n: node("choose", {sort: sortOf(ty)}, [c.n, this.convert(a, ty).n, this.convert(b, ty).n]), ty};
      }
      case "list": this.fail("an initializer list is admitted only to initialise an array", e);
    }
    throw new Error("expr " + e.e);
  }
  lvalueTarget(e) {
    const x = this.expr(e);
    if (!x.lv) this.fail("the left side of an assignment must be a variable, an array element or a field", e);
    if (x.ty.k === "a") this.fail("an array cannot be assigned: assign its elements", e);
    if (x.ty.k === "p") this.fail("an array parameter cannot be assigned", e);
    if (x.isConst) this.fail("assignment to something declared const", e);
    if (x.ty.k === "s" && x.name && this.lookup(x.name) && this.lookup(x.name).isConst) this.fail("assignment to a const variable", e);
    return x;
  }
  unaryExpr(e) {
    if (e.op === "++" || e.op === "--") {
      const x = this.lvalueTarget(e.x);
      if (!isScalar(x.ty)) this.fail(e.op + " needs an integer variable", e);
      this.writes = true;
      return {n: node("unary", {isPostfix: e.post, opcode: e.op, sort: sortOf(x.ty)}, [x.n]), ty: x.ty};
    }
    const x = this.scalarValue(e.x);
    if (e.op === "!") return {n: node("unary", {isPostfix: false, opcode: "!", sort: "int"}, [x.n]), ty: INT};
    const ty = promote(x.ty);
    return {n: node("unary", {isPostfix: false, opcode: e.op, sort: sortOf(ty)}, [this.convert(x, ty).n]), ty};
  }
  binaryExpr(e) {
    const l = this.scalarValue(e.l), r = this.scalarValue(e.r);
    if (e.op === "&&" || e.op === "||") return {n: node("binary", {opcode: e.op, sort: "int"}, [l.n, r.n]), ty: INT};
    if (["<<", ">>"].includes(e.op)) {
      const lt = promote(l.ty), rt = promote(r.ty);
      return {n: node("binary", {opcode: e.op, sort: sortOf(lt)}, [this.convert(l, lt).n, this.convert(r, rt).n]), ty: lt};
    }
    const ty = arith(l.ty, r.ty);
    const relational = ["<", ">", "<=", ">=", "==", "!="].includes(e.op);
    return {n: node("binary", {opcode: e.op, sort: relational ? "int" : sortOf(ty)}, [this.convert(l, ty).n, this.convert(r, ty).n]), ty: relational ? INT : ty};
  }
  assignExpr(e) {
    const x = this.lvalueTarget(e.l);
    this.writes = true;
    if (x.ty.k === "r") {
      if (e.op !== "=") this.fail("only = is admitted on a struct", e);
      const y = this.expr(e.r);
      if (y.ty.k !== "r" || y.ty.name !== x.ty.name) this.fail("a struct is assigned only from a struct of the same type", e);
      if (!y.lv) this.fail("a struct is assigned only from a struct variable or an element of a struct array", e);
      const rv = {n: node("coerce", {castKind: "LValueToRValue", sort: sortOf(y.ty)}, [y.n]), ty: y.ty};
      return {n: node("binary", {opcode: "=", sort: sortOf(x.ty)}, [x.n, rv.n]), ty: x.ty};
    }
    if (e.op === "=") {
      const y = this.scalarValue(e.r);
      return {n: node("binary", {opcode: "=", sort: sortOf(x.ty)}, [x.n, this.convert(y, x.ty).n]), ty: x.ty};
    }
    const y = this.scalarValue(e.r);
    const op = e.op.slice(0, -1);
    const ct = op === "<<" || op === ">>" ? promote(y.ty) : arith(x.ty, y.ty);
    return {n: node("update", {opcode: e.op, sort: sortOf(x.ty)}, [x.n, this.convert(y, ct).n]), ty: x.ty};
  }
  call(e) {
    let fty, builtin = false;
    if (this.functions.has(e.name)) fty = this.functions.get(e.name).ty;
    else if (BUILTINS[e.name]) {
      if (!this.includes.has("stdio.h")) this.fail(e.name + " needs #include <stdio.h>", e);
      fty = BUILTINS[e.name]; builtin = true;
      this.builtins.add(e.name);
    } else if (this.lookup(e.name)) this.fail(e.name + " is a variable, not a function", e);
    else this.fail("function " + e.name + " is not declared before its use (only getchar and putchar come from <stdio.h>)", e);
    if (e.args.length !== fty.params.length) this.fail(e.name + " takes " + fty.params.length + " argument(s), given " + e.args.length, e);
    this.calls.add(e.name);
    const callee = node("coerce", {castKind: "FunctionToPointerDecay", sort: fnPointerSort(fty)}, [node("read", {sort: sortOf(fty), symbol: e.name})]);
    const args = e.args.map((a, k) => {
      const p = fty.params[k];
      if (p.ty.k === "p") {
        const x = this.expr(a);
        if (x.ty.k !== "a" && x.ty.k !== "p") this.fail("argument " + (k + 1) + " of " + e.name + " must be an array", a);
        const elemOf = x.ty.k === "a" ? x.ty.of : x.ty.to;
        if (elemOf.k === "a") this.fail("a two-dimensional array cannot be passed", a);
        if (sortOf(elemOf) !== sortOf(p.ty.to) && !(isScalar(elemOf) && isScalar(p.ty.to) && sameTessera(elemOf, p.ty.to))) this.fail("argument " + (k + 1) + " of " + e.name + ": an array of " + sortOf(elemOf) + " where " + sortOf(p.ty.to) + " is expected", a);
        const argConst = x.isConst || (x.ty.k === "a" && x.ty.c) || (x.ty.k === "p" && x.ty.c);
        if (argConst && !p.ty.c) this.fail("argument " + (k + 1) + " of " + e.name + " is const and the parameter is not", a);
        if (x.ty.k === "p" || x.ty.k === "a") {
          if (!(a.e === "id" || (a.e === "paren" && a.x.e === "id"))) this.fail("argument " + (k + 1) + " of " + e.name + ": only a whole array, by its name, may be passed (no element address, no offset)", a);
        }
        let r = this.rvalue(x, a);
        if (p.ty.c && !argConst) r = {n: node("coerce", {castKind: "NoOp", sort: sortOf(p.ty)}, [r.n]), ty: p.ty};
        return r.n;
      }
      return this.convert(this.scalarValue(a), p.ty).n;
    });
    return {n: node("invoke", {sort: sortOf(fty.ret)}, [callee, ...args]), ty: fty.ret, call: e.name, builtin};
  }
  // statements
  stmt(s) {
    const n = this.stmtRaw(s);
    return s.s === "block" || s.s === "empty" ? n : located(n, s);
  }
  stmtRaw(s) {
    switch (s.s) {
      case "block": {
        this.scopes.push(new Map());
        const items = s.items.map((x) => this.stmt(x));
        this.scopes.pop();
        return node("block", {}, items);
      }
      case "decl": return node("declare", {}, s.decls.map((d) => this.localDecl(d)));
      case "expr": {
        const x = this.expr(s.e);
        if (x.ty.k === "r" && !(s.e.e === "assign")) this.fail("a struct is not a value here", s);
        return x.n;
      }
      case "empty": return node("empty", {});
      case "if": {
        const c = this.scalarValue(s.c);
        const args = [c.n, this.scoped(s.then)];
        if (s.other) args.push(this.scoped(s.other));
        return node("branch", {}, args);
      }
      case "while": {
        this.bound(s);
        const c = this.scalarValue(s.c);
        this.loops++;
        const body = this.scoped(s.body);
        this.loops--;
        return node("while", {}, [c.n, body]);
      }
      case "do": {
        this.bound(s);
        this.loops++;
        const body = this.scoped(s.body);
        this.loops--;
        const c = this.scalarValue(s.c);
        return node("repeat", {}, [body, c.n]);
      }
      case "for": {
        this.bound(s);
        this.scopes.push(new Map());
        const init = s.init ? this.stmt(s.init) : node("empty", {});
        const c = s.c ? this.scalarValue(s.c).n : node("empty", {});
        const post = s.post ? this.expr(s.post).n : node("empty", {});
        this.loops++;
        const body = this.scoped(s.body);
        this.loops--;
        this.scopes.pop();
        return node("for", {}, [init, node("empty", {}), c, post, body]);
      }
      case "break":
        if (!this.loops && !this.switches) this.fail("break outside a loop or switch", s);
        return node("break", {});
      case "continue":
        if (!this.loops) this.fail("continue outside a loop", s);
        return node("continue", {});
      case "return": {
        const ret = this.current.ty.ret;
        if (!s.e) {
          if (ret.k !== "v") this.fail("return without a value in a function that returns " + sortOf(ret), s);
          return node("return", {});
        }
        if (ret.k === "v") this.fail("return with a value in a void function", s);
        return node("return", {}, [this.convert(this.scalarValue(s.e), ret).n]);
      }
      case "switch": {
        const c = this.scalarValue(s.c);
        const ty = promote(c.ty);
        this.switches++;
        const saved = this.caseValues;
        this.caseValues = new Set();
        const body = this.stmt(s.body);
        this.caseValues = saved;
        this.switches--;
        return node("switch", {}, [this.convert(c, ty).n, body]);
      }
      case "case": {
        if (!this.switches) this.fail("case outside a switch", s);
        if (this.caseValues.has(s.v)) this.fail("case " + s.v + " twice", s);
        this.caseValues.add(s.v);
        if (s.v < -2147483648n || s.v > 2147483647n) this.fail("a case value must fit int", s);
        const lit = node("integer", {sort: "int", value: s.v.toString()});
        return node("case", {}, [node("constant", {sort: "int"}, [lit]), this.stmt(s.stmt)]);
      }
      case "default":
        if (!this.switches) this.fail("default outside a switch", s);
        return node("default", {}, [this.stmt(s.stmt)]);
    }
    throw new Error("stmt " + s.s);
  }
  scoped(s) {
    if (s.s === "decl") this.fail("a declaration as the whole body of if, while or for is refused: use a block", s);
    this.scopes.push(new Map());
    const n = this.stmt(s);
    this.scopes.pop();
    return n;
  }
  bound(s) {
    if (!s.bound) this.fail("a loop needs a stated bound: write /* bound N */ directly before it (N: the most times its body may run)", s);
    this.bounds.push(s.bound);
  }
  localDecl(d) {
    const info = {ty: d.ty, isConst: d.isConst};
    let args = [];
    if (d.ty.k === "a") {
      if (d.ty.of.k === "a") this.fail("a local two-dimensional array is refused: declare it at file level", d);
      if (d.init) {
        if (d.init.e !== "list") this.fail("an array is initialised with a list in braces", d);
        if (d.init.items.length > d.ty.n) this.fail("more initialisers than elements", d);
        args = [node("aggregate", {sort: sortOf(d.ty)}, d.init.items.map((it) => {
          if (it.e === "list") this.fail("a nested initializer list is refused here", it);
          return this.convert(this.scalarValue(it), d.ty.of).n;
        }))];
      }
      this.localArrays.push(d.name);
    } else {
      if (d.init) {
        if (d.init.e === "list") this.fail("an initializer list for a scalar", d);
        args = [this.convert(this.scalarValue(d.init), d.ty).n];
      } else if (d.isConst) this.fail("a const local needs an initial value", d);
    }
    this.declareLocal(d.name, info, d);
    return node("bind", {name: d.name, sort: sortOf(d.ty)}, args);
  }
  globalDecl(d) {
    if (this.globals.has(d.name) || this.functions.has(d.name)) this.fail(d.name + " is declared twice", d);
    if (BUILTINS[d.name] && this.includes.has("stdio.h")) this.fail(d.name + " is a <stdio.h> function", d);
    const entry = {sort: sortOf(d.ty)};
    if (d.isStatic) entry.storageClass = "static";
    if (d.init) {
      if (d.ty.k === "r") {
        const fields = this.p.structs.get(d.ty.name);
        if (fields.some(f => f.ty.k !== "s")) this.fail("an initialised struct needs scalar fields only", d);
        if (d.init.e !== "list") this.fail("a struct is initialised with a list in braces", d.init);
        if (d.init.items.length > fields.length) this.fail("more initialisers than struct fields", d.init);
        entry.init = node("aggregate", {sort: sortOf(d.ty)}, fields.map((field, k) => {
          const expr = d.init.items[k];
          if (expr && expr.e === "list") this.fail("a nested struct initializer is refused", expr);
          const value = expr ? constValue(expr, this.p.enums) : 0n;
          if (value === null) this.fail("a file-level initial value must be a constant integer expression", expr);
          const ty = field.ty.t, bits = WIDTH[ty];
          const narrowed = BigInt.asUintN(bits, value);
          return node("integer", {sort: sortOf(field.ty), value: (SIGNED[ty] ? BigInt.asIntN(bits, narrowed) : narrowed).toString()});
        }));
      } else {
        const flat = [];
        const scalarOf = (ty) => (ty.k === "a" ? scalarOf(ty.of) : ty);
        const base = scalarOf(d.ty);
        if (base.k === "r") this.fail("an initialised array of structs is refused", d);
        const take = (ty, init) => {
          if (ty.k === "a") {
            if (init.e !== "list") this.fail("an array is initialised with a list in braces", init);
            if (init.items.length > ty.n) this.fail("more initialisers than elements", init);
            for (let k = 0; k < ty.n; k++) {
              if (k < init.items.length) take(ty.of, init.items[k]);
              else for (let j = 0; j < (ty.of.k === "a" ? ty.of.n : 1); j++) flat.push(0n);
            }
            return;
          }
          if (init.e === "list") this.fail("an initializer list for a scalar", init);
          const v = constValue(init, this.p.enums);
          if (v === null) this.fail("a file-level initial value must be a constant integer expression", init);
          const t = ty.t;
          const w = BigInt(WIDTH[t]);
          flat.push(BigInt.asUintN(Number(w), v));
        };
        take(d.ty, d.init);
        entry.init = node("aggregate", {sort: sortOf(d.ty)}, flat.map((v) => node("integer", {sort: sortOf(base), value: (SIGNED[base.t] ? BigInt.asIntN(WIDTH[base.t], v) : v).toString()})));
      }
    } else if (d.isConst) this.fail("a const variable needs an initial value", d);
    if (d.ty.k === "s" && d.isConst) this.fail("a const scalar at file level is refused: use #define or an enum constant", d);
    this.globals.set(d.name, {ty: d.ty, isConst: d.isConst});
    return entry;
  }
  run(items) {
    // annotations
    const mos = this.mosaic;
    for (const a of this.annotations) {
      for (const part of a.text.trim().split(/[\s,]+/).filter(Boolean)) {
        const m = /^(fuel|input|output|depth|status)=(\S+)$/.exec(part);
        if (!m) this.fail("mosaic annotation '" + part + "' is not understood: fuel=N input=N output=N depth=N status=exit|byte", a);
        if (mos[m[1]] !== undefined) this.fail("mosaic annotation " + m[1] + " given twice", a);
        if (m[1] === "status") {
          if (m[2] !== "exit" && m[2] !== "byte") this.fail("status is exit or byte", a);
          mos.status = m[2];
        } else {
          if (!/^[1-9][0-9]*$/.test(m[2])) this.fail(m[1] + " is a whole number", a);
          mos[m[1]] = Number(m[2]);
        }
      }
    }
    const out = {artifact_type: "CMP_Procedure", encoding_version: "v1", polyglot: {functions: [], globals: {}, imports: {}, legend: LEGEND}, mosaic: mos};
    for (const [name, fields] of this.p.structs) mos.records[name] = fields.map((f) => ({name: f.name, sort: sortOf(f.ty)}));
    for (const it of items) {
      if (it.d === "var") { out.polyglot.globals[it.name] = this.globalDecl(it); continue; }
      const prior = this.functions.get(it.name);
      if (this.globals.has(it.name)) this.fail(it.name + " is declared twice", it);
      if (prior) {
        if (sortOf(prior.ty) !== sortOf(it.ty)) this.fail("function " + it.name + " declared with two different types", it);
        if (prior.defined && it.d === "fn") this.fail("function " + it.name + " defined twice", it);
      }
      if (BUILTINS[it.name] && this.includes.has("stdio.h")) this.fail(it.name + " is a <stdio.h> function", it);
      if (it.ty.params.length > 12) this.fail("more than 12 parameters", it);
      for (const p of it.ty.params) {
        if (p.ty.k === "r") this.fail("a struct parameter is refused: pass an array of structs", p);
        if (p.ty.k === "p" && p.ty.to.k === "v") this.fail("void * is refused", p);
      }
      this.functions.set(it.name, {ty: it.ty, defined: (prior && prior.defined) || it.d === "fn"});
      if (it.d !== "fn") continue;
      if (it.name === "main" && sortOf(it.ty) !== "int (void)") this.fail("main must be int main(void)", it);
      this.current = it;
      this.scopes = [new Map()];
      this.loops = 0; this.switches = 0; this.writes = false;
      this.calls = new Set(); this.builtins = this.builtins || new Set(); this.uses = new Set();
      this.bounds = []; this.localArrays = [];
      const inputs = it.ty.params.map((p) => {
        if (this.scopes[0].has(p.name)) this.fail("parameter " + p.name + " twice", p);
        this.scopes[0].set(p.name, {ty: p.ty, isConst: p.ty.k === "p" ? p.ty.c : false});
        return node("input", {name: p.name, sort: sortOf(p.ty)});
      });
      const body = this.stmt(it.body);
      const effects = [...[...this.calls].map((c) => "call." + c)].sort();
      if (this.writes) effects.push("write");
      const proc = node("procedure", {borrowedOrRaw: it.ty.params.filter((p) => p.ty.k === "p").map((p) => p.name), effects, name: it.name, sort: sortOf(it.ty)}, [...inputs, body]);
      if (it.isStatic) proc.storageClass = "static";
      out.polyglot.functions.push(located(proc, it, "function"));
      if (this.bounds.length) mos.bounds[it.name] = this.bounds;
    }
    for (const [name, f] of this.functions) if (!f.defined) this.fail("function " + name + " is declared but not defined");
    if (!this.functions.has("main")) this.fail("there is no main");
    if (this.p.needs) {
      if (this.p.needs.has("stdint.h") && !this.includes.has("stdint.h")) this.fail("the fixed-width types need #include <stdint.h>");
      if (this.p.needs.has("size_t") && !["stdint.h", "stddef.h", "stdio.h"].some((h) => this.includes.has(h))) this.fail("size_t needs #include <stddef.h>");
    }
    if (this.builtins.size) mos.builtins = [...this.builtins].sort();
    if (!Object.keys(mos.bounds).length) delete mos.bounds;
    if (!Object.keys(mos.records).length) delete mos.records;
    delete mos.init;
    return out;
  }
}

export function readC(text) {
  const {tokens, includes, annotations} = tokenize(text);
  const parser = new Parser(tokens);
  const items = parser.program();
  return new Checker(parser, includes, annotations).run(items);
}
