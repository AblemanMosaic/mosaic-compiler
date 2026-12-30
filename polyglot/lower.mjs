// Mosaic Polyglot MCIR (encoding v1) -> Tessera (profile sh2), r010.
//
//   import {lower} from "./lower.mjs";  lower(mcir, options) -> Tessera module text (throws Refusal)
//
// The input is an MCIR object as polyglot/cread.mjs writes it, or one written by the Polyglot
// pipeline (Clang AST -> MCIR) for the same admitted subset. Options (each overrides the
// `mosaic` part of the MCIR): fuel, input, output, depth, status ("exit" | "byte"), bound (the
// loop bound used for a loop the MCIR states none for), name (module name).
// The rules are stated in polyglot/README.md.

import {C_ORIGIN, LEGEND, SCALARS, Refusal} from "./cread.mjs";

const OPNAME = (n) => LEGEND[n.op];
const SIGNED = {u8: false, u32: false, u64: false, i32: true, i64: true};
const WIDTH = {u8: 8, u32: 32, u64: 64, i32: 32, i64: 64};
const NOT_ADMITTED = {
  "long": "sort long is refused: it is 32 bits on Windows and 64 on Linux",
  "unsigned long": "sort unsigned long is refused: it is 32 bits on Windows and 64 on Linux",
  "char": "sort char is refused: its signedness is implementation-defined",
  "short": "sort short is refused: Tessera has no 16-bit type",
  "unsigned short": "sort unsigned short is refused: Tessera has no 16-bit type",
  "double": "sort double is refused: this front end admits integers only",
  "float": "sort float is refused: this front end admits integers only",
};
const refuse = (message) => { throw new Refusal(message); };

export function parseSort(sort) {
  let s = sort.trim();
  let c = false;
  if (s.startsWith("const ")) { c = true; s = s.slice(6); }
  if (s.endsWith(" *")) {
    const to = parseSort(s.slice(0, -2));
    if (to.k === "p") refuse("sort " + sort + " is refused: pointers to pointers");
    if (to.k === "v") refuse("sort " + sort + " is refused: void pointers");
    return {k: "p", to, c};
  }
  if (s.includes("(")) refuse("sort " + sort + " is refused: function pointers");
  if (s.includes("*")) refuse("sort " + sort + " is refused");
  const b = s.indexOf("[");
  if (b >= 0) {
    const dims = [...s.slice(b).matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));
    if (s.slice(b) !== dims.map((d) => "[" + d + "]").join("")) refuse("sort " + sort + " is refused");
    let ty = parseSort(s.slice(0, b));
    for (let k = dims.length - 1; k >= 0; k--) ty = {k: "a", of: ty, n: dims[k]};
    ty.c = c;
    return ty;
  }
  if (s.startsWith("struct ")) return {k: "r", name: s.slice(7)};
  if (s === "void") return {k: "v"};
  if (SCALARS[s]) return {k: "s", t: SCALARS[s], name: s, c};
  refuse(NOT_ADMITTED[s] || "sort " + sort + " is not admitted");
}
function fnSort(sort) {
  const k = sort.indexOf(" (");
  if (k < 0) refuse("function sort " + sort + " is not understood");
  return parseSort(sort.slice(0, k));
}
const tt = (sort) => {
  const ty = parseSort(sort);
  if (ty.k !== "s") refuse("an integer is needed where the MCIR has sort " + sort);
  return ty.t;
};
const lit = (t, v) => {
  let n = BigInt(v);
  if (!SIGNED[t]) n = BigInt.asUintN(WIDTH[t], n);
  else n = BigInt.asIntN(WIDTH[t], n);
  return "(" + t + " " + n + ")";
};
const promote = (t) => (t === "u8" ? "i32" : t);
const sanitize = (name) => name.toLowerCase().replace(/^_+/, "") || "x";
const strip = (n) => (OPNAME(n) === "group" ? strip(n.args[0]) : n);
const ASSIGNING = (n) => (OPNAME(n) === "binary" && n.opcode === "=") || OPNAME(n) === "update" || (OPNAME(n) === "unary" && (n.opcode === "++" || n.opcode === "--"));
const RELATIONAL = ["<", ">", "<=", ">=", "==", "!="];
const indent = (s) => s.split("\n").map((l) => " " + l).join("\n");
const block = (list) => (list.length ? "(block\n" + list.map(indent).join("\n") + ")" : "(block)");
const ORIGIN_MARKER = /\x01(\d+)([SE])\x02/g;
function removeOriginMarkers(annotated, origins, spans) {
  let text = "", previous = 0;
  const open = [];
  for (const match of annotated.matchAll(ORIGIN_MARKER)) {
    text += annotated.slice(previous, match.index);
    const id = Number(match[1]);
    if (match[2] === "S") open.push({id, start: text.length});
    else {
      const top = open.pop();
      if (!top || top.id !== id) throw new Error("unbalanced C source origin marker");
      spans.push({start: top.start, end: text.length, ...origins.get(id)});
    }
    previous = match.index + match[0].length;
  }
  if (open.length) throw new Error("unclosed C source origin marker");
  return text + annotated.slice(previous);
}
const hasNode = (n, pred, stopAt = () => false) => {
  if (pred(n)) return true;
  if (stopAt(n)) return false;
  return n.args.some((a) => a && typeof a === "object" && a.op !== undefined && hasNode(a, pred, stopAt));
};

class Scope {
  constructor() { this.frames = [new Map()]; }
  push() { this.frames.push(new Map()); }
  pop() { this.frames.pop(); }
  set(name, info) { this.frames[this.frames.length - 1].set(name, info); }
  get(name) {
    for (let k = this.frames.length - 1; k >= 0; k--) if (this.frames[k].has(name)) return this.frames[k].get(name);
    return null;
  }
}

