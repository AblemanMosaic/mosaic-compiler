// Random well-typed Calima programs for differential testing (used by calima/test.mjs).
//
// A program is built as an AST (the shape calima.mjs parses to, without positions) and written
// out either in canonical form or "loose": with only the parentheses the grammar needs, and
// with comments, blank lines and extra spaces, so that the parser's precedence rules are
// exercised too. Everything is drawn from a seeded generator: a seed gives the same programs
// on every machine.

import { TYPES, MATHS, print, effectsOf, effectsText } from "./calima.mjs";

// xorshift32: small, fast, the same on every platform
export function prng(seed) {
  let s = (seed >>> 0) || 0x9e3779b9;
  const next = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; };
  const below = n => next() % n;
  return {
    next, below,
    chance: p => next() < p * 4294967296,
    pick: list => list[below(list.length)],
    range: (lo, hi) => lo + below(hi - lo + 1),
    bits: n => { let v = 0n; for (let k = 0; k < n; k += 32) v = (v << 32n) | BigInt(next()); return BigInt.asUintN(n, v); },
  };
}

const NAMES = ["a", "b", "c", "d", "n", "m", "k", "x", "y", "z", "t", "u", "v", "w", "acc", "total", "count", "lo", "hi", "i2"];
const FUNCTION_NAMES = ["alpha", "beta", "gamma", "delta", "helper", "combine", "scale", "pick_one", "f1", "f2"];

// a value of the type: small ones most often, the edges of the type often enough to overflow
export function randomValue(rng, type, edge = 0.3) {
  const { min, max, signed } = TYPES[type];
  if (rng.chance(edge)) {
    const edges = [min, max, 0n, 1n, max - 1n, min + 1n, max / 2n, max / 2n + 1n];
    if (signed) edges.push(-1n, -2n, min / 2n);
    return rng.pick(edges);
  }
  if (rng.chance(0.75)) {
    const v = BigInt(rng.below(13));
    return signed && rng.chance(0.3) ? -v : v;
  }
  const width = type === "u8" ? 8 : type === "i32" || type === "u32" ? 32 : 64;
  const raw = rng.bits(width) >> BigInt(rng.below(width));
  const v = signed ? BigInt.asIntN(width, rng.chance(0.5) ? raw : -raw) : raw;
  return v < min ? min : v > max ? max : v;
}

// options: {r001: true} keeps to Calima R001 (one function, i32 or u64, no calls)
export function randomProgram(rng, options = {}) {
  const r001 = !!options.r001;
  const type = r001 ? rng.pick(["i32", "u64"]) : rng.pick(["i32", "i32", "u64", "u64", "i64", "u8", "u32"]);
  const count = r001 ? 1 : rng.pick([1, 1, 1, 2, 2, 3]);
  const functions = [];
  const pool = [...FUNCTION_NAMES];
  const names = Array.from({ length: count }, () => pool.splice(rng.below(pool.length), 1)[0]);
  // the entry is the function named main wherever it stands, or else the last one
  if (!r001 && rng.chance(0.3)) names[rng.below(count)] = "main";
  for (const name of names) functions.push(randomFunction(rng, name, type, functions));
  return { kind: "module", functions };
}

