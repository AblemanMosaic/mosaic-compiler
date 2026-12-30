// Playground logic: compile, run, explain, inspect. No DOM here.
//
// In scope when this text runs (tools/make_playground.mjs puts them before it):
//   Sh2WasmF64  the JS implementation of Tessera (wasm/sh2-wasm-f64-strict.js)
//   Calima      parse, check, toTessera, evaluate, ... (calima/calima.mjs)
//   Explain     explain(bytes, exit, table) (tools/explain.mjs)
//   Bootstrap   raisedHeader, compileWith (tools/bootstrap.mjs)
//   Sourcemap   readNativeMap, describe, faults, ... (tools/sourcemap.mjs)
//   PG_DATA     {compilerSource, refusals, examples}
// tests/playground_test.mjs evaluates the same text in Node.
const MosaicPlayground = (() => {
  "use strict";
  const encoder = new TextEncoder();
  const TARGET_LINE = "(target wasm)\n";
  const clock = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

  // ---- bytes ------------------------------------------------------------------------------------
  // tools/explain.mjs reads a Node Buffer; this is the part of Buffer it uses.
  class Bytes extends Uint8Array {
    toString(encoding, start = 0, end = this.length) {
      let s = "";
      for (let i = Math.max(0, start); i < Math.min(end, this.length); i++) s += String.fromCharCode(this[i]);
      return s;
    }
  }
  const toBytes = (u8) => { const b = new Bytes(u8.length); b.set(u8); return b; };
  const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

  // "61 62 63", "616263", "0x61, 0x62": hex digits in pairs. Throws Error on anything else.
  function parseHex(text) {
    const digits = String(text).replace(/0x/gi, "").replace(/[\s,_]/g, "");
    if (!/^[0-9a-fA-F]*$/.test(digits)) throw new Error("The input is not hex: only the digits 0-9 and a-f, spaces and commas are read.");
    if (digits.length % 2) throw new Error("The input has an odd number of hex digits (" + digits.length + "): a byte is two digits.");
    const out = new Uint8Array(digits.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(digits.substr(2 * i, 2), 16);
    return out;
  }

  // Decimal integers separated by spaces or commas. Throws Error on anything else.
  function parseArguments(text) {
    const parts = String(text).split(/[\s,]+/).filter(Boolean);
    return parts.map((p) => {
      if (!NUMBER.test(p)) throw new Error("\"" + p.slice(0, 30) + "\" is not a decimal number. Arguments are numbers such as 12, -3 or 0.25, separated by spaces or commas.");
      return p;
    });
  }
  // The arguments of a Calima run are decimal texts: which number each is depends on the type of
  // its parameter (an integer, an f64, or an input byte).
  const NUMBER = /^-?([0-9]+(\.[0-9]+)?(e[-+]?[0-9]+)?|Infinity)$|^NaN$/;
  const INTEGER = /^-?[0-9]+$/;
  // An f64 as text, always with a point or an exponent (as calima.mjs show does).
  function floatText(v) {
    const t = Object.is(v, -0) ? "-0" : String(v);
    return /^-?[0-9]+$/.test(t) ? t + ".0" : t;
  }

  // Output of 8, 16, ... bytes as little-endian 64-bit words.
  function words(bytes) {
    if (bytes.length === 0 || bytes.length % 8) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const out = [];
    for (let i = 0; i < bytes.length; i += 8) out.push({ u64: view.getBigUint64(i, true).toString(), i64: view.getBigInt64(i, true).toString() });
    return out;
  }

  const printable = (bytes) => Array.from(bytes, (b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : ".")).join("");

  // ---- halts ------------------------------------------------------------------------------------
  const HALTS = {
    4: "index out of range",
    5: "value not representable, or checked arithmetic overflow",
    6: "division by zero",
    7: "shift count out of range",
    8: "fuel exhausted",
    9: "loop limit reached",
    10: "a require failed (no code given)",
    11: "platform contract breach, or the entry returned more than (output N)",
    32: "call depth bound (depth N) exceeded",
    2: "more input than (input N)",
  };
  function haltMeaning(code, mode) {
    if (code === 0) return "ok";
    if (mode === "calima" && Calima.HALTS[code]) return Calima.HALTS[code];
    if (HALTS[code]) return HALTS[code];
    if (code >= 12 && code <= 31) return "a require failed with the program's own code " + code;
    return "not a halt code of the language";
  }

  // ---- the real compiler, as a WebAssembly program ----------------------------------------------
  // The compiler is written in Tessera. The JS target compiles its source (with the capacities of
  // its header raised, as tools/bootstrap.mjs does) into a wasm module; that module then compiles
  // any source: to a Windows program, or to a wasm module when the text starts with (target wasm).
  let real = null;
  function realCompiler() {
    if (!real) {
      const t = clock();
      const compiled = Sh2WasmF64.compile(Bootstrap.raisedHeader(PG_DATA.compilerSource));
      real = { target: Sh2WasmF64, compiled, bootMs: Math.round(clock() - t), size: compiled.bytes.length, inputCap: compiled.inputCap };
    }
    return real;
  }

  // {ok, bytes} or {ok: false, category, offset} or {ok: false, problem} (the compiler could not
  // be asked: too large a source, or an error outside the language).
  function compileReal(sourceBytes) {
    try {
      const compiler = realCompiler();
      const r = Bootstrap.compileWith(compiler, sourceBytes);
      if (r.halt === -1) return { ok: false, problem: "The source is " + sourceBytes.length + " bytes; the compiler in this page reads at most " + compiler.inputCap + "." };
      if (r.halt === 0) return { ok: true, bytes: r.output, used: Number(r.used) };
      return { ok: false, category: r.halt, offset: r.offset, exit: r.halt + 256 * r.offset };
    } catch (error) {
      return { ok: false, problem: "The compiler in this page could not finish: " + error.message };
    }
  }

  function explainExit(sourceBytes, exit) {
    return Explain.explain(toBytes(sourceBytes), exit, PG_DATA.refusals);
  }

  // ---- analysis of a Tessera text ---------------------------------------------------------------
  // js:      the JS target: {ok, compiled} or {ok: false, message}
  // native:  the real compiler, Windows program: compileReal's result
  // wasm:    the real compiler with (target wasm): compileReal's result
  // refusal: the explanation to show (tools/explain.mjs result, plus .target), or null
  // disagree: null, or a sentence: the JS target and the real compiler differ (a bug to report)
  function analyzeTessera(text) {
    const bytes = encoder.encode(text);
    const a = { mode: "tessera", text, bytes, js: null, native: null, wasm: null, refusal: null, disagree: null, identical: false, platform: false, notes: [] };
    try {
      a.js = { ok: true, compiled: Sh2WasmF64.compile(text) };
      a.platform = a.js.compiled.effects === "platform" || a.js.compiled.effects === "system";
    } catch (error) {
      a.js = { ok: false, message: String(error && error.message ? error.message : error) };
    }
    a.native = compileReal(bytes);
    const prefixed = new Uint8Array(TARGET_LINE.length + bytes.length);
    prefixed.set(encoder.encode(TARGET_LINE), 0);
    prefixed.set(bytes, TARGET_LINE.length);
    a.wasm = compileReal(prefixed);

    if (!a.native.ok && a.native.exit !== undefined) {
      a.refusal = explainExit(bytes, a.native.exit);
      a.refusal.target = "native";
    } else if (!a.wasm.ok && a.wasm.exit !== undefined) {
      // Accepted as a Windows program, refused with (target wasm): the offset counts the added line.
      a.refusal = explainExit(prefixed, a.wasm.exit);
      a.refusal.target = "wasm";
      if (a.refusal.line !== null) a.refusal.line -= 1;
    }

    const capacity = (r) => !r.ok && (r.problem !== undefined || !PG_DATA.refusals.categories[String(r.category)]);
    if (capacity(a.wasm)) {
      a.notes.push(a.wasm.problem || "The compiler in this page halted (code " + a.wasm.category + "): it ran out of its own capacity, which says nothing about the source.");
    } else if (a.js.ok !== a.wasm.ok) {
      a.disagree = a.js.ok
        ? "The JS target accepts this source and the compiler refuses it for WebAssembly (category " + a.wasm.category + " at byte " + (a.wasm.offset - TARGET_LINE.length) + ")."
        : "The JS target refuses this source (" + a.js.message + ") and the compiler accepts it for WebAssembly.";
    } else if (a.js.ok) {
      a.identical = same(a.js.compiled.bytes, a.wasm.bytes);
      if (!a.identical) a.disagree = "Both accept this source, but the wasm modules differ: " + a.js.compiled.bytes.length + " bytes from the JS target, " + a.wasm.bytes.length + " from the compiler.";
    }
    return a;
  }

  // ---- analysis of a Calima text ----------------------------------------------------------------
  // error: {line, column, message} (line and column null when the error has no place), or null.
  // On success: ast, entry, fuel, tessera (text) and inner (analyzeTessera of that text).
  function analyzeCalima(text, options = {}) {
    const a = { mode: "calima", text, error: null, ast: null, entry: null, tessera: null, inner: null, fuel: options.fuel === undefined ? Calima.DEFAULT_FUEL : options.fuel };
    try {
      a.ast = Calima.check(Calima.parse(text));
      a.tessera = Calima.toTessera(a.ast, { fuel: a.fuel });
      a.entry = Calima.entryOf(a.ast);
    } catch (error) {
      const placed = error instanceof Calima.CalimaError;
      a.error = { line: placed ? error.line : null, column: placed ? error.column : null, message: String(error.message) };
      a.ast = null;
      return a;
    }
    a.inner = analyzeTessera(a.tessera);
    return a;
  }

  function analyze(mode, text, options) {
    return mode === "calima" ? analyzeCalima(text, options) : analyzeTessera(text);
  }

  // ---- runs -------------------------------------------------------------------------------------
  // A fresh instance for every run. {ran: true, halt, meaning, output, used, fuel} or
  // {ran: false, reason: "refused" | "platform" | "input" | "error", message}.
  function run(a, input, mode = "tessera") {
    if (!a || !a.js || !a.js.ok) return { ran: false, reason: "refused", message: "The source is refused, so there is nothing to run." };
    const compiled = a.js.compiled;
    if (a.platform) {
      const names = compiled.bindings.map((b) => b.name).join(", ");
      return { ran: false, reason: "platform", message: "This module uses declared host bindings (" + names + "). The page can compile and download it; running it here needs an embedder that supplies those bindings. See the example's host module or tools/make_bindings.mjs." };
    }
    if (input.length > compiled.inputCap) {
      return { ran: false, reason: "input", message: "The input is " + input.length + " bytes and the module declares (input " + compiled.inputCap + ")." };
    }
    try {
      const r = Sh2WasmF64.instantiate(compiled).run(input);
      return { ran: true, halt: r.halt, meaning: haltMeaning(r.halt, mode), output: r.output, used: Number(r.used), fuel: Number(compiled.fuel) };
    } catch (error) {
      return { ran: false, reason: "error", message: "The run stopped outside the language: " + error.message };
    }
  }

  // Calima conventions (as calima.mjs inputOf and load do):
  //   the input is one 8-byte word for each argument (two's complement, or the 64 bits of an f64),
  //   or, when the entry function has effects input, the input bytes themselves (each argument a byte);
  //   the output is the result as one 8-byte word, or, with effects output, the bytes written.
  // Adds to run's result: type, value (text: the result, or the number of output bytes), bytes (true
  // with effects output), number (an f64 result), reads (true with effects input), input, and
  // evaluator: the reference evaluator's {halt, value, output, fuel} with agrees (same halt, same
  // value, same output bytes, same fuel). Arguments are decimal texts (BigInt and numbers also do).
  function runCalima(a, values) {
    if (!a || a.error || !a.inner) return { ran: false, reason: "refused", message: "The source is refused, so there is nothing to run." };
    const entry = a.entry;
    const effects = entry.effects || {};
    const reads = effects.input !== undefined, writes = effects.output !== undefined;
    const bad = (message) => ({ ran: false, reason: "input", message });
    const texts = values.map((v) => (typeof v === "number" ? floatText(v) : String(v)));
    const given = [];
    let input;
    if (reads) {
      if (texts.length > effects.input) return bad(entry.name + " reads " + effects.input + " input byte(s) at most, not " + texts.length + ".");
      for (const t of texts) {
        if (!INTEGER.test(t) || BigInt(t) < 0n || BigInt(t) > 255n) return bad("\"" + t.slice(0, 30) + "\" is not a byte. " + entry.name + " reads the input bytes: give each as a whole number 0..255.");
        given.push(BigInt(t));
      }
      input = Uint8Array.from(given, Number);
    } else {
      if (texts.length > entry.params.length) return bad(entry.name + " takes " + entry.params.length + " argument(s), not " + texts.length + ".");
      input = new Uint8Array(texts.length * 8);
      const view = new DataView(input.buffer);
      for (let k = 0; k < texts.length; k++) {
        const p = entry.params[k], t = texts[k];
        if (p.type === "f64") {
          if (!NUMBER.test(t)) return bad("\"" + t.slice(0, 30) + "\" is not a number, for the f64 parameter " + p.name + ".");
          given.push(Number(t));
          view.setFloat64(8 * k, Number(t), true);
          continue;
        }
        if (!INTEGER.test(t)) return bad("\"" + t.slice(0, 30) + "\" is not a whole number, and the parameter " + p.name + " is " + p.type + ".");
        const v = BigInt(t);
        given.push(v);
        // A word carries a signed 64-bit value or an unsigned one, not both (as calima.mjs does).
        if (Calima.TYPES[p.type].signed ? v < -(1n << 63n) || v >= 1n << 63n : v < 0n || v >= 1n << 64n) {
          return { ran: true, halt: 12, meaning: haltMeaning(12, "calima") + " (it does not fit a 64-bit word of the parameter's signedness, so the module was not run)", output: new Uint8Array(0), used: 0, fuel: a.fuel, evaluator: null, type: entry.type, bytes: writes, reads };
        }
        view.setBigUint64(8 * k, BigInt.asUintN(64, v), true);
      }
    }
    const r = run(a.inner, input, "calima");
    if (!r.ran) return r;
    r.input = input;
    r.type = entry.type;
    r.bytes = writes;
    r.reads = reads;
    if (!r.halt) {
      if (writes) r.value = String(r.output.length);
      else {
        if (r.output.length !== 8) return { ran: false, reason: "error", message: "The module wrote " + r.output.length + " bytes, not 8." };
        const view = new DataView(r.output.buffer, r.output.byteOffset, 8);
        if (entry.type === "f64") {
          r.number = view.getFloat64(0, true);
          r.value = floatText(r.number);
        } else {
          const { signed, min, max } = Calima.TYPES[entry.type];
          const word = view.getBigUint64(0, true);
          const value = signed ? BigInt.asIntN(64, word) : word;
          if (value < min || value > max) return { ran: false, reason: "error", message: "The module returned " + value + ", outside " + entry.type + "." };
          r.value = value.toString();
        }
      }
    }
    try {
      const e = Calima.evaluate(a.ast, given, { fuel: a.fuel });
      r.evaluator = { halt: e.halt || 0, value: e.value === undefined ? null : typeof e.value === "number" ? floatText(e.value) : e.value.toString(),
                      output: e.output ? hex(e.output) : null, fuel: e.fuel };
      r.evaluator.agrees = r.evaluator.halt === r.halt && (r.halt ? true : r.evaluator.value === r.value && (!writes || r.evaluator.output === hex(r.output))) && r.evaluator.fuel === r.used;
    } catch (error) {
      r.evaluator = { error: String(error.message), agrees: false };
    }
    return r;
  }

  // A case of calima/examples/EXPECTED.json: {args, halt | value | output (the bytes), fuel}.
  // What it expects, as text; and whether a run (of runCalima) gave it.
  function calimaCaseText(c) {
    return c.halt ? "halt " + c.halt : c.output ? "bytes [" + c.output.join(" ") + "]" : c.value;
  }
  function calimaCaseMatches(c, r) {
    if (!r || !r.ran) return false;
    if (c.halt) return r.halt === c.halt;
    if (r.halt) return false;
    if (c.output) return r.bytes === true && hex(r.output) === hex(Uint8Array.from(c.output));
    if (r.type === "f64") return Object.is(Number(c.value), r.number) || (Number.isNaN(Number(c.value)) && Number.isNaN(r.number));
    return r.value === c.value;
  }

  // ---- inspect: which bytes of the output come from which function and statement -----------------
  // Sourcemap is the pure part of tools/sourcemap.mjs. An entry is {kind, line, column, source,
  // source_end, head, from, to}: the form at text[source..source_end) made output[from..to).
  const MAP_PREFIX = encoder.encode(Sourcemap.MAP_LINE);
  const MAP2_PREFIX = encoder.encode(Sourcemap.MAP2_LINE);
  const INSPECT_TARGETS = { wasm: "WebAssembly module", win64: "Windows program" };

  // The compiler counts bytes of the UTF-8 source, the text is indexed by character: for a text
  // that is not ASCII, the character index of every byte offset (null when they are the same).
  function charOffsets(text, bytes) {
    if (bytes.length === text.length) return null;
    const at = new Int32Array(bytes.length + 1);
    let b = 0;
    for (let i = 0; i < text.length; i++) {
      const code = text.codePointAt(i);
      const size = code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
      for (let k = 0; k < size; k++) at[b++] = i;
      if (code > 0xffff) i++;
    }
    at[b] = text.length;
    return at;
  }

  // For every stretch of the output between two range ends: the entry that covers it furthest in
  // (owner: a statement before a function, the shorter range first, of equal ranges the one later
  // in the source; -1 when nothing covers it), the function that covers it (fn, or -1) and how
  // many entries cover it (depth). nesting[k] is how deep entry k is in the source (a function 1).
  // Entries must be sorted by source, as Sourcemap.describe returns them.
  function coverIndex(entries, outputLength) {
    const n = entries.length;
    const nesting = new Int32Array(n);
    const open = [];
    entries.forEach((e, k) => {
      while (open.length && entries[open[open.length - 1]].source_end <= e.source) open.pop();
      nesting[k] = open.length + 1;
      open.push(k);
    });
    const ends = new Set([0, outputLength]);
    for (const e of entries) for (const v of [e.from, e.to]) if (v > 0 && v < outputLength) ends.add(v);
    const starts = Int32Array.from(ends).sort();
    const count = Math.max(0, starts.length - 1);
    const owner = new Int32Array(count), fn = new Int32Array(count), depth = new Int32Array(count);
    const byFrom = entries.map((e, k) => k).sort((a, b) => entries[a].from - entries[b].from);
    const further = (k, j) => {
      const a = entries[k], b = entries[j];
      if ((a.kind === "fn") !== (b.kind === "fn")) return b.kind === "fn";
      if (a.to - a.from !== b.to - b.from) return a.to - a.from < b.to - b.from;
      return a.source > b.source;
    };
    let active = [], next = 0;
    for (let s = 0; s < count; s++) {
      const at = starts[s];
      while (next < n && entries[byFrom[next]].from <= at) active.push(byFrom[next++]);
      active = active.filter((k) => entries[k].to > at);
      let best = -1, inFn = -1;
      for (const k of active) {
        if (best < 0 || further(k, best)) best = k;
        if (entries[k].kind === "fn" && (inFn < 0 || further(k, inFn))) inFn = k;
      }
      owner[s] = best; fn[s] = inFn; depth[s] = active.length;
    }
    return { length: outputLength, starts, owner, fn, depth, nesting };
  }

  // The stretch of the index that holds byte n, or -1 when n is not a byte of the output.
  function stretchAt(index, n) {
    if (!(n >= 0 && n < index.length)) return -1;
    let lo = 0, hi = index.owner.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (index.starts[mid] <= n) lo = mid; else hi = mid - 1; }
    return lo;
  }

  // Which entry covers byte n: the innermost statement, else the function, else -1.
  function entryAt(index, n) {
    const s = stretchAt(index, n);
    return s < 0 ? -1 : index.owner[s];
  }

  // What can be said of byte n from the map alone: {entry, kind, text}.
  function regionAt(index, entries, n) {
    const k = entryAt(index, n);
    if (k < 0) return { entry: -1, kind: "outside", text: "outside every function: header, runtime or data" };
    const e = entries[k];
    if (e.kind === "fn") return { entry: k, kind: "fn", text: "in the function at line " + e.line + " but in none of its statements: the function's entry, locals or exit" };
    return { entry: k, kind: "statement", text: "in the (" + e.head + " ...) statement at line " + e.line };
  }

  // Counts for the summary line and the table of functions (largest first). A function's row:
  // {entry, name, line, from, to, size, statements, inStatements, own: [[from, to], ...]}, where
  // own lists the stretches of its range that no statement covers.
  function inspectSummary(text, entries, index) {
    const rows = new Map();
    let functions = 0, statements = 0, covered = 0;
    entries.forEach((e, k) => {
      if (e.kind !== "fn") { statements++; return; }
      functions++;
      const name = /^\(\s*fn\s+([^\s()";]+)/.exec(text.slice(e.source, e.source + 200));
      rows.set(k, { entry: k, name: name ? name[1] : "(fn)", line: e.line, from: e.from, to: e.to, size: e.to - e.from, statements: 0, inStatements: 0, own: [] });
    });
    // A statement belongs to the function whose form holds it in the source.
    let holder = null;
    entries.forEach((e, k) => {
      if (e.kind === "fn") holder = rows.get(k);
      else if (holder && e.source < entries[holder.entry].source_end) holder.statements++;
    });
    for (let s = 0; s < index.owner.length; s++) {
      const row = rows.get(index.fn[s]);
      if (!row) continue;
      const from = index.starts[s], to = index.starts[s + 1];
      covered += to - from;
      if (index.owner[s] !== index.fn[s]) { row.inStatements += to - from; continue; }
      const last = row.own[row.own.length - 1];
      if (last && last[1] === from) last[1] = to; else row.own.push([from, to]);
    }
    const table = Array.from(rows.values()).sort((a, b) => b.size - a.size || a.entry - b.entry);
    return { functions, statements, covered, table };
  }

  // The text cut at the forms of the map, in order: strings, {open: k} and {close: k}.
  function markup(text, entries) {
    const out = [], open = [];
    let at = 0;
    const upTo = (to) => { if (to > at) { out.push(text.slice(at, to)); at = to; } };
    const closeBefore = (limit) => {
      while (open.length && entries[open[open.length - 1]].source_end <= limit) {
        const k = open.pop();
        upTo(entries[k].source_end);
        out.push({ close: k });
      }
    };
    entries.forEach((e, k) => { closeBefore(e.source); upTo(e.source); out.push({ open: k }); open.push(k); });
    closeBefore(Infinity);
    upTo(text.length);
    return out;
  }

  // ---- inspect, finer: the expressions under each statement (r010) ---------------------------------
  // fine: the finer map (compile(text).sourceMapFine, or (target map2)) as Sourcemap.describe
  // returns it; entries: the map of functions and statements the view already shows. The finer
  // map's functions and statements must be those entries, one for one (same place, same range).
  // Returns {expressions, parts, faults, problem: null}: expressions in source order, each
  //   {kind, line, column, source, source_end, head, from, to, parent (an expression, or -1),
  //    statement (the entry whose form holds it nearest), depth (1 under its statement),
  //    children: [expression, ...], own (bytes of its range outside its children's)};
  // parts[k]: what entry k holds directly, in source order: {k} for a statement, {x} for an
  // expression. faults: Sourcemap.faultsFine's, and any disagreement with entries.
  function fineTree(text, entries, fine, outputLength) {
    const faults = Sourcemap.faultsFine(text, fine, outputLength);
    const bySource = new Map(entries.map((e, k) => [e.source, k]));
    const expressions = [], parts = entries.map(() => []), open = [];
    let seen = 0;
    for (const e of fine) {
      while (open.length && e.source >= open[open.length - 1].end) open.pop();
      const up = open.length ? open[open.length - 1] : null;
      if (e.kind !== "expression") {
        const k = bySource.get(e.source);
        if (k === undefined || entries[k].from !== e.from || entries[k].to !== e.to || entries[k].kind !== e.kind) {
          faults.push("line " + e.line + " column " + e.column + " (" + e.head + "): the finer map's " + e.kind + " is not the same in the map of functions and statements");
          continue;
        }
        seen++;
        if (up && up.k !== undefined) parts[up.k].push({ k });
        open.push({ end: e.source_end, k, statement: k });
        continue;
      }
      const x = expressions.length;
      const inExpression = up && up.x !== undefined;
      const node = Object.assign({}, e, { parent: inExpression ? up.x : -1, statement: up ? up.statement : -1, depth: inExpression ? expressions[up.x].depth + 1 : 1, children: [], own: e.to - e.from });
      expressions.push(node);
      if (inExpression) { expressions[up.x].children.push(x); expressions[up.x].own -= e.to - e.from; }
      else if (up) parts[up.k].push({ x });
      open.push({ end: e.source_end, x, statement: node.statement });
    }
    if (seen !== entries.length) faults.push("the finer map has " + seen + " functions and statements, the map without expressions " + entries.length);
    return { expressions, parts, faults, problem: null };
  }

  // The expression that covers byte n furthest in (the shortest range; of equal ranges, as a cast
  // that changes no bits and its operand, the one later in the source), or -1.
  function expressionAt(ins, n) {
    const list = ins.fine.expressions;
    let best = -1;
    for (let x = 0; x < list.length; x++) {
      const e = list[x];
      if (!(e.from <= n && n < e.to)) continue;
      const b = best < 0 ? null : list[best];
      if (!b || e.to - e.from < b.to - b.from || (e.to - e.from === b.to - b.from && e.source > b.source)) best = x;
    }
    return best;
  }

  // The rows of the tree under entry k: the entry itself (depth 0), then what it holds, depth
  // first in source order: {k, depth} for a statement, {x, depth} for an expression. At most
  // limit rows; .more counts the rows left out.
  function treeRows(ins, k, limit = Infinity) {
    const rows = [];
    let more = 0;
    const add = (row) => { if (rows.length < limit) rows.push(row); else more++; };
    const expression = (x, depth) => { add({ x, depth }); for (const c of ins.fine.expressions[x].children) expression(c, depth + 1); };
    const entry = (j, depth) => {
      add({ k: j, depth });
      for (const part of ins.fine.parts[j] || []) { if (part.k !== undefined) entry(part.k, depth + 1); else expression(part.x, depth + 1); }
    };
    if (k >= 0 && k < ins.entries.length) entry(k, 0);
    rows.more = more;
    return rows;
  }

  // The map of one output of an analyzed Tessera text (a: analyzeTessera's result).
  // {ok: true, target, what, text, output, entries, faults, index, summary, fine}, or
  // {ok: false, reason: "refused" | "problem", message}. Kept with the analysis: asked once.
  function inspect(a, target = "wasm") {
    if (!INSPECT_TARGETS[target]) throw new Error("no such target to inspect: " + target);
    if (!a || !a.js) return { ok: false, reason: "refused", message: "There is no Tessera text to compile." };
    if (!a.inspections) a.inspections = {};
    if (!a.inspections[target]) a.inspections[target] = inspectNow(a, target);
    return a.inspections[target];
  }
  function inspectNow(a, target) {
    const refused = { ok: false, reason: "refused", message: "The source is refused, so there is no " + INSPECT_TARGETS[target] + " to inspect." };
    try {
      let output, found, fineFound = null, fineProblem = null;
      if (target === "wasm") {
        if (!a.js.ok) return refused;
        output = a.js.compiled.bytes;
        found = a.js.compiled.sourceMap;
        if (!Array.isArray(found)) return { ok: false, reason: "problem", message: "The JS target in this page gives no source map." };
        fineFound = a.js.compiled.sourceMapFine;
        if (!Array.isArray(fineFound)) { fineFound = null; fineProblem = "The JS target in this page gives no map of expressions."; }
      } else {
        if (!a.native.ok) return a.native.problem ? { ok: false, reason: "problem", message: a.native.problem } : refused;
        output = a.native.bytes;
        const prefixed = new Uint8Array(MAP_PREFIX.length + a.bytes.length);
        prefixed.set(MAP_PREFIX, 0);
        prefixed.set(a.bytes, MAP_PREFIX.length);
        const r = compileReal(prefixed);
        if (!r.ok) return { ok: false, reason: "problem", message: r.problem || "The program compiles but its map does not: with (target map) the compiler halted with code " + r.category + "." };
        found = Sourcemap.readNativeMap(r.bytes, MAP_PREFIX.length).entries;
        const at = charOffsets(a.text, a.bytes);
        if (at) found = found.map((e) => ({ source: at[e.source], from: e.from, to: e.to }));
        // the same with the expressions: (target map2)
        const prefixed2 = new Uint8Array(MAP2_PREFIX.length + a.bytes.length);
        prefixed2.set(MAP2_PREFIX, 0);
        prefixed2.set(a.bytes, MAP2_PREFIX.length);
        const r2 = compileReal(prefixed2);
        if (!r2.ok) fineProblem = r2.problem || "With (target map2) the compiler halted with code " + r2.category + ", so the expressions are not shown.";
        else {
          fineFound = Sourcemap.readNativeMap2(r2.bytes, MAP2_PREFIX.length).entries;
          if (at) fineFound = fineFound.map((e) => ({ kind: e.kind, source: at[e.source], from: e.from, to: e.to }));
        }
      }
      const entries = Sourcemap.describe(a.text, found);
      const index = coverIndex(entries, output.length);
      let fine = { expressions: [], parts: entries.map(() => []), faults: [], problem: fineProblem };
      if (fineFound) {
        try { fine = fineTree(a.text, entries, Sourcemap.describe(a.text, fineFound), output.length); }
        catch (error) { fine.problem = "The map of expressions could not be read: " + (error && error.message ? error.message : error); }
      }
      return { ok: true, target, what: INSPECT_TARGETS[target], text: a.text, output, entries, faults: Sourcemap.faults(a.text, entries, output.length),
               index, summary: inspectSummary(a.text, entries, index), fine };
    } catch (error) {
      return { ok: false, reason: "problem", message: "The source map could not be read: " + (error && error.message ? error.message : error) };
    }
  }

  return {
    examples: PG_DATA.examples,
    versions: { target: Sh2WasmF64.VERSION, compilerSource: PG_DATA.compilerSourceFile, language: PG_DATA.refusals.language || null },
    defaultFuel: Calima.DEFAULT_FUEL,
    realCompiler, compileReal, explainExit,
    analyze, analyzeTessera, analyzeCalima, run, runCalima, calimaCaseText, calimaCaseMatches, floatText,
    inspect, coverIndex, stretchAt, entryAt, regionAt, inspectSummary, markup, sourcemap: Sourcemap, inspectTargets: INSPECT_TARGETS,
    fineTree, expressionAt, treeRows,
    haltMeaning, parseHex, parseArguments, hex, words, printable,
  };
})();
if (typeof globalThis !== "undefined") globalThis.MosaicPlayground = MosaicPlayground;