class Module {
  constructor(mcir, options) {
    if (!mcir || !mcir.polyglot || !Array.isArray(mcir.polyglot.functions)) refuse("not an MCIR object: no polyglot.functions");
    const legend = mcir.polyglot.legend;
    if (legend && JSON.stringify(legend) !== JSON.stringify(LEGEND)) refuse("the MCIR legend is not the 38-entry legend of encoding v1");
    if (mcir.encoding_version && mcir.encoding_version !== "v1") refuse("MCIR encoding " + mcir.encoding_version + " is not v1");
    const m = mcir.mosaic || {};
    const o = options || {};
    this.origins = o.originSpans ? new Map() : null;
    this.opts = {
      fuel: o.fuel ?? m.fuel ?? 10000000, input: o.input ?? m.input ?? 65536, output: o.output ?? m.output ?? 65536,
      depth: o.depth ?? m.depth, status: o.status ?? m.status ?? "exit", bound: o.bound, name: o.name || "c_program",
    };
    if (!["exit", "byte"].includes(this.opts.status)) refuse("status is exit or byte");
    if (this.opts.depth !== undefined && !(Number.isInteger(this.opts.depth) && this.opts.depth >= 1 && this.opts.depth <= 500)) refuse("depth is 1..500");
    this.bounds = m.bounds || {};
    this.records = new Map(Object.entries(m.records || {}));
    for (const k of Object.keys(mcir.polyglot.imports || {})) refuse("an import (" + k + ") is refused: the program is one translation unit");
    this.names = new Set();
    this.arenas = [];
    this.data = [];
    this.prologue = [];
    this.helpers = new Set();
    this.fns = new Map();
    this.globals = new Map();
    for (const f of mcir.polyglot.functions) {
      if (OPNAME(f) !== "procedure") refuse("a top-level node that is not a procedure");
      if (this.fns.has(f.name)) refuse("function " + f.name + " twice");
      const inputs = f.args.filter((a) => OPNAME(a) === "input");
      const body = f.args[f.args.length - 1];
      if (OPNAME(body) !== "block") refuse("function " + f.name + " has no body block");
      if (inputs.length > 12) refuse("function " + f.name + " has more than 12 parameters");
      this.fns.set(f.name, {node: f, name: f.name, ret: fnSort(f.sort), params: inputs.map((p) => ({name: p.name, ty: parseSort(p.sort)})), body, tname: this.unique("f_", f.name)});
    }
    if (!this.fns.has("main")) refuse("there is no main");
    const main = this.fns.get("main");
    if (main.params.length || main.ret.k !== "s" || main.ret.t !== "i32") refuse("main must be int main(void)");
    for (const [name, g] of Object.entries(mcir.polyglot.globals || {})) this.global(name, g);
  }
  mark(n, code, precision) {
    const origin = n?.[C_ORIGIN]?.[precision];
    if (!this.origins || !origin) return code;
    const id = this.origins.size + 1;
    this.origins.set(id, origin);
    return "\x01" + id + "S\x02" + code + "\x01" + id + "E\x02";
  }
  unique(prefix, name) {
    const base = prefix + sanitize(name);
    let n = base, k = 2;
    while (this.names.has(n)) n = base + "_" + k++;
    this.names.add(n);
    return n;
  }
  recordFields(name) {
    const fields = this.records.get(name);
    if (!fields) refuse("struct " + name + " has no layout in the MCIR (mosaic.records)");
    if (!fields.map) refuse("bad record layout for struct " + name);
    if (!this.fieldMaps) this.fieldMaps = new Map();
    if (!this.fieldMaps.has(name)) {
      const used = new Set(), map = new Map();
      const text = fields.map((f) => {
        const ty = parseSort(f.sort);
        let n = "m_" + sanitize(f.name), k = 2;
        while (used.has(n)) n = "m_" + sanitize(f.name) + "_" + k++;
        used.add(n);
        map.set(f.name, {tname: n, ty});
        if (ty.k === "s") return "(" + n + " " + ty.t + ")";
        if (ty.k === "a" && ty.of.k === "s") return "(" + n + " " + ty.of.t + " " + ty.n + ")";
        refuse("field " + f.name + " of struct " + name + " is neither a scalar nor an array of scalars");
      }).join(" ");
      this.fieldMaps.set(name, {text: "(record " + text + ")", map});
    }
    return this.fieldMaps.get(name);
  }
  // A storage region for an array or struct; returns its descriptor.
  region(tname, ty, init, where) {
    const d = {tname, ty, readonly: !!ty.c};
    if (ty.k === "r") {
      d.store = "record"; d.struct = ty.name;
      this.arenas.push("(arena " + tname + " 1 " + this.recordFields(ty.name).text + ")");
      if (init) {
        const fields = this.records.get(ty.name);
        if (!fields || init.args.length !== fields.length) refuse("initial struct fields do not match the record");
        fields.forEach((field, k) => {
          const mapped = this.recordFields(ty.name).map.get(field.name);
          if (mapped.ty.k !== "s") refuse("an initialised struct needs scalar fields only");
          const value = BigInt(init.args[k].value);
          if (value !== 0n) this.prologue.push("(put " + tname + " " + mapped.tname + " (u64 0) " + lit(mapped.ty.t, value) + ")");
        });
      }
      return d;
    }
    if (ty.k !== "a") throw new Error("region");
    const of = ty.of;
    if (of.k === "r") {
      d.store = "record"; d.struct = of.name;
      this.arenas.push("(arena " + tname + " " + ty.n + " " + this.recordFields(of.name).text + ")");
      if (init) refuse("an initialised array of structs is refused");
      return d;
    }
    const values = init ? init.args.map((x) => BigInt(x.value)) : null;
    const table = (width) => values.map((v) => {
      let u = BigInt.asUintN(width, v), h = "";
      for (let k = 0; k < width / 8; k++) { h += (u & 255n).toString(16).padStart(2, "0"); u >>= 8n; }
      return h;
    }).join("");
    const dataForm = (name, hex) => {
      const items = [];
      for (let k = 0; k < hex.length; k += 64) items.push(hex.slice(k, k + 64));
      this.data.push("(data " + name + " (hex\n " + items.join("\n ") + "))");
    };
    if (of.k === "s") {
      if (values && values.length !== ty.n) refuse("the initial values of " + where + " do not match its size");
      d.elem = of.t;
      if (of.t === "u8") {
        d.store = "bytes";
        if (ty.c && values) { d.readonly = true; dataForm(tname, table(8)); return d; }
        this.arenas.push("(arena " + tname + " " + ty.n + " (bytes))");
        if (values && values.some((v) => v !== 0n)) {
          const dn = this.unique("d_", tname);
          dataForm(dn, table(8));
          this.prologue.push("(copy " + tname + " (u64 0) " + dn + " (u64 0) (u64 " + ty.n + "))");
        }
        return d;
      }
      d.store = "cells";
      this.arenas.push("(arena " + tname + " " + ty.n + " (record (v " + of.t + ")))");
      if (values && values.some((v) => v !== 0n)) this.initCells(tname, values, of.t, ty.n, null);
      return d;
    }
    if (of.k === "a" && of.of.k === "s") {
      d.store = "rows"; d.elem = of.of.t; d.cols = of.n;
      if (values && values.length !== ty.n * of.n) refuse("the initial values of " + where + " do not match its size");
      this.arenas.push("(arena " + tname + " " + ty.n + " (record (v " + of.of.t + " " + of.n + ")))");
      if (values && values.some((v) => v !== 0n)) this.initCells(tname, values, of.of.t, ty.n * of.n, of.n);
      return d;
    }
    refuse("the storage of " + where + " is not admitted (sort of its elements)");
  }
  initCells(tname, values, t, count, cols) {
    const width = WIDTH[t] === 64 ? 64 : 32;
    let hex = "";
    for (const v of values) {
      let u = BigInt.asUintN(width, v);
      for (let k = 0; k < width / 8; k++) { hex += (u & 255n).toString(16).padStart(2, "0"); u >>= 8n; }
    }
    const dn = this.unique("d_", tname);
    const items = [];
    for (let k = 0; k < hex.length; k += 64) items.push(hex.slice(k, k + 64));
    this.data.push("(data " + dn + " (hex\n " + items.join("\n ") + "))");
    const read = width === 64 ? "(getword " + dn + " byte (mul pg_k (u64 8)))" : "(get32 " + dn + " byte (mul pg_k (u64 4)))";
    const value = (width === 64 ? t === "u64" : t === "u32") ? read : "(cast " + t + " " + read + ")";
    const put = cols ? "(puta " + tname + " v (udiv pg_k (u64 " + cols + ")) (urem pg_k (u64 " + cols + ")) " + value + ")" : "(put " + tname + " v pg_k " + value + ")";
    this.prologue.push("(for " + count + " pg_k (u64 0) (u64 " + count + ") (block " + put + "))");
  }
  global(name, g) {
    const ty = parseSort(g.sort);
    if (ty.k === "s") {
      const tname = this.unique("g_", name);
      this.arenas.push("(arena " + tname + " 1 (record (v " + ty.t + ")))");
      if (g.init) {
        const v = g.init.args && g.init.args.length ? g.init.args[0].value : g.init.value;
        if (v !== undefined && BigInt(v) !== 0n) this.prologue.push("(put " + tname + " v (u64 0) " + lit(ty.t, v) + ")");
      }
      this.globals.set(name, {kind: "scalar", tname, t: ty.t});
      return;
    }
    if (ty.k === "p") refuse("a global pointer (" + name + ") is refused");
    const d = this.region(this.unique("a_", name), ty, g.init, name);
    this.globals.set(name, {kind: "region", ...d});
  }
}

// ---------------------------------------------------------------- effects