function randomFunction(rng, name, type, earlier) {
  const { signed } = TYPES[type];
  const pool = [...NAMES];
  const take = () => pool.splice(rng.below(pool.length), 1)[0];
  const params = Array.from({ length: rng.pick([0, 1, 1, 2, 2, 2, 3, 4]) }, () => ({ name: take(), type }));
  const locals = [];
  const scope = params.map(v => v.name);
  const callees = earlier.filter(f => f.type === type);
  const int = v => ({ kind: "int", value: v });
  const node = (kind, ...args) => ({ kind, args });

  function integer(depth) {
    if (depth <= 0 || rng.chance(0.3)) {
      if (scope.length && rng.chance(0.6)) return { kind: "var", name: rng.pick(scope) };
      return int(randomValue(rng, type, 0.08));
    }
    const r = rng.below(100);
    if (r < 30) return node("add", integer(depth - 1), integer(depth - 1));
    if (r < 52) return node("sub", integer(depth - 1), integer(depth - 1));
    if (r < 68) return node("mul", integer(depth - 1), integer(depth - 1));
    if (r < 76) return node("div", integer(depth - 1), divisor(depth - 1));
    if (r < 84) return node("mod", integer(depth - 1), divisor(depth - 1));
    if (r < 88) {
      // minus on a literal is a literal (the parser folds it), so a neg node never holds one
      const inner = integer(depth - 1);
      return inner.kind !== "int" ? node("neg", inner) : signed && inner.value !== TYPES[type].min ? int(-inner.value) : inner;
    }
    if (callees.length) {
      const f = rng.pick(callees);
      return { kind: "call", name: f.name, args: f.params.map(() => integer(Math.min(depth - 1, 1))) };
    }
    return node("add", integer(depth - 1), integer(depth - 1));
  }
  // a divisor is a non-zero literal most of the time, so that halt 6 stays the exception
  function divisor(depth) {
    if (rng.chance(0.6)) {
      const v = BigInt(rng.range(1, 9));
      return int(signed && rng.chance(0.25) ? -v : v);
    }
    return integer(depth);
  }
  function boolean(depth) {
    const r = rng.below(100);
    if (depth <= 0 || r < 55) return node(rng.pick(["eq", "ne", "lt", "le", "gt", "ge"]), integer(Math.min(depth, 2) - 1), integer(Math.min(depth, 2) - 1));
    if (r < 70) return node("and", boolean(depth - 1), boolean(depth - 1));
    if (r < 85) return node("or", boolean(depth - 1), boolean(depth - 1));
    if (r < 93) return node("not", boolean(depth - 1));
    if (r < 96) return { kind: "bool", value: rng.chance(0.5) };
    return node(rng.pick(["eq", "ne"]), boolean(depth - 1), boolean(depth - 1));
  }

  const requires = [];
  if (rng.chance(0.2) && params.length) {
    // usually true, now and then a free condition
    const p = { kind: "var", name: rng.pick(params).name };
    requires.push(rng.chance(0.7) ? node("ne", p, int(randomValue(rng, type, 0.5))) : boolean(1));
  }
  for (let k = rng.pick([0, 1, 1, 2, 2, 3, 4]); k > 0; k--) {
    const v = { name: take(), type, init: integer(rng.pick([0, 0, 1, 2])) };
    locals.push(v);
    scope.push(v.name);
  }
  const assignable = locals.map(v => v.name);

  function statements(depth, room) {
    const out = [];
    for (let k = rng.range(0, 3); k > 0 && assignable.length; k--) {
      const r = rng.below(100);
      if (r < 55 || depth >= 3) out.push({ kind: "assign", name: rng.pick(assignable), value: integer(rng.pick([1, 2, 2, 3])) });
      else if (r < 75) {
        const then = statements(depth + 1, room);
        const otherwise = rng.chance(0.5) ? statements(depth + 1, room) : [];
        if (rng.chance(0.12)) then.push({ kind: "return", value: integer(2) });
        if (!then.length) then.push({ kind: "assign", name: rng.pick(assignable), value: integer(1) });
        out.push({ kind: "if", test: boolean(2), then, else: otherwise });
      } else if (room > 0) {
        const counter = rng.pick(assignable);
        const bound = rng.range(1, 9);
        const limit = BigInt(rng.chance(0.85) ? rng.range(bound + 2, 14) : rng.range(1, bound));
        const body = statements(depth + 1, room - 1);
        const counted = rng.chance(0.8);
        if (counted) body.push({ kind: "assign", name: counter, value: node("add", { kind: "var", name: counter }, int(1n)) });
        else if (!body.length) body.push({ kind: "assign", name: counter, value: integer(1) });
        const test = counted ? node("lt", { kind: "var", name: counter }, int(BigInt(bound))) : boolean(1);
        if (counted) out.push({ kind: "assign", name: counter, value: int(0n) });
        out.push({ kind: "while", test, limit, body });
      }
    }
    return out;
  }
  const body = statements(0, 2);
  if (rng.chance(0.15)) {
    // every path returns without a final return line: the lowering must add its own
    body.push({ kind: "if", test: boolean(2), then: [{ kind: "return", value: integer(2) }], else: [{ kind: "return", value: integer(2) }] });
  } else body.push({ kind: "return", value: integer(rng.pick([1, 2, 3, 3, 4])) });
  return { kind: "function", name, type, params, requires, locals, body };
}