// Keys: "g:NAME" a global, "#io" the input and output streams, "p:K" what parameter K refers to.
function scanFunction(M, f) {
  const R = new Set(), W = new Set(), calls = [];
  const scope = new Scope();
  f.params.forEach((p, k) => scope.set(p.name, {kind: p.ty.k === "p" ? "rparam" : "local", index: k}));
  const keyOf = (name) => {
    const s = scope.get(name);
    if (s) return s.kind === "rparam" ? "p:" + s.index : null;
    if (M.globals.has(name)) return "g:" + name;
    return null;
  };
  const baseName = (n) => {
    n = strip(n);
    const op = OPNAME(n);
    if (op === "read") return n.symbol;
    if (op === "index" || op === "field" || op === "coerce") return baseName(n.args[0]);
    return null;
  };
  const expr = (n) => {
    const op = OPNAME(n);
    if (op === "read") { const k = keyOf(n.symbol); if (k) R.add(k); return; }
    if (ASSIGNING(n)) {
      const b = baseName(n.args[0]);
      const k = b && keyOf(b);
      if (k) { W.add(k); R.add(k); }
      n.args.slice(1).forEach(expr);
      lvalueParts(n.args[0]);
      return;
    }
    if (op === "invoke") {
      const name = strip(n.args[0].args[0] || n.args[0]).symbol;
      const callee = M.fns.get(name);
      if (!callee && (name === "getchar" || name === "putchar")) { R.add("#io"); W.add("#io"); }
      if (callee) calls.push({callee, argKeys: n.args.slice(1).map((a, k) => (callee.params[k] && callee.params[k].ty.k === "p" ? keyOf(baseName(a)) : null))});
      n.args.slice(1).forEach(expr);
      return;
    }
    n.args.forEach((a) => a && a.op !== undefined && expr(a));
  };
  const lvalueParts = (n) => {
    n = strip(n);
    const op = OPNAME(n);
    if (op === "index") { lvalueParts(n.args[0]); expr(n.args[1]); }
    else if (op === "field" || op === "coerce") lvalueParts(n.args[0]);
  };
  const stmt = (n) => {
    const op = OPNAME(n);
    if (op === "block") { scope.push(); n.args.forEach(stmt); scope.pop(); return; }
    if (op === "declare") {
      for (const b of n.args) {
        b.args.forEach((x) => OPNAME(x) !== "aggregate" ? expr(x) : x.args.forEach(expr));
        scope.set(b.name, {kind: "local"});
      }
      return;
    }
    if (op === "for") { scope.push(); n.args.forEach((a) => (["block", "declare", "for", "while", "branch", "switch", "repeat", "case", "default", "return", "break", "continue", "empty"].includes(OPNAME(a)) ? stmt(a) : expr(a))); scope.pop(); return; }
    if (["while", "branch", "switch", "repeat", "case", "default", "return"].includes(op)) { n.args.forEach((a) => (["block", "declare", "for", "while", "branch", "switch", "repeat", "case", "default", "return", "break", "continue", "empty", "constant"].includes(OPNAME(a)) ? stmt(a) : expr(a))); return; }
    if (op === "break" || op === "continue" || op === "empty" || op === "constant") return;
    expr(n);
  };
  stmt(f.body);
  return {R, W, calls};
}

function summaries(M) {
  const scans = new Map([...M.fns.values()].map((f) => [f.name, scanFunction(M, f)]));
  for (let changed = true; changed;) {
    changed = false;
    for (const s of scans.values()) {
      for (const c of s.calls) {
        const cs = scans.get(c.callee.name);
        const map = (k) => (k.startsWith("p:") ? c.argKeys[Number(k.slice(2))] : k);
        for (const [from, to] of [[cs.R, s.R], [cs.W, s.W]]) for (const k of from) {
          const m = map(k);
          if (m && !to.has(m)) { to.add(m); changed = true; }
        }
      }
    }
  }
  return scans;
}

// ---------------------------------------------------------------- functions

class Fn {
  constructor(M, f) {
    this.M = M; this.f = f;
    this.names = new Set();
    this.locals = [];
    this.scope = new Scope();
    this.params = f.params.map((p, k) => {
      const tname = this.unique("v_", p.name);
      if (p.ty.k === "s") { this.scope.set(p.name, {kind: "local", tname, t: p.ty.t}); return "(" + tname + " " + p.ty.t + ")"; }
      if (p.ty.k === "p") {
        const to = p.ty.to;
        let shape, d;
        if (to.k === "s" && to.t === "u8") { shape = p.ty.c ? "(bytes read)" : "(bytes)"; d = {store: "bytes", elem: "u8", readonly: p.ty.c}; }
        else if (to.k === "s") { shape = "(record (v " + to.t + "))"; d = {store: "cells", elem: to.t, readonly: p.ty.c}; }
        else if (to.k === "r") { shape = M.recordFields(to.name).text; d = {store: "record", struct: to.name, readonly: p.ty.c}; }
        else refuse("parameter " + p.name + " of " + f.name + ": sort not admitted");
        this.scope.set(p.name, {kind: "region", tname, index: k, ...d});
        return "(" + tname + " " + shape + ")";
      }
      refuse("parameter " + p.name + " of " + f.name + " has a sort that is not admitted");
    });
    this.loopCount = 0;
    this.loops = [];
    this.lazy = 0;
    this.pre = null;
    this.retT = f.ret.k === "v" ? "u64" : f.ret.t;
  }
  unique(prefix, name) {
    const base = prefix + sanitize(name);
    let n = base, k = 2;
    while (this.names.has(n)) n = base + "_" + k++;
    this.names.add(n);
    return n;
  }
  local(prefix, name, t) {
    const n = this.unique(prefix, name);
    this.locals.push("(" + n + " " + t + ")");
    return n;
  }
  temp(t, what = "t") { return this.local("pg_", what, t); }
  drop(t) {
    this.drops = this.drops || {};
    if (!this.drops[t]) this.drops[t] = this.local("pg_", "drop_" + t, t);
    return this.drops[t];
  }
  resolve(name) {
    const s = this.scope.get(name);
    if (s) return s;
    if (this.M.globals.has(name)) return this.M.globals.get(name);
    if (this.M.fns.has(name)) refuse(name + " is a function and is used as a variable");
    refuse(name + " is not declared");
  }
  keyOf(name) {
    const s = this.scope.get(name);
    if (s) return s.kind === "region" && s.index !== undefined ? "p:" + s.index : null;
    if (this.M.globals.has(name)) return "g:" + name;
    return null;
  }
  // ---- the rules on one full expression (C leaves the order of evaluation unspecified)
  callEffects(n) {
    const name = this.calleeName(n);
    const callee = this.M.fns.get(name);
    if (!callee) return {R: new Set(["#io"]), W: new Set(["#io"]), name};
    const s = this.M.scans.get(name);
    const keys = n.args.slice(1).map((a, k) => (callee.params[k] && callee.params[k].ty.k === "p" ? this.keyOf(this.baseName(a)) : null));
    const map = (set) => new Set([...set].map((k) => (k.startsWith("p:") ? keys[Number(k.slice(2))] : k)).filter(Boolean));
    return {R: map(s.R), W: map(s.W), name};
  }
  baseName(n) {
    n = strip(n);
    const op = OPNAME(n);
    if (op === "read") return n.symbol;
    if (op === "index" || op === "field" || op === "coerce") return this.baseName(n.args[0]);
    return null;
  }
  calleeName(n) {
    const c = strip(n.args[0]);
    const r = OPNAME(c) === "coerce" ? strip(c.args[0]) : c;
    if (OPNAME(r) !== "read") refuse("only a direct call of a named function is admitted");
    return r.symbol;
  }
  checkFull(top) {
    const direct = [], calls = [];
    const walk = (n, path) => {
      const op = OPNAME(n);
      if (op === "read") { const k = this.keyOf(n.symbol); if (k) direct.push({key: k, path}); return; }
      if (ASSIGNING(n)) {
        const b = this.baseName(n.args[0]);
        const k = b && this.keyOf(b);
        if (k && (n !== top || OPNAME(n) !== "binary")) direct.push({key: k, path});
        lv(n.args[0], path.concat([n]));
        n.args.slice(1).forEach((a) => walk(a, path.concat([n])));
        return;
      }
      if (op === "invoke") {
        calls.push({n, path, ...this.callEffects(n)});
        n.args.slice(1).forEach((a) => walk(a, path.concat([n])));
        return;
      }
      n.args.forEach((a) => a && a.op !== undefined && walk(a, path.concat([n])));
    };
    const lv = (n, path) => {
      n = strip(n);
      const op = OPNAME(n);
      if (op === "index") { lv(n.args[0], path); walk(n.args[1], path); }
      else if (op === "field" || op === "coerce") lv(n.args[0], path);
    };
    walk(top, []);
    for (const c of calls) {
      if (!c.W.size) continue;
      for (const d of calls) {
        if (d === c || d.path.includes(c.n) || c.path.includes(d.n)) continue;
        const shared = [...c.W].filter((k) => d.R.has(k) || d.W.has(k));
        if (shared.length) refuse("calls to " + c.name + " and " + d.name + " in one expression both touch " + this.describe(shared[0]) + ": C leaves their order unspecified; split the expression into statements");
      }
      for (const a of direct) {
        if (a.path.includes(c.n)) continue;
        if (c.W.has(a.key)) refuse("the call to " + c.name + " may change " + this.describe(a.key) + ", which the same expression also uses: C leaves the order unspecified; split the expression into statements");
      }
    }
    return calls;
  }
  describe(key) {
    if (key === "#io") return "the input or output stream";
    if (key.startsWith("g:")) return key.slice(2);
    return "the array passed as parameter " + (Number(key.slice(2)) + 1);
  }
  full(n, lowerIt) {
    const saved = [this.pre, this.nested, this.fullNode, this.fullCalls, this.lazy];
    this.fullCalls = this.checkFull(n);
    this.pre = []; this.nested = 0; this.fullNode = n; this.lazy = 0;
    const code = lowerIt(n);
    const pre = this.pre;
    [this.pre, this.nested, this.fullNode, this.fullCalls, this.lazy] = saved;
    return {pre, code};
  }
  // ---- expressions
  val(n) {
    const result = this.valRaw(n);
    return this.M.origins && typeof result.c === "string" ?
      {...result, c: this.M.mark(n, result.c, "expression")} : result;
  }
  valRaw(n) {
    const op = OPNAME(n);
    switch (op) {
      case "integer": return {c: lit(tt(n.sort), n.value), t: tt(n.sort)};
      case "character": return {c: lit(tt(n.sort || "int"), n.value), t: tt(n.sort || "int")};
      case "group": case "constant": return this.val(n.args[0]);
      case "coerce": case "convert": {
        const k = n.castKind;
        if (k === "LValueToRValue") return this.load(n.args[0]);
        if (k === "IntegralCast" || k === "NoOp") {
          if (k === "NoOp" && op === "coerce" && parseSort(n.sort).k !== "s") refuse("an array used as a value");
          const x = this.val(n.args[0]);
          const t = tt(n.sort);
          return {c: x.t === t ? x.c : "(cast " + t + " " + x.c + ")", t};
        }
        if (k === "ArrayToPointerDecay") refuse("an array used as a value (it may only be indexed or passed whole)");
        refuse("conversion " + k + " is not admitted");
      }
      case "unary": {
        if (n.opcode === "++" || n.opcode === "--") return this.nestedAssign(n);
        if (n.opcode === "!") return this.truthValue("(not " + this.truth(n.args[0]) + ")");
        const x = this.val(n.args[0]);
        const t = tt(n.sort);
        if (x.t !== t) refuse("operand of " + n.opcode + " is not of the operation's sort");
        if (n.opcode === "-") return {c: "(" + (SIGNED[t] ? "csub" : "sub") + " " + lit(t, 0) + " " + x.c + ")", t};
        if (n.opcode === "+") return x;
        if (n.opcode === "~") return {c: "(bnot " + x.c + ")", t};
        refuse("unary operator " + n.opcode + " is not admitted");
      }
      case "binary": {
        if (n.opcode === "=") return this.nestedAssign(n);
        if (RELATIONAL.includes(n.opcode) || n.opcode === "&&" || n.opcode === "||") return this.truthValue(this.truth(n));
        const t = tt(n.sort);
        const a = this.val(n.args[0]);
        let b = this.val(n.args[1]);
        if (n.opcode === "<<" || n.opcode === ">>") {
          if (a.t !== t) refuse("left operand of a shift is not of the operation's sort");
          if (b.t !== t) b = {c: "(cast " + t + " " + b.c + ")", t};
          return {c: "(" + (n.opcode === "<<" ? "shl" : SIGNED[t] ? "ashr" : "lshr") + " " + a.c + " " + b.c + ")", t};
        }
        if (a.t !== t || b.t !== t) refuse("operands of " + n.opcode + " are not of the operation's sort (the MCIR must make every conversion explicit)");
        const S = SIGNED[t];
        const form = {"+": S ? "cadd" : "add", "-": S ? "csub" : "sub", "*": S ? "cmul" : "mul", "/": S ? "sdiv" : "udiv", "%": S ? "srem" : "urem", "&": "band", "|": "bor", "^": "bxor"}[n.opcode];
        if (!form) refuse("binary operator " + n.opcode + " is not admitted");
        return {c: "(" + form + " " + a.c + " " + b.c + ")", t};
      }
      case "update": return this.nestedAssign(n);
      case "invoke": return this.call(n);
      case "choose": {
        // hoisted: (if C (block ... (assign tmp A)) (block ... (assign tmp B))), then tmp
        if (this.pre === null) refuse("?: where no statement can hold it");
        if (this.lazy) refuse("?: inside the right operand of && or || is refused: write an if");
        const t = tt(n.sort);
        const c = this.truth(n.args[0]);
        const arm = (x) => {
          const saved = this.pre;
          this.pre = [];
          const v = this.val(x);
          if (v.t !== t) refuse("an arm of ?: is not of its sort");
          const list = this.pre;
          this.pre = saved;
          return list.concat(["(assign " + tmp + " " + v.c + ")"]);
        };
        const tmp = this.temp(t, "sel");
        this.pre.push("(if " + c + " " + block(arm(n.args[1])) + " " + block(arm(n.args[2])) + ")");
        return {c: tmp, t};
      }
      case "read": case "index": case "field": refuse("an lvalue without its LValueToRValue conversion");
    }
    refuse("MCIR node '" + op + "' is not admitted in an expression");
  }
  truthValue(code) {
    this.M.helpers.add("truth");
    return {c: "(call pg_truth " + code + ")", t: "i32"};
  }
  truth(n) {
    return this.M.mark(n, this.truthRaw(n), "expression");
  }
  truthRaw(n) {
    const op = OPNAME(n);
    if (op === "group") return this.truth(n.args[0]);
    if (op === "unary" && n.opcode === "!") return "(not " + this.truth(n.args[0]) + ")";
    if (op === "binary" && (n.opcode === "&&" || n.opcode === "||")) {
      const a = this.truth(n.args[0]);
      this.lazy++;
      const b = this.truth(n.args[1]);
      this.lazy--;
      return "(" + (n.opcode === "&&" ? "andthen" : "orelse") + " " + a + " " + b + ")";
    }
    if (op === "binary" && RELATIONAL.includes(n.opcode)) {
      const a = this.val(n.args[0]), b = this.val(n.args[1]);
      if (a.t !== b.t) refuse("operands of " + n.opcode + " have different sorts (the MCIR must make every conversion explicit)");
      switch (n.opcode) {
        case "<": return "(lt " + a.c + " " + b.c + ")";
        case ">": return "(lt " + b.c + " " + a.c + ")";
        case "<=": return "(not (lt " + b.c + " " + a.c + "))";
        case ">=": return "(not (lt " + a.c + " " + b.c + "))";
        case "==": return "(eq " + a.c + " " + b.c + ")";
        case "!=": return "(not (eq " + a.c + " " + b.c + "))";
      }
    }
    const v = this.val(n);
    return "(not (eq " + v.c + " " + lit(v.t, 0) + "))";
  }
  nestedAssign(n) {
    if (this.pre === null) refuse("an assignment where no statement can hold it");
    if (this.lazy) refuse("an assignment inside the right operand of && or || is refused: it would run only sometimes");
    if (++this.nested > 1) refuse("more than one assignment inside one expression is refused: write them as statements");
    const target = strip(n.args[0]);
    const s = OPNAME(target) === "read" ? this.resolve(target.symbol) : null;
    if (!s || (s.kind !== "local" && s.kind !== "scalar")) refuse("an assignment inside an expression may assign only a scalar variable (not an array element or a field)");
    let uses = 0;
    hasNode(this.fullNode, (x) => { if (OPNAME(x) === "read" && x.symbol === target.symbol) uses++; return false; });
    if (uses !== 1) refuse("variable " + target.symbol + " is assigned inside an expression that also uses it: C leaves the order unspecified");
    for (const c of this.fullCalls) {
      if (c.W.size && !c.path.includes(n) && !hasNode(c.n, (x) => x === n)) refuse("an assignment inside an expression that also calls " + c.name + ", which has effects: C leaves the order unspecified");
      if (s.kind === "scalar" && (c.R.has("g:" + target.symbol) || c.W.has("g:" + target.symbol))) refuse("an assignment to " + target.symbol + " inside an expression that also calls " + c.name + ", which uses it");
    }
    const current = s.kind === "local" ? s.tname : "(get " + s.tname + " v (u64 0))";
    if (OPNAME(n) === "unary" && n.isPostfix) {
      const tmp = this.temp(s.t, "old");
      this.pre.push("(assign " + tmp + " " + current + ")");
      this.pre.push(...this.assignStatements(n));
      return {c: tmp, t: s.t};
    }
    this.pre.push(...this.assignStatements(n));
    if (s.kind === "local") return {c: s.tname, t: s.t};
    const tmp = this.temp(s.t, "new");
    this.pre.push("(assign " + tmp + " " + current + ")");
    return {c: tmp, t: s.t};
  }
  call(n) {
    const result = this.callRaw(n);
    return {...result, c: this.M.mark(n, result.c, "expression")};
  }
  callRaw(n) {
    const name = this.calleeName(n);
    const callee = this.M.fns.get(name);
    const args = n.args.slice(1);
    if (!callee) {
      if (name === "getchar" && args.length === 0) { this.M.helpers.add("getchar"); return {c: "(call pg_getchar)", t: "i32"}; }
      if (name === "putchar" && args.length === 1) {
        const x = this.val(args[0]);
        if (x.t !== "i32") refuse("the argument of putchar is an int");
        this.M.helpers.add("putchar");
        return {c: "(call pg_putchar " + x.c + ")", t: "i32"};
      }
      refuse("function " + name + " is not defined in the program (only getchar and putchar are provided)");
    }
    if (args.length !== callee.params.length) refuse(name + " is called with " + args.length + " argument(s) and takes " + callee.params.length);
    const parts = args.map((a, k) => {
      const p = callee.params[k];
      if (p.ty.k === "p") return this.regionArg(a, p, name);
      const v = this.val(a);
      if (v.t !== p.ty.t) refuse("argument " + (k + 1) + " of " + name + " is not of its parameter's sort");
      return v.c;
    });
    return {c: "(call " + callee.tname + (parts.length ? " " + parts.join(" ") : "") + ")", t: callee.ret.k === "v" ? "u64" : callee.ret.t, isVoid: callee.ret.k === "v"};
  }
  regionArg(a, p, fname) {
    let x = strip(a);
    while (OPNAME(x) === "coerce" && ["NoOp", "ArrayToPointerDecay", "LValueToRValue"].includes(x.castKind)) x = strip(x.args[0]);
    if (OPNAME(x) !== "read") refuse("an array parameter of " + fname + " takes a whole array, by its name");
    const r = this.resolve(x.symbol);
    if (r.kind !== "region" || (r.ty && r.ty.k === "r")) refuse(x.symbol + " is not an array");
    const to = p.ty.to;
    const want = to.k === "r" ? "record" : to.t === "u8" ? "bytes" : "cells";
    if (want !== r.store || (want === "record" && r.struct !== to.name) || (want === "cells" && r.elem !== to.t)) refuse("argument " + x.symbol + " does not fit parameter " + p.name + " of " + fname);
    if (r.readonly && !p.ty.c) refuse("argument " + x.symbol + " is read-only and parameter " + p.name + " of " + fname + " is not const");
    return r.tname;
  }
  // ---- places
  place(n) {
    n = strip(n);
    const op = OPNAME(n);
    if (op === "read") {
      const r = this.resolve(n.symbol);
      if (r.kind === "local") return {kind: "local", name: r.tname, t: r.t};
      if (r.kind === "scalar") return {kind: "cell", region: r.tname, field: "v", index: "(u64 0)", t: r.t};
      if (r.kind === "region" && r.kind !== "scalar" && r.ty && r.ty.k === "r") return {kind: "record", region: r.tname, index: "(u64 0)", struct: r.struct};
      refuse(n.symbol + " is an array: it may only be indexed or passed whole");
    }
    if (op === "index") {
      const idx = () => this.index(n.args[1]);
      let base = strip(n.args[0]);
      if (OPNAME(base) !== "coerce") refuse("an index of something that is not an array");
      const inner = strip(base.args[0]);
      if (base.castKind === "LValueToRValue") {
        if (OPNAME(inner) !== "read") refuse("an index through a pointer that is not a parameter");
        const r = this.resolve(inner.symbol);
        if (r.kind !== "region") refuse(inner.symbol + " is not an array parameter");
        const i = idx();
        if (r.kind === "region" && r.struct) return {kind: "record", region: r.tname, index: i, struct: r.struct, readonly: r.readonly};
        return {kind: "cell", region: r.tname, field: r.elem === "u8" ? "byte" : "v", index: i, t: r.elem, readonly: r.readonly};
      }
      if (base.castKind !== "ArrayToPointerDecay") refuse("an index of something that is not an array");
      if (OPNAME(inner) === "read") {
        const r = this.resolve(inner.symbol);
        if (r.kind !== "region") refuse(inner.symbol + " is not an array");
        if (r.kind === "region" && r.ty && r.ty.k === "r") refuse(inner.symbol + " is not an array");
        if (r.struct) return {kind: "record", region: r.tname, index: idx(), struct: r.struct, readonly: r.readonly};
        if (r.kind === "region" && r.cols) return {kind: "row", region: r.tname, index: idx(), t: r.elem, readonly: r.readonly};
        return {kind: "cell", region: r.tname, field: r.elem === "u8" ? "byte" : "v", index: idx(), t: r.elem, readonly: r.readonly};
      }
      const row = this.place(inner);
      if (row.kind === "row") return {kind: "cell", region: row.region, field: "v", index: row.index, sub: idx(), t: row.t, readonly: row.readonly};
      if (row.kind === "afield") return {kind: "cell", region: row.region, field: row.field, index: row.index, sub: idx(), t: row.t, readonly: row.readonly};
      refuse("an index of something that is not an array");
    }
    if (op === "field") {
      if (n.isArrow) refuse("-> is refused: there are no pointers");
      const rec = this.place(n.args[0]);
      if (rec.kind !== "record") refuse("a field of something that is not a struct");
      const f = this.M.recordFields(rec.struct).map.get(n.name);
      if (!f) refuse("struct " + rec.struct + " has no field " + n.name);
      if (f.ty.k === "a") return {kind: "afield", region: rec.region, field: f.tname, index: rec.index, t: f.ty.of.t, readonly: rec.readonly};
      return {kind: "cell", region: rec.region, field: f.tname, index: rec.index, t: f.ty.t, readonly: rec.readonly};
    }
    refuse("MCIR node '" + op + "' is not a place");
  }
  index(n) {
    const v = this.val(n);
    return v.t === "u64" ? v.c : "(cast u64 " + v.c + ")";
  }
  load(n) {
    const result = this.loadRaw(n);
    return {...result, c: this.M.mark(n, result.c, "expression")};
  }
  loadRaw(n) {
    const p = this.place(n);
    if (p.kind === "local") return {c: p.name, t: p.t};
    if (p.kind === "cell") return {c: p.sub !== undefined ? "(geta " + p.region + " " + p.field + " " + p.index + " " + p.sub + ")" : "(get " + p.region + " " + p.field + " " + p.index + ")", t: p.t};
    refuse("a struct or an array used as a value");
  }
  store(p, value) {
    if (p.readonly) refuse("a store into a read-only array");
    if (p.kind === "local") return "(assign " + p.name + " " + value + ")";
    if (p.kind === "cell") return p.sub !== undefined ? "(puta " + p.region + " " + p.field + " " + p.index + " " + p.sub + " " + value + ")" : "(put " + p.region + " " + p.field + " " + p.index + " " + value + ")";
    refuse("a store into something that is not a variable, an element or a field");
  }
  // Statements of an assignment-type node (=, op=, ++, --), with this.pre in use.
  assignStatements(n) {
    const op = OPNAME(n);
    if (op === "binary") {
      if (parseSort(n.sort).k === "r") {
        const dst = this.place(n.args[0]);
        const src = strip(n.args[1]);
        if (OPNAME(src) !== "coerce" || src.castKind !== "LValueToRValue") refuse("a struct is assigned only from a struct place");
        const from = this.place(src.args[0]);
        if (dst.kind !== "record" || from.kind !== "record" || dst.struct !== from.struct) refuse("a struct assignment between different structs");
        if (dst.readonly) refuse("a store into a read-only array");
        return ["(copy " + dst.region + " " + dst.index + " " + from.region + " " + from.index + ")"];
      }
      const p = this.place(n.args[0]);
      if (p.kind !== "local" && p.kind !== "cell") refuse("assignment to something that is not a variable, an element or a field");
      const v = this.val(n.args[1]);
      if (v.t !== p.t) refuse("the value assigned is not of the target's sort");
      return [this.store(p, v.c)];
    }
    // op= and ++/--: the place is evaluated once
    const out = [];
    let p = this.place(n.args[0]);
    if (p.kind !== "local" && p.kind !== "cell") refuse("++, -- or op= on something that is not a variable, an element or a field");
    if (p.kind === "cell") {
      const fix = (code) => {
        const plain = code.replace(ORIGIN_MARKER, "");
        if (/^[a-z_0-9]+$/.test(plain) || /^\(u64 \d+\)$/.test(plain)) return code;
        const tmp = this.temp("u64", "at");
        out.push("(assign " + tmp + " " + code + ")");
        return tmp;
      };
      p = {...p, index: fix(p.index), ...(p.sub !== undefined ? {sub: fix(p.sub)} : {})};
    }
    const cur = p.kind === "local" ? p.name : p.sub !== undefined ? "(geta " + p.region + " " + p.field + " " + p.index + " " + p.sub + ")" : "(get " + p.region + " " + p.field + " " + p.index + ")";
    const LT = p.t;
    let opcode, rhs, CT;
    if (op === "unary") {
      opcode = n.opcode === "++" ? "+" : "-";
      CT = LT;
      rhs = lit(LT, 1);
    } else {
      opcode = n.opcode.slice(0, -1);
      const r = this.val(n.args[1]);
      CT = opcode === "<<" || opcode === ">>" ? promote(LT) : r.t;
      rhs = r.c;
      if (opcode === "<<" || opcode === ">>") rhs = r.t === CT ? r.c : "(cast " + CT + " " + r.c + ")";
      else if (r.t !== CT) refuse("the right side of " + n.opcode + " is not of its computation sort");
    }
    const S = SIGNED[CT];
    const form = {"+": S ? "cadd" : "add", "-": S ? "csub" : "sub", "*": S ? "cmul" : "mul", "/": S ? "sdiv" : "udiv", "%": S ? "srem" : "urem", "&": "band", "|": "bor", "^": "bxor", "<<": "shl", ">>": S ? "ashr" : "lshr"}[opcode];
    if (!form) refuse("operator " + n.opcode + " is not admitted");
    const left = CT === LT ? cur : "(cast " + CT + " " + cur + ")";
    let value = "(" + form + " " + left + " " + rhs + ")";
    if (CT !== LT) value = "(cast " + LT + " " + value + ")";
    out.push(this.store(p, value));
    return out;
  }
  // ---- statements
  stmts(list) {
    const out = [];
    const loop = this.loops[this.loops.length - 1];
    const inSwitch = loop && loop.isSwitch;
    for (let k = 0; k < list.length; k++) {
      out.push(...this.stmt(list[k]));
      if (loop && k < list.length - 1 && this.mayJump(list[k])) {
        const rest = this.stmts(list.slice(k + 1));
        const flags = [loop.brk, loop.cont].filter(Boolean);
        const test = flags.length === 2 ? "(orelse " + flags[0] + " " + flags[1] + ")" : flags[0];
        if (rest.length) out.push("(if (not " + test + ") " + block(rest) + " (block))");
        return out;
      }
    }
    return out;
  }
  mayJump(n) {
    const walk = (x, inSwitch) => {
      const op = OPNAME(x);
      if (op === "break") return !inSwitch;
      if (op === "continue") return true;
      if (["while", "for", "repeat"].includes(op)) return false;
      if (op === "switch") return x.args.slice(1).some((a) => a.op !== undefined && walk(a, true));
      return x.args.some((a) => a && a.op !== undefined && walk(a, inSwitch));
    };
    return walk(n, false);
  }
  withPre(fullResult, make) { return [...fullResult.pre, make(fullResult.code)]; }
  stmt(n) {
    const out = this.stmtRaw(n);
    return out.map((code) => this.M.mark(n, code, "statement"));
  }
  stmtRaw(n) {
    const op = OPNAME(n);
    switch (op) {
      case "block": {
        this.scope.push();
        const out = this.stmts(n.args);
        this.scope.pop();
        return out;
      }
      case "empty": return [];
      case "declare": return n.args.flatMap((b) => this.bind(b));
      case "branch": {
        const c = this.full(n.args[0], (x) => this.truth(x));
        const then = this.scopedStmt(n.args[1]);
        const other = n.args[2] ? this.scopedStmt(n.args[2]) : [];
        return [...c.pre, "(if " + c.code + " " + block(then) + " " + block(other) + ")"];
      }
      case "while": return this.loop("while", n);
      case "for": return this.loop("for", n);
      case "repeat": return this.loop("repeat", n);
      case "break": {
        const loop = this.loops[this.loops.length - 1];
        if (!loop) refuse("break outside a loop (inside a switch it is admitted only as the last statement of a case)");
        return ["(assign " + loop.brk + " true)"];
      }
      case "continue": {
        const loop = [...this.loops].reverse().find((l) => !l.isSwitch);
        if (!loop) refuse("continue outside a loop");
        return ["(assign " + loop.cont + " true)"];
      }
      case "return": {
        if (!n.args.length) {
          if (this.f.ret.k !== "v") refuse("return without a value in " + this.f.name);
          return ["(return (u64 0))"];
        }
        return this.valueInto(n.args[0], (code, t) => {
          if (t !== this.retT) refuse("the value returned by " + this.f.name + " is not of its sort");
          return "(return " + code + ")";
        });
      }
      case "switch": return this.switchStmt(n);
      case "case": case "default": refuse(op + " outside a switch");
      case "constant": refuse("a constant as a statement");
    }
    return this.exprStmt(n);
  }
  scopedStmt(n) {
    this.scope.push();
    const out = this.stmt(n);
    this.scope.pop();
    return out;
  }
  // a value that may be a ?: chain, stored by make(code, type)
  valueInto(n, make) {
    const x = strip(n);
    if (OPNAME(x) === "choose") {
      const c = this.full(x.args[0], (y) => this.truth(y));
      return [...c.pre, "(if " + c.code + " " + block(this.valueInto(x.args[1], make)) + " " + block(this.valueInto(x.args[2], make)) + ")"];
    }
    let t;
    const r = this.full(n, (y) => { const v = this.val(y); t = v.t; return v.c; });
    return [...r.pre, make(r.code, t)];
  }
  bind(b) {
    const ty = parseSort(b.sort);
    if (ty.k === "s") {
      const tname = this.local("v_", b.name, ty.t);
      const out = b.args.length ? this.valueInto(b.args[0], (code, t) => {
        if (t !== ty.t) refuse("the initial value of " + b.name + " is not of its sort");
        return "(assign " + tname + " " + code + ")";
      }) : [];
      this.scope.set(b.name, {kind: "local", tname, t: ty.t});
      return out;
    }
    if (ty.k === "a") {
      if (this.M.recursive.has(this.f.name)) refuse("a local array in a recursive function is refused: its storage is one arena");
      const tname = this.M.unique("l_", this.f.name + "_" + b.name);
      const d = this.M.region(tname, {...ty, c: false}, null, b.name);
      this.scope.set(b.name, {kind: "region", ...d});
      const out = [];
      if (b.args.length) {
        const agg = b.args[0];
        if (OPNAME(agg) !== "aggregate") refuse("an array is initialised with a list");
        if (d.store !== "bytes" && d.store !== "cells") refuse("this local array cannot be initialised");
        const field = d.store === "bytes" ? "byte" : "v";
        agg.args.forEach((x, k) => {
          const r = this.full(x, (y) => { const v = this.val(y); if (v.t !== d.elem) refuse("an initial value of " + b.name + " is not of its sort"); return v.c; });
          out.push(...r.pre, "(put " + tname + " " + field + " (u64 " + k + ") " + r.code + ")");
        });
        if (agg.args.length < ty.n) {
          const k = this.temp("u64", "k");
          out.push("(for " + (ty.n - agg.args.length) + " " + k + " (u64 " + agg.args.length + ") (u64 " + ty.n + ") (block (put " + tname + " " + field + " " + k + " " + lit(d.elem, 0) + ")))");
        }
      }
      return out;
    }
    refuse("a local variable of sort " + b.sort + " is refused");
  }
  exprStmt(n) {
    if (ASSIGNING(n)) {
      if (OPNAME(n) === "binary") {
        const target = n.args[0];
        const rhs = strip(n.args[1]);
        if (OPNAME(rhs) === "choose" && parseSort(n.sort).k === "s") {
          this.checkFull(n);
          const where = this.full(target, (x) => this.place(x));
          if (where.pre.length) refuse("an assignment inside the target of an assignment whose value is ?: is refused: write it as a statement");
          const p = where.code;
          if (p.kind !== "local" && p.kind !== "cell") refuse("assignment to something that is not a variable, an element or a field");
          return this.valueInto(rhs, (code, t) => { if (t !== p.t) refuse("the value assigned is not of the target's sort"); return this.store(p, code); });
        }
      }
      const r = this.full(n, (x) => this.assignStatements(x));
      return [...r.pre, ...r.code];
    }
    if (OPNAME(n) === "invoke") {
      let isVoid, t;
      const r = this.full(n, (x) => { const v = this.call(x); isVoid = v.isVoid; t = v.t; return v.c; });
      return [...r.pre, "(assign " + this.drop(t) + " " + r.code + ")"];
    }
    const r = this.full(n, (x) => { const v = this.val(x); this.lastT = v.t; return v.c; });
    return [...r.pre, "(assign " + this.drop(this.lastT) + " " + r.code + ")"];
  }
  boundOf() {
    const list = this.M.bounds[this.f.name] || [];
    const k = this.loopCount++;
    const b = list[k] ?? this.M.opts.bound;
    if (!b) refuse("loop " + (k + 1) + " of " + this.f.name + " has no stated bound (the MCIR states none and no --bound was given)");
    if (!(Number.isInteger(b) && b >= 1 && b <= 150000000)) refuse("a loop bound is 1..150000000");
    return b;
  }
  loop(kind, n) {
    const N = this.boundOf();
    const id = this.loopCount;
    const body = kind === "repeat" ? n.args[0] : kind === "while" ? n.args[1] : n.args[4];
    const condNode = kind === "repeat" ? n.args[1] : kind === "while" ? n.args[0] : n.args[2];
    const hasBreak = (() => {
      const walk = (x, inner) => {
        const op = OPNAME(x);
        if (op === "break") return !inner;
        if (["while", "for", "repeat", "switch"].includes(op)) return x.args.some((a) => a.op !== undefined && walk(a, true));
        return x.args.some((a) => a && a.op !== undefined && walk(a, inner));
      };
      return walk(body, false);
    })();
    const hasContinue = (() => {
      const walk = (x) => {
        const op = OPNAME(x);
        if (op === "continue") return true;
        if (["while", "for", "repeat"].includes(op)) return false;
        return x.args.some((a) => a && a.op !== undefined && walk(a));
      };
      return walk(body);
    })();
    const out = [];
    if (kind === "for") this.scope.push();
    // canonical for: (for N v FROM TO ...)
    if (kind === "for") {
      const canon = this.canonicalFor(n, hasBreak);
      if (canon) {
        const loop = {brk: null, cont: hasContinue ? this.temp("bool", "cont" + id) : null};
        const from = this.full(canon.from, (x) => { const v = this.val(x); if (v.t !== canon.t) refuse("the start of a loop is not of its variable's sort"); return v.c; });
        if (canon.declare) {
          const tname = this.local("v_", canon.name, canon.t);
          this.scope.set(canon.name, {kind: "local", tname, t: canon.t});
        }
        const v = this.scope.get(canon.name) || this.resolve(canon.name);
        const to = this.full(canon.to, (x) => { const y = this.val(x); if (y.t !== canon.t) refuse("the end of a loop is not of its variable's sort"); return y.c; });
        if (to.pre.length) throw new Error("canonical for with a hoisted test");
        this.loops.push(loop);
        this.scope.push();
        const inner = this.stmt(body);
        this.scope.pop();
        this.loops.pop();
        out.push(...from.pre, "(for " + N + " " + v.tname + " " + from.code + " " + to.code + " " + block([...(loop.cont ? ["(assign " + loop.cont + " false)"] : []), ...inner]) + ")");
        this.scope.pop();
        return out;
      }
      const init = n.args[0];
      if (OPNAME(init) === "declare") out.push(...this.stmt(init));
      else if (OPNAME(init) !== "empty") out.push(...this.exprStmt(init));
    }
    const loop = {brk: hasBreak ? this.temp("bool", "brk" + id) : null, cont: hasContinue ? this.temp("bool", "cont" + id) : null};
    if (loop.brk) out.push("(assign " + loop.brk + " false)");
    const cond = OPNAME(condNode) === "empty" ? {pre: [], code: "true"} : this.full(condNode, (x) => this.truth(x));
    this.loops.push(loop);
    this.scope.push();
    const inner = this.stmt(body);
    this.scope.pop();
    this.loops.pop();
    const post = kind === "for" && OPNAME(n.args[3]) !== "empty" ? this.exprStmt(n.args[3]) : [];
    const head = loop.cont ? ["(assign " + loop.cont + " false)"] : [];
    const guarded = (list) => (loop.brk && list.length ? ["(if (not " + loop.brk + ") " + block(list) + " (block))"] : list);
    if (kind !== "repeat" && !cond.pre.length) {
      const test = loop.brk ? "(andthen (not " + loop.brk + ") " + cond.code + ")" : cond.code;
      out.push("(while " + N + " " + test + " " + block([...head, ...inner, ...guarded(post)]) + ")");
    } else {
      const go = this.temp("bool", "go" + id);
      const again = [...post, ...cond.pre, "(assign " + go + " " + cond.code + ")"];
      if (kind === "repeat") out.push("(assign " + go + " true)");
      else out.push(...cond.pre, "(assign " + go + " " + cond.code + ")");
      const tail = loop.brk ? ["(if (not " + loop.brk + ") " + block(again) + " " + block(["(assign " + go + " false)"]) + ")"] : again;
      out.push("(while " + N + " " + go + " " + block([...head, ...inner, ...tail]) + ")");
    }
    if (kind === "for") this.scope.pop();
    return out;
  }
  canonicalFor(n, hasBreak) {
    if (hasBreak) return null;
    const [init, , cond, post, body] = n.args;
    let name, from, declare = false, t;
    if (OPNAME(init) === "declare" && init.args.length === 1 && init.args[0].args.length === 1) {
      const b = init.args[0];
      const ty = parseSort(b.sort);
      if (ty.k !== "s" || OPNAME(strip(b.args[0])) === "choose") return null;
      name = b.name; from = b.args[0]; declare = true; t = ty.t;
    } else if (OPNAME(init) === "binary" && init.opcode === "=" && OPNAME(strip(init.args[0])) === "read") {
      name = strip(init.args[0]).symbol;
      const s = this.scope.get(name);
      if (!s || s.kind !== "local") return null;
      from = init.args[1]; t = s.t;
      if (OPNAME(strip(from)) === "choose") return null;
    } else return null;
    if (OPNAME(cond) !== "binary" || cond.opcode !== "<") return null;
    const left = cond.args[0];
    if (!(OPNAME(left) === "coerce" && left.castKind === "LValueToRValue" && OPNAME(left.args[0]) === "read" && left.args[0].symbol === name)) return null;
    if (tt(left.sort) !== t) return null;
    if (hasNode(cond.args[1], (x) => ASSIGNING(x) || (OPNAME(x) === "read" && x.symbol === name))) return null;
    if (hasNode(from, (x) => ASSIGNING(x))) return null;
    const one = (x) => { x = strip(x); while (OPNAME(x) === "coerce" || OPNAME(x) === "convert") x = strip(x.args[0]); return (OPNAME(x) === "integer" || OPNAME(x) === "character") && BigInt(x.value) === 1n; };
    const isVar = (x) => OPNAME(strip(x)) === "read" && strip(x).symbol === name;
    if (!((OPNAME(post) === "unary" && post.opcode === "++" && isVar(post.args[0])) || (OPNAME(post) === "update" && post.opcode === "+=" && isVar(post.args[0]) && one(post.args[1])))) return null;
    if (hasNode(body, (x) => ASSIGNING(x) && OPNAME(strip(x.args[0])) === "read" && strip(x.args[0]).symbol === name)) return null;
    if (hasNode(body, (x) => OPNAME(x) === "bind" && x.name === name)) return null;
    return {name, from, to: cond.args[1], declare, t};
  }
  switchStmt(n) {
    const t = (() => { const c = strip(n.args[0]); return tt(c.sort || "int"); })();
    const c = this.full(n.args[0], (x) => { const v = this.val(x); return v.c; });
    const sw = this.temp(t, "sw");
    const groups = [];
    let current = null;
    const body = n.args[1];
    if (OPNAME(body) !== "block") refuse("the body of a switch is a block");
    const label = (x) => {
      const op = OPNAME(x);
      if (op === "case") {
        if (!current || current.stmts.length) { current = {labels: [], stmts: []}; groups.push(current); }
        let v = strip(x.args[0]);
        if (OPNAME(v) === "constant") v = strip(v.args[0]);
        while (OPNAME(v) === "coerce" || OPNAME(v) === "convert") v = strip(v.args[0]);
        if (OPNAME(v) !== "integer" && OPNAME(v) !== "character") refuse("a case label is an integer constant");
        current.labels.push(BigInt(v.value));
        label(x.args[1]);
        return;
      }
      if (op === "default") {
        if (!current || current.stmts.length) { current = {labels: [], stmts: []}; groups.push(current); }
        current.isDefault = true;
        label(x.args[0]);
        return;
      }
      if (!current) refuse("a statement before the first case of a switch is never run and is refused");
      current.stmts.push(x);
    };
    body.args.forEach(label);
    groups.forEach((g, k) => {
      const last = g.stmts[g.stmts.length - 1];
      if (last && OPNAME(last) === "break") g.stmts.pop();
      else if (!(last && (OPNAME(last) === "return" || OPNAME(last) === "continue")) && k < groups.length - 1) refuse("falling through from one case into the next is refused: end each case with break, continue or return");
    });
    const stray = groups.some((g) => g.stmts.some((s) => hasNode(s, (x) => OPNAME(x) === "break", (x) => ["while", "for", "repeat", "switch"].includes(OPNAME(x)))));
    const enclosing = [...this.loops].reverse().find((l) => !l.isSwitch);
    const ctx = stray ? {brk: this.temp("bool", "sbrk"), cont: enclosing ? enclosing.cont : null, isSwitch: true} : null;
    if (ctx) this.loops.push(ctx);
    this.scope.push();
    const lowered = groups.map((g) => ({g, code: this.stmts(g.stmts)}));
    this.scope.pop();
    if (ctx) this.loops.pop();
    const def = lowered.find((x) => x.g.isDefault);
    let chain = def ? def.code : [];
    for (let k = lowered.length - 1; k >= 0; k--) {
      const x = lowered[k];
      if (x.g.isDefault) continue;
      const tests = x.g.labels.map((v) => "(eq " + sw + " " + lit(t, v) + ")");
      const test = tests.reduce((a, b) => "(orelse " + a + " " + b + ")");
      chain = ["(if " + test + " " + block(x.code) + " " + block(chain) + ")"];
    }
    return [...c.pre, "(assign " + sw + " " + c.code + ")", ...(ctx ? ["(assign " + ctx.brk + " false)"] : []), ...chain];
  }
  lower() {
    const body = this.stmt(this.f.body);
    const last = body[body.length - 1];
    if (!last || !last.replace(ORIGIN_MARKER, "").startsWith("(return ")) body.push("(return " + lit(this.retT, 0) + ")");
    return "(fn " + this.f.tname + " (params" + (this.params.length ? " " + this.params.join(" ") : "") + ") (locals" + (this.locals.length ? " " + this.locals.join(" ") : "") + ") (returns " + this.retT + ")\n" + indent(block(body)) + ")";
  }
}