// ---- loose text --------------------------------------------------------------------------------

const LEVEL = { or: 1, and: 2, eq: 3, ne: 3, lt: 3, le: 3, gt: 3, ge: 3, add: 5, sub: 5, mul: 6, fdiv: 6 };
const SYMBOL = { add: "+", sub: "-", mul: "*", fdiv: "/", eq: "==", ne: "!=", lt: "<", le: "<=", gt: ">", ge: ">=", and: "and", or: "or" };

// The expression with only the parentheses needed to read back as the same tree.
// `min` is the lowest operator level that may stand bare here; `follow` is the level of the
// operator that may come right after it (0: none). A bare `not` takes everything up to the
// next and/or, so it needs parentheses when a comparison could follow.
function loose(e, min, follow) {
  switch (e.kind) {
    case "int": return e.value.toString();
    case "float": return e.text;
    case "bool": return e.value ? "true" : "false";
    case "var": return e.name;
    case "call": case "math": return e.name + "(" + e.args.map(a => loose(a, 0, 0)).join(", ") + ")";
    case "conv": return e.to + "(" + loose(e.args[0], 0, 0) + ")";
    case "index": return e.name + "[" + loose(e.args[0], 0, 0) + "]";
    case "length": return "length(" + e.name + ")";
    case "div": case "mod": return (e.kind === "div" ? "quotient" : "remainder") + "(" + e.args.map(a => loose(a, 0, 0)).join(", ") + ")";
    case "neg": {
      const inner = e.args[0];
      return ["var", "call", "div", "mod", "math", "conv", "index", "length"].includes(inner.kind) ? "-" + loose(inner, 9, 0) : "-(" + loose(inner, 0, 0) + ")";
    }
    case "not":
      return follow >= 3 ? "(not " + loose(e.args[0], 3, 0) + ")" : "not " + loose(e.args[0], 3, follow);
  }
  const level = LEVEL[e.kind];
  if (level < min) return "(" + loose(e, 0, 0) + ")";
  // a comparison takes no bare comparison on either side
  return loose(e.args[0], level === 3 ? 4 : level, level) + " " + SYMBOL[e.kind] + " " + loose(e.args[1], level + 1, follow);
}