function recursiveSet(M) {
  const edges = new Map();
  for (const f of M.fns.values()) {
    const out = new Set();
    hasNode(f.body, (x) => {
      if (OPNAME(x) === "invoke") {
        const c = strip(x.args[0]);
        const r = OPNAME(c) === "coerce" ? strip(c.args[0]) : c;
        if (OPNAME(r) === "read" && M.fns.has(r.symbol)) out.add(r.symbol);
      }
      return false;
    });
    edges.set(f.name, out);
  }
  const rec = new Set();
  for (const start of edges.keys()) {
    const seen = new Set(), stack = [...edges.get(start)];
    while (stack.length) {
      const x = stack.pop();
      if (x === start) { rec.add(start); break; }
      if (seen.has(x)) continue;
      seen.add(x);
      stack.push(...edges.get(x));
    }
  }
  return rec;
}

const HELPERS = {
  getchar: "(fn pg_getchar (params) (locals (p u64)) (returns i32)\n (block\n  (assign p (get pg_io m_in (u64 0)))\n  (if (lt p (len input)) (block\n   (put pg_io m_in (u64 0) (add p (u64 1)))\n   (return (cast i32 (get input byte p)))) (block))\n  (return (i32 -1))))",
  putchar: "(fn pg_putchar (params (c i32)) (locals (p u64)) (returns i32)\n (block\n  (assign p (get pg_io m_out (u64 0)))\n  (put output byte p (cast u8 c))\n  (put pg_io m_out (u64 0) (add p (u64 1)))\n  (return (band c (i32 255)))))",
  truth: "(fn pg_truth (params (b bool)) (locals) (returns i32)\n (block\n  (if b (block (return (i32 1))) (block))\n  (return (i32 0))))",
};

export function lower(mcir, options) {
  const M = new Module(mcir, options);
  M.recursive = recursiveSet(M);
  if (M.recursive.size && M.opts.depth === undefined) refuse("recursion (" + [...M.recursive].sort().join(", ") + ") needs a stated bound on call depth: /* mosaic: depth=N */");
  M.scans = summaries(M);
  const fns = [...M.fns.values()].map((f) => M.mark(f.node, new Fn(M, f).lower(), "function"));
  const exitFn = M.opts.status === "byte"
    ? "(fn pg_exit (params (r i32)) (locals (n u64)) (returns u64)\n (block\n  (assign n (get pg_io m_out (u64 0)))\n  (put output byte n (cast u8 r))\n  (return (add n (u64 1)))))"
    : "(fn pg_exit (params (r i32)) (locals) (returns u64)\n (block\n  (if (eq r (i32 0)) (block (return (get pg_io m_out (u64 0)))) (block))\n" +
      Array.from({length: 20}, (_, k) => "  (if (eq r (i32 " + (k + 12) + ")) (block (require false " + (k + 12) + ")) (block))\n").join("") +
      "  (require false)\n  (return (u64 0))))";
  const entry = "(fn pg_entry (params) (locals (pg_k u64) (r i32)) (returns u64)\n" + indent(block([...M.prologue, "(assign r (call " + M.fns.get("main").tname + "))", "(return (call pg_exit r))"])) + ")";
  const name = sanitize(M.opts.name).replace(/[^a-z0-9_]/g, "_");
  const header = "(module " + name + " (profile sh2) (entry pg_entry)\n (fuel " + M.opts.fuel + ") (effects bounded_stream) (input " + M.opts.input + ") (output " + (M.opts.output + (M.opts.status === "byte" ? 1 : 0)) + ")" + (M.opts.depth !== undefined ? " (depth " + M.opts.depth + ")" : "");
  const parts = [header, " (arena pg_io 1 (record (m_in u64) (m_out u64)))", ...M.arenas.map((a) => " " + a), ...M.data.map(indent),
    ...fns.map(indent), ...[...M.helpers].sort().map((h) => indent(HELPERS[h])), indent(exitFn), indent(entry)];
  const annotated = parts.join("\n") + ")\n";
  return M.origins ? removeOriginMarkers(annotated, M.origins, options.originSpans) : annotated;
}

// Returns the same Tessera text as lower(), plus locations for its generated forms.
export function lowerWithLocations(mcir, options = {}) {
  const spans = [];
  return {tessera: lower(mcir, {...options, originSpans: spans}), spans};
}