// Calima text of the program. style "canonical": as print gives it. "bare": only the needed
// parentheses, with blank lines and stray spaces. "loose": bare, and comments too.
export function write(ast, rng, style = "canonical") {
  if (style === "canonical") return print(ast);
  const comments = style === "loose";
  const rows = [];
  const noise = () => {
    if (rng.chance(0.05)) rows.push("");
    if (comments && rng.chance(0.05)) rows.push(" ".repeat(rng.below(9)) + "# a comment line");
  };
  const add = (depth, s) => {
    noise();
    rows.push(" ".repeat(depth) + s + (comments && rng.chance(0.06) ? "   # note" : rng.chance(0.05) ? "  " : ""));
  };
  const ex = e => loose(e, 0, 0);
  const block = (list, depth) => {
    for (const s of list) {
      if (s.kind === "return") add(depth, "return " + ex(s.value));
      else if (s.kind === "assign") add(depth, s.name + (rng.chance(0.2) ? "=" : " = ") + ex(s.value));
      else if (s.kind === "put") add(depth, s.name + "[" + ex(s.index) + (rng.chance(0.2) ? "]=" : "] = ") + ex(s.value));
      else if (s.kind === "while") { add(depth, "while " + ex(s.test) + " limit " + s.limit + ":"); block(s.body, depth + 4); }
      else if (s.kind === "for") { add(depth, "for " + s.name + " from " + ex(s.from) + " to " + ex(s.to) + " limit " + s.limit + ":"); block(s.body, depth + 4); }
      else {
        add(depth, "if " + ex(s.test) + ":");
        block(s.then, depth + 4);
        if (s.else.length) { add(depth, "else:"); block(s.else, depth + 4); }
      }
    }
  };
  ast.functions.forEach(fn => {
    add(0, "function " + fn.name + "(" + fn.params.map(v => v.name + ": " + v.type).join(", ") + ") -> " + fn.type + ":");
    fn.requires.forEach(e => add(4, "require " + ex(e)));
    add(4, effectsText(fn));
    fn.locals.forEach(v => add(4, "var " + v.name + ": " + v.type + (v.size === undefined ? "" : "[" + v.size + "]") + " = " + ex(v.init)));
    block(fn.body, 4);
  });
  return rows.join(rng.chance(0.3) ? "\r\n" : "\n") + (rng.chance(0.5) ? "\n" : "");
}

// Argument sets for the entry function: mostly values of the type, edges included; now and
// then a value outside the type (halt 12) or one argument too few (halt 4).
export function randomArguments(rng, entry) {
  const { min, max, signed } = TYPES[entry.type];
  const args = entry.params.map(() => {
    if (rng.chance(0.012)) return signed ? rng.pick([max + 1n, min - 1n, (1n << 63n) - 1n, -(1n << 63n)]) : rng.pick([max + 1n, (1n << 64n) - 1n, -1n]);
    return randomValue(rng, entry.type, 0.22);
  });
  if (args.length && rng.chance(0.008)) args.pop();
  return args;
}

// ---- r009: f64, arrays, bytes in and out, for --------------------------------------------------
//
// A second generator, for the forms added in r009. randomProgram above is left as it was, so
// that its programs (and their Tessera text) stay the ones of r008.

const FLOAT_TEXTS = ["0.0", "1.0", "0.5", "2.5", "3.25", "7.0", "100.0", "0.1", "1.0e-3", "1.0e10", "1.5e300", "2.0e-300",
  "1647099.0", "255.0", "4294967296.0", "9223372036854775808.0"];
const FLOAT_ARGUMENTS = [0, -0, 1, -1, 0.5, 2.5, -2.5, 3.5, 0.1, 255.9, 256, -0.9, 1e10, 1e300, -1e300, 5e-324, 1e-310, 123456.789,
  1647099.5, 1647100, 4294967295.5, 4294967296, 2147483647.5, -2147483648.5, 9223372036854774784, 9223372036854775808,
  -9223372036854775808, 18446744073709551615, Infinity, -Infinity, NaN];

export function randomProgram9(rng, requestedCount) {
  const type = rng.pick(["i32", "u64", "i64", "u8", "u32"]);
  const count = requestedCount ?? rng.pick([1, 1, 2]);
  if (!Number.isInteger(count) || count < 1 || count > FUNCTION_NAMES.length)
    throw new RangeError("randomProgram9 function count outside name pool");
  const pool = [...FUNCTION_NAMES];
  const names = Array.from({ length: count }, () => pool.splice(rng.below(pool.length), 1)[0]);
  const functions = [];
  names.forEach((name, k) => functions.push(randomFunction9(rng, name, type, functions, k === count - 1)));
  return { kind: "module", functions };
}

function randomFunction9(rng, name, type, earlier, isEntry) {
  const { signed } = TYPES[type];
  const pool = [...NAMES];
  const take = () => pool.splice(rng.below(pool.length), 1)[0];
  const effects = {};
  if (isEntry && rng.chance(0.4)) effects.input = rng.range(1, 12);
  if (isEntry && rng.chance(0.4)) effects.output = rng.range(1, 12);
  const params = effects.input !== undefined ? []
    : Array.from({ length: rng.pick([0, 1, 1, 2, 2, 3]) }, () => ({ name: take(), type: rng.chance(0.4) ? "f64" : type }));
  const result = effects.output !== undefined || rng.chance(0.6) ? type : "f64";
  const ints = params.filter(v => v.type !== "f64").map(v => v.name);       // readable scalars
  const floats = params.filter(v => v.type === "f64").map(v => v.name);
  const arrays = { [type]: [], f64: [] };                                    // {name, size}
  const int = v => ({ kind: "int", value: v });
  const variable = n => ({ kind: "var", name: n });
  const node = (kind, ...args) => ({ kind, args });
  const floatLiteral = () => {
    const text = (rng.chance(0.3) ? "-" : "") + rng.pick(FLOAT_TEXTS);
    return { kind: "float", text, value: Number(text) };
  };
  // an index: most often inside the array
  const indexFor = size => {
    const r = rng.below(100);
    if (r < 65) return int(BigInt(rng.below(size)));
    if (r < 85) return node("mod", integer(1), int(BigInt(size)));
    return integer(1);
  };

  function integer(depth) {
    if (depth <= 0 || rng.chance(0.3)) {
      if (ints.length && rng.chance(0.6)) return variable(rng.pick(ints));
      return int(randomValue(rng, type, 0.08));
    }
    const r = rng.below(100);
    if (r < 22) return node("add", integer(depth - 1), integer(depth - 1));
    if (r < 38) return node("sub", integer(depth - 1), integer(depth - 1));
    if (r < 48) return node("mul", integer(depth - 1), integer(depth - 1));
    if (r < 53) return node("div", integer(depth - 1), int(BigInt(rng.range(1, 9))));
    if (r < 58) return node("mod", integer(depth - 1), rng.chance(0.8) ? int(BigInt(rng.range(1, 9))) : integer(depth - 1));
    if (r < 62) {
      const inner = integer(depth - 1);
      return inner.kind !== "int" ? node("neg", inner) : signed && inner.value !== TYPES[type].min ? int(-inner.value) : inner;
    }
    if (r < 74) {
      const from = [...arrays[type]];
      if (effects.input !== undefined) from.push({ name: "input", size: effects.input });
      if (from.length) { const a = rng.pick(from); return { kind: "index", name: a.name, args: [indexFor(a.size)] }; }
    } else if (r < 79) {
      const from = arrays[type].concat(arrays.f64).map(a => a.name);
      if (effects.input !== undefined) from.push("input");
      if (from.length) return { kind: "length", name: rng.pick(from) };
    } else if (r < 90) return { kind: "conv", to: type, args: [float(depth - 1)] };
    else {
      const callees = earlier.filter(f => f.type === type);
      if (callees.length) return call(rng.pick(callees), depth);
    }
    return node("add", integer(depth - 1), integer(depth - 1));
  }
  function float(depth) {
    if (depth <= 0 || rng.chance(0.3)) {
      if (floats.length && rng.chance(0.6)) return variable(rng.pick(floats));
      return floatLiteral();
    }
    const r = rng.below(100);
    if (r < 18) return node("add", float(depth - 1), float(depth - 1));
    if (r < 32) return node("sub", float(depth - 1), float(depth - 1));
    if (r < 46) return node("mul", float(depth - 1), float(depth - 1));
    if (r < 56) return node("fdiv", float(depth - 1), float(depth - 1));
    if (r < 61) {
      // minus on a literal is a literal (the parser folds it), so a neg node never holds one
      const inner = float(depth - 1);
      if (inner.kind !== "float") return node("neg", inner);
      const text = inner.text.startsWith("-") ? inner.text.slice(1) : "-" + inner.text;
      return { kind: "float", text, value: Number(text) };
    }
    if (r < 76) return { kind: "math", name: rng.pick(Object.keys(MATHS).filter(m => MATHS[m] === 1)), args: [float(depth - 1)] };
    if (r < 80) return { kind: "math", name: "ffma", args: [float(depth - 1), float(depth - 1), float(depth - 1)] };
    if (r < 90) return { kind: "conv", to: "f64", args: [integer(depth - 1)] };
    if (r < 96) {
      if (arrays.f64.length) { const a = rng.pick(arrays.f64); return { kind: "index", name: a.name, args: [indexFor(a.size)] }; }
    } else {
      const callees = earlier.filter(f => f.type === "f64");
      if (callees.length) return call(rng.pick(callees), depth);
    }
    return node("mul", float(depth - 1), float(depth - 1));
  }
  const call = (f, depth) => ({ kind: "call", name: f.name, args: f.params.map(v => v.type === "f64" ? float(Math.min(depth - 1, 1)) : integer(Math.min(depth - 1, 1))) });
  function boolean(depth) {
    const r = rng.below(100);
    const small = Math.min(depth, 2) - 1;
    if (depth <= 0 || r < 35) return node(rng.pick(["eq", "ne", "lt", "le", "gt", "ge"]), integer(small), integer(small));
    if (r < 60) return node(rng.pick(["eq", "ne", "lt", "le", "gt", "ge"]), float(small + 1), float(small + 1));
    if (r < 72) return node("and", boolean(depth - 1), boolean(depth - 1));
    if (r < 84) return node("or", boolean(depth - 1), boolean(depth - 1));
    if (r < 93) return node("not", boolean(depth - 1));
    if (r < 96) return { kind: "bool", value: rng.chance(0.5) };
    return node(rng.pick(["eq", "ne"]), boolean(depth - 1), boolean(depth - 1));
  }

  const requires = [];
  if (rng.chance(0.15) && params.length) {
    const p = rng.pick(params);
    requires.push(p.type === "f64" ? node(rng.pick(["lt", "ge"]), variable(p.name), floatLiteral()) : node("ne", variable(p.name), int(randomValue(rng, type, 0.5))));
  }
  // the var lines: an integer and an f64 scalar always, more scalars and arrays at random
  const locals = [];
  const shapes = [type, "f64"];
  for (let k = rng.range(0, 3); k > 0; k--) shapes.push(rng.pick([type, type, "f64"]));
  for (let k = rng.pick([0, 0, 1, 1, 2]); k > 0; k--) shapes.splice(rng.below(shapes.length + 1), 0, rng.pick(["array " + type, "array " + type, "array f64"]));
  for (const shape of shapes) {
    const element = shape.replace("array ", "");
    if (shape !== element) {
      const v = { name: take(), type: element, size: rng.range(1, 9), init: element === "f64" ? floatLiteral() : int(randomValue(rng, type, 0.05)) };
      locals.push(v);
      arrays[element].push({ name: v.name, size: v.size });
    } else {
      const v = { name: take(), type: element, init: element === "f64" ? float(rng.pick([0, 1, 2])) : integer(rng.pick([0, 0, 1, 2])) };
      locals.push(v);
      (element === "f64" ? floats : ints).push(v.name);
    }
  }
  const scalars = t => locals.filter(v => v.size === undefined && v.type === t).map(v => v.name);

  function statements(depth, room, locked) {
    const out = [];
    const free = scalars(type).filter(n => !locked.includes(n));
    const store = () => {
      // an element of an array, or an output byte
      const targets = arrays[type].concat(arrays.f64);
      if (effects.output !== undefined) targets.push({ name: "output", size: effects.output });
      if (!targets.length) return { kind: "assign", name: rng.pick(scalars("f64")), value: float(2) };
      const a = rng.pick(targets);
      const value = a.name === "output" ? (rng.chance(0.7) ? int(BigInt(rng.below(13))) : integer(1))
        : arrays.f64.includes(a) ? float(rng.pick([1, 2])) : integer(rng.pick([1, 2]));
      return { kind: "put", name: a.name, index: indexFor(a.size), value };
    };
    for (let k = rng.range(0, 3); k > 0; k--) {
      const r = rng.below(100);
      if (r < 20 && free.length) out.push({ kind: "assign", name: rng.pick(free), value: integer(rng.pick([1, 2, 2, 3])) });
      else if (r < 38) out.push({ kind: "assign", name: rng.pick(scalars("f64")), value: float(rng.pick([1, 2, 2, 3])) });
      else if (r < 58 || depth >= 3) out.push(store());
      else if (r < 72) {
        const then = statements(depth + 1, room, locked);
        const otherwise = rng.chance(0.5) ? statements(depth + 1, room, locked) : [];
        if (rng.chance(0.12)) then.push({ kind: "return", value: last(2) });
        if (!then.length) then.push(store());
        out.push({ kind: "if", test: boolean(2), then, else: otherwise });
      } else if (room > 0 && free.length) {
        const counter = rng.pick(free);
        if (r < 86) {
          // for: the loop variable is not assigned in its body
          const sized = arrays[type].concat(arrays.f64);
          const to = sized.length && rng.chance(0.4) ? { kind: "length", name: rng.pick(sized).name } : rng.chance(0.8) ? int(BigInt(rng.below(10))) : integer(1);
          const body = statements(depth + 1, room - 1, [...locked, counter]);
          if (!body.length || rng.chance(0.5)) body.push(store());
          out.push({ kind: "for", name: counter, from: int(BigInt(rng.below(3))), to, limit: BigInt(rng.chance(0.88) ? rng.range(10, 14) : rng.range(1, 4)), body });
        } else {
          const bound = rng.range(1, 9);
          const body = statements(depth + 1, room - 1, [...locked, counter]);
          body.push({ kind: "assign", name: counter, value: node("add", variable(counter), int(1n)) });
          out.push({ kind: "assign", name: counter, value: int(0n) });
          out.push({ kind: "while", test: node("lt", variable(counter), int(BigInt(bound))), limit: BigInt(rng.chance(0.85) ? rng.range(bound + 2, 14) : rng.range(1, bound)), body });
        }
      }
    }
    return out;
  }
  // a returned value: with effects output it is the number of output bytes
  const last = depth => {
    if (effects.output === undefined) return result === "f64" ? float(depth) : integer(depth);
    const r = rng.below(100);
    return r < 75 ? int(BigInt(rng.range(0, effects.output))) : r < 88 ? int(BigInt(effects.output + 1)) : integer(1);
  };
  const body = statements(0, 2, []);
  if (rng.chance(0.12)) body.push({ kind: "if", test: boolean(2), then: [{ kind: "return", value: last(2) }], else: [{ kind: "return", value: last(2) }] });
  else body.push({ kind: "return", value: last(rng.pick([1, 2, 3, 3])) });
  return { kind: "function", name, type: result, params, requires, effects, locals, body };
}

// Arguments for the entry function of a randomProgram9 program: the input bytes when it has
// effects input, or else one value per parameter (a JavaScript number for an f64 parameter).
export function randomArguments9(rng, entry) {
  const bound = effectsOf(entry).input;
  if (bound !== undefined) return Array.from({ length: rng.range(0, bound) }, () => BigInt(rng.chance(0.8) ? rng.below(10) : rng.below(256)));
  const args = entry.params.map(v => {
    if (v.type === "f64") return rng.pick(FLOAT_ARGUMENTS);
    const { min, max, signed } = TYPES[v.type];
    if (rng.chance(0.012)) return signed ? rng.pick([max + 1n, min - 1n]) : rng.pick([max + 1n, -1n]);
    return randomValue(rng, v.type, 0.22);
  });
  if (args.length && rng.chance(0.01)) args.pop();
  return args;
}
