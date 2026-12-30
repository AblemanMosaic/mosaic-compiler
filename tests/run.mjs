// Qualification of the JavaScript reference target (wasm/sh2-wasm-f64.js): fixtures, the text
// library, platform modules with the generated bindings layer, record and replay.
//
//   node tests/run.mjs            (from the repository folder, or anywhere)
//
// Exit code 0 only when every check passes. Writes qualification/results.json and the generated
// binding files in qualification/generated/. Reads only this repository. No network, no npm, no
// window. (The private runner also compared every module with the r003 and r004 targets.)
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execFileSync, spawnSync } from "node:child_process";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const require = createRequire(import.meta.url);
const R4_PATH = path.join(ROOT, "wasm", "sh2-wasm-f64.js");
const W = require(R4_PATH);
const GENERATED = path.join(ROOT, "qualification", "generated");
const TOOL = path.join(ROOT, "tools", "make_bindings.mjs");
const PREFIX = "SH2 f64 WASM target refused ";

const sha256 = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const hex = bytes => Buffer.from(bytes).toString("hex");
const rel = p => path.relative(ROOT, p).replace(/\\/g, "/");

// ---- bookkeeping ---------------------------------------------------------------------------------
const groups = [];
let group = null;
function begin(id, title) { group = { id, title, checks: 0, failed: 0, failures: [], notes: {} }; groups.push(group); }
function check(ok, name, detail) {
  group.checks++;
  if (ok) return true;
  group.failed++;
  if (group.failures.length < 40) group.failures.push({ name, detail: detail === undefined ? null : String(detail).slice(0, 400) });
  return false;
}
function throws(fn, pattern, name) {
  try { fn(); } catch (error) {
    return check(pattern.test(String(error && error.message)), name, "threw: " + (error && error.message));
  }
  return check(false, name, "did not throw");
}
const emitted = new Map();     // every module this run compiled itself: name -> bytes (checked in group 4)

// ---- seeded numbers (xorshift64*, as BigInt so that every platform gives the same cases) -----
function rng(seed) {
  let s = BigInt.asUintN(64, BigInt(seed)) || 1n;
  const next = () => {
    s ^= s >> 12n; s = BigInt.asUintN(64, s ^ (s << 25n)); s ^= s >> 27n;
    return BigInt.asUintN(64, s * 0x2545F4914F6CDD1Dn);
  };
  return { u64: next, below: n => Number(next() % BigInt(n)) };
}
const f64cell = new DataView(new ArrayBuffer(8));
const bitsOf = x => { f64cell.setFloat64(0, x, true); return f64cell.getBigUint64(0, true); };
const ofBits = b => { f64cell.setBigUint64(0, BigInt.asUintN(64, b), true); return f64cell.getFloat64(0, true); };

// A module instance run by the rules of site/engine/mosaic.js: fuel reset, halt cleared, a trap
// with halt set is a halt. `x` = the exports; meta = the compiled object.
function runner(x, meta) {
  return {
    x,
    bytes: () => new Uint8Array(x.memory.buffer),
    run(input, fuel = meta.fuel) {
      new Uint8Array(x.memory.buffer).set(input, 0);
      x.inputLength.value = BigInt(input.length);
      x.fuel.value = fuel;
      x.halt.value = 0;
      let result;
      try { result = x.run(); }
      catch (error) {
        if (!x.halt.value) throw error;
        return { halt: x.halt.value, output: new Uint8Array(0), used: fuel - x.fuel.value, error };
      }
      const out = new Uint8Array(x.memory.buffer).slice(meta.outputBase, meta.outputBase + Number(result));
      return { halt: 0, output: out, used: fuel - x.fuel.value };
    },
  };
}
const words = (...values) => {
  const out = new Uint8Array(values.length * 8), view = new DataView(out.buffer);
  values.forEach((v, k) => view.setBigUint64(8 * k, BigInt.asUintN(64, BigInt(v)), true));
  return out;
};
const stubImports = compiled => ({ mosaic_platform: Object.fromEntries(compiled.bindings.map(b =>
  [b.name, () => (b.returns === "u64" ? 0n : b.returns === "f64" ? 0 : undefined)])) });

// =================================================================================================
// 2. New fixtures: every accepted form, every refusal.
// =================================================================================================
function fixtures() {
  begin("fixtures", "new forms: accepted and refused as tests/fixtures/EXPECTED.json says");
  const expected = JSON.parse(fs.readFileSync(path.join(HERE, "fixtures", "EXPECTED.json"), "utf8"));
  for (const kind of ["accept", "refuse"]) {
    const dir = path.join(HERE, "fixtures", kind);
    const files = fs.readdirSync(dir).filter(f => f.endsWith(".hlir")).sort();
    check(JSON.stringify(files) === JSON.stringify(Object.keys(expected[kind]).sort()), kind + " fixture list equals EXPECTED.json");
    for (const f of files) {
      const want = expected[kind][f];
      if (!want) continue;
      const text = fs.readFileSync(path.join(dir, f), "latin1");
      check(/^[\x09\x0a\x20-\x7e]*$/.test(text), "fixture is ASCII " + f);
      let compiled = null, message = null;
      try { compiled = W.compile(text); } catch (error) { message = String(error.message); }
      if (kind === "refuse") {
        check(compiled === null && message === PREFIX + want.error, "refused " + f, message || "accepted");
        continue;
      }
      if (!check(compiled !== null, "accepted " + f, message)) continue;
      emitted.set("fixture " + f, compiled.bytes);
      check(sha256(compiled.bytes) === want.wasm_sha256 && compiled.bytes.length === want.wasm_bytes, "module bytes " + f, sha256(compiled.bytes));
      check(compiled.effects === want.effects && compiled.bindings.length === want.bindings && compiled.data.length === want.data,
            "effects, bindings and data counts " + f);
      const r = runner(new WebAssembly.Instance(new WebAssembly.Module(compiled.bytes), stubImports(compiled)).exports, compiled)
        .run(new Uint8Array(0));
      check(r.halt === want.halt && String(r.used) === want.used && hex(r.output) === want.output,
            "run " + f, JSON.stringify({ halt: r.halt, used: String(r.used), output: hex(r.output) }));
    }
  }
  group.notes.accepted = Object.keys(expected.accept).length;
  group.notes.refused = Object.keys(expected.refuse).length;
}

// =================================================================================================
// 3a. Behaviour: text
// =================================================================================================
// The reference for tx_put_fixed, by exact rational arithmetic: round(|x| * 10^places), ties away
// from zero; "ovf" when places > 19 or the rounded value does not fit 64 bits.
function fixedReference(x, places) {
  if (x !== x) return "nan";
  if (x === Infinity) return "inf";
  if (x === -Infinity) return "-inf";
  if (places > 19n) return "ovf";
  const bits = bitsOf(x), e = (bits >> 52n) & 2047n, frac = bits & ((1n << 52n) - 1n);
  const m = e === 0n ? frac : frac | (1n << 52n), shift = (e === 0n ? 1n : e) - 1075n;   // |x| = m * 2^shift
  let num = m * 10n ** places, den = 1n;
  if (shift >= 0n) num <<= shift; else den <<= -shift;
  const n = (2n * num + den) / (2n * den);
  if (n >= 1n << 64n) return "ovf";
  const sign = x < 0 ? "-" : "";
  if (places === 0n) return sign + n.toString();
  const digits = n.toString().padStart(Number(places) + 1, "0");
  return sign + digits.slice(0, digits.length - Number(places)) + "." + digits.slice(digits.length - Number(places));
}

function textLibrary() {
  begin("text", "lib/text.hlir against JavaScript's own formatting");
  const source = fs.readFileSync(path.join(ROOT, "lib", "text.hlir"), "latin1");
  check(/^[\x0a\x20-\x7e]*$/.test(source), "lib/text.hlir is ASCII with LF line ends");
  check(!/"|\(data |\(bind |\(host |effects platform/.test(source.replace(/;[^\n]*/g, "")), "lib/text.hlir uses no r004 form");
  const compiled = W.compile(source);
  emitted.set("lib/text.hlir", compiled.bytes);
  const inst = runner(new WebAssembly.Instance(new WebAssembly.Module(compiled.bytes), {}).exports, compiled);
  const latin = bytes => Buffer.from(bytes).toString("latin1");
  let maxFuel = 0n;
  const call = (op, a, b, c, payload = new Uint8Array(0)) => {
    const input = new Uint8Array(32 + payload.length);
    input.set(words(op, a, b, c), 0);
    input.set(payload, 32);
    const r = inst.run(input);
    if (r.used > maxFuel) maxFuel = r.used;
    return r;
  };
  const word = r => r.halt ? "halt " + r.halt : new DataView(r.output.buffer).getBigUint64(0, true);
  const R = rng(20261224);
  const counts = {};
  const count = (name, n = 1) => { counts[name] = (counts[name] || 0) + n; };

  // unsigned and signed decimal
  const integers = [0n, 1n, 9n, 10n, 11n, 99n, 100n, 101n, (1n << 32n) - 1n, 1n << 32n, (1n << 53n) - 1n, 1n << 53n,
                    (1n << 63n) - 1n, 1n << 63n, (1n << 63n) + 1n, (1n << 64n) - 1n, (1n << 64n) - 2n];
  for (let p = 1n; p < 20n; p++) integers.push(10n ** p - 1n, 10n ** p, 10n ** p + 1n, BigInt.asUintN(64, -(10n ** (p > 18n ? 18n : p))));
  for (let k = 0; k < 3000; k++) integers.push(R.u64() >> BigInt(R.below(64)));
  for (const v of integers) {
    let r = call(1, v, 0, 0);
    check(r.halt === 0 && latin(r.output) === v.toString(), "tx_put_u " + v, latin(r.output));
    r = call(2, v, 0, 0);
    check(r.halt === 0 && latin(r.output) === BigInt.asIntN(64, v).toString(), "tx_put_i " + v, latin(r.output));
    count("tx_put_u"); count("tx_put_i");
  }

  // fixed-point: against the exact reference always, and against toFixed wherever the value is in the domain
  const fixedCases = [];
  const edge = [0, -0, 0.5, 1.5, 2.5, 3.5, -0.5, -1.5, -2.5, 0.125, 0.25, 0.375, 1.005, 8.345, 1.45, 0.045, 1e-7, -1e-7, 5e-324,
    -5e-324, 2.2250738585072014e-308, 0.1, 0.2, 0.3, 1 / 3, 2 / 3, 123456789.125, 9007199254740991, 9007199254740992,
    9223372036854775808, 18446744073709549568, 18446744073709551616, 1e19, 1.8e19, 9.999999999, 0.999999999999, 0.45, 0.05,
    0.95, 99.995, 1e15, 1e16, 1e17, 1e18, 4.35, 0.000001, 1844674407370955.2, 184467440737095.52, 1.7976931348623157e308,
    NaN, Infinity, -Infinity, 0.49999999999999994, 0.5000000000000001, 1 - 2 ** -53, 2 ** -1074, 2 ** -64, 2 ** -65, 2 ** -128,
    2 ** -129, 2 ** -127, 2 ** 63 - 1024, 2 ** 64 - 2048];
  for (const x of edge) for (let p = 0n; p <= 21n; p++) { fixedCases.push([x, p]); fixedCases.push([-x, p]); }
  for (let k = 0; k < 1500; k++) fixedCases.push([ofBits(R.u64()), BigInt(R.below(20))]);           // any bit pattern
  for (let k = 0; k < 6000; k++) {                                                                     // every size that can print
    const mant = Number(R.u64() >> 11n) / 2 ** 53 + 1, x = mant * 2 ** (R.below(140) - 75);
    fixedCases.push([R.below(2) ? -x : x, BigInt(R.below(20))]);
  }
  for (let k = 0; k < 2000; k++) {                                                                     // exact ties: odd / 2^(places+1)
    const p = BigInt(R.below(20)), odd = Number((R.u64() >> BigInt(12 + R.below(50))) | 1n);
    fixedCases.push([(R.below(2) ? -odd : odd) / 2 ** (Number(p) + 1), p]);
  }
  for (let k = 0; k < 1500; k++) {                                                                     // decimals near a tie
    const p = R.below(8), x = (R.below(2000000) * 10 + 5) / 10 ** (p + 1);
    fixedCases.push([x, BigInt(p)]); fixedCases.push([-x, BigInt(p)]);
  }
  fixedCases.push([1.5, 1n << 63n], [1.5, (1n << 64n) - 1n], [0, 20n], [NaN, 99n], [-Infinity, 99n]);
  let inDomain = 0;
  for (const [x, p] of fixedCases) {
    const r = call(3, bitsOf(x), p, 0), got = latin(r.output), want = fixedReference(x, p);
    check(r.halt === 0 && got === want, "tx_put_fixed " + x + " places " + p, got + " != " + want);
    count("tx_put_fixed");
    if (!/^[a-z-]/.test(want) || /^-\d/.test(want)) {
      inDomain++;
      check(got === x.toFixed(Number(p)), "tx_put_fixed equals toFixed " + x + " places " + p, got + " != " + x.toFixed(Number(p)));
    }
  }
  group.notes.tx_put_fixed_compared_with_toFixed = inDomain;

  // UTF-8 code points
  const point = () => [R.below(0x80), 0x80 + R.below(0x780), 0x800 + R.below(0xD000), 0xE000 + R.below(0x2000),
                       0x10000 + R.below(0x100000)][R.below(5)];
  for (let k = 0; k < 1500; k++) {
    const points = Array.from({ length: k === 0 ? 0 : R.below(60) }, point);
    const bytes = new TextEncoder().encode(String.fromCodePoint(...points));
    const r = call(4, 0, 0, 0, bytes);
    check(word(r) === BigInt(points.length), "tx_utf8_count case " + k, String(word(r)));
    count("tx_utf8_count");
  }

  // compare, equal, find, zero-ended length, copy (overlapping), fill
  for (let k = 0; k < 2500; k++) {
    const n = R.below(200), payload = new Uint8Array(2 * n + R.below(8));
    for (let i = 0; i < payload.length; i++) payload[i] = R.below(k % 3 ? 4 : 256);
    if (R.below(2)) payload.copyWithin(n, 0, n);                 // equal halves ...
    if (n && R.below(2)) payload[n + R.below(n)] ^= 1 + R.below(255);  // ... with one byte changed
    const a = payload.subarray(0, n), b = payload.subarray(n, 2 * n);
    const order = Buffer.compare(a, b), want = order === 0 ? 0n : order < 0 ? 1n : 2n;
    check(word(call(5, 0, n, n, payload)) === want, "tx_cmp case " + k);
    check(word(call(9, 0, n, n, payload)) === (order === 0 ? 1n : 0n), "tx_eq case " + k);
    const from = R.below(payload.length + 1), span = R.below(payload.length - from + 1), target = R.below(k % 3 ? 4 : 256);
    const at = payload.subarray(from, from + span).indexOf(target);
    check(word(call(6, from, span, target, payload)) === BigInt(at < 0 ? from + span : from + at), "tx_find case " + k);
    const zero = payload.subarray(from, from + span).indexOf(0);
    check(word(call(7, from, span, 0, payload)) === BigInt(zero < 0 ? span : zero), "tx_zlen case " + k);
    const to = R.below(payload.length + 1), len = R.below(payload.length - Math.max(from, to) + 1);
    const moved = payload.slice(); moved.copyWithin(to, from, from + len);
    let r = call(8, from, to, len, payload);
    check(r.halt === 0 && hex(r.output) === hex(moved), "tx_copy case " + k);
    const filled = payload.slice(); filled.fill(target, from, from + span);
    r = call(10, from, span, target, payload);
    check(r.halt === 0 && hex(r.output) === hex(filled), "tx_fill case " + k);
    for (const name of ["tx_cmp", "tx_eq", "tx_find", "tx_zlen", "tx_copy", "tx_fill"]) count(name);
  }
  // a range outside tx_buf is an ordinary index halt, not silent damage
  check(call(8, 0, 4159, 2).halt === 4, "tx_copy past the arena halts 4");
  group.notes.cases = counts;
  group.notes.most_fuel_in_one_driver_run = String(maxFuel);

  // the library merged into a module that holds its text as data
  const forms = [];
  { // the top-level forms of the library, as merge_modules.py finds them (comments skipped, depth 2)
    let depth = 0, start = -1, comment = false;
    for (let i = 0; i < source.length; i++) {
      const ch = source[i];
      if (comment) comment = ch !== "\n";
      else if (ch === ";") comment = true;
      else if (ch === "(") { if (++depth === 2) start = i; }
      else if (ch === ")") { if (depth === 2 && start >= 0) { forms.push(source.slice(start, i + 1)); start = -1; } depth--; }
    }
  }
  const picked = forms.filter(f => /^\((define|fn) tx_/.test(f) && !/^\(fn tx_(main|word) /.test(f));
  group.notes.library_forms_merged = picked.length;
  const demoSource = fs.readFileSync(path.join(HERE, "modules", "text_demo.hlir"), "latin1");
  const marker = ";;@@TEXT-LIBRARY@@";
  check(demoSource.split(marker).length === 2, "text_demo marker");
  const merged = demoSource.replace(marker, () => picked.map(f => " " + f).join("\n"));
  const demo = W.compile(merged);
  emitted.set("text_demo (merged)", demo.bytes);
  check(demo.effects === "bounded_stream" && demo.data.length === 5 && demo.bindings.length === 0, "text_demo is sealed, with 5 data arenas");
  const demoInst = runner(new WebAssembly.Instance(new WebAssembly.Module(demo.bytes), {}).exports, demo);
  const rows = ["Bot Battle", "Multiplayer", "Settings", "Quit", "Caf\u00e9 \u20ac\u{1F600}", ""];
  let demoCases = 0;
  for (let k = 0; k < 2500; k++) {
    const row = k < 12 ? k % 6 : R.below(7), score = R.u64() >> BigInt(R.below(64)), delta = R.u64() >> BigInt(R.below(64) * R.below(2));
    const ratio = (Number(R.u64() >> 11n) / 2 ** 53 - 0.5) * 10 ** (R.below(12) - 3), places = R.below(7);
    const r = demoInst.run(words(row, score, delta, bitsOf(ratio), places));
    const label = rows[Math.min(row, 5)];
    const want = label + ": score=" + score + " delta=" + BigInt.asIntN(64, delta) + " ratio=" + ratio.toFixed(places) +
                 " chars=" + [...label].length + "\n";
    check(r.halt === 0 && Buffer.from(r.output).toString("utf8") === want, "text_demo case " + k,
          JSON.stringify(Buffer.from(r.output).toString("utf8")) + " != " + JSON.stringify(want));
    demoCases++;
  }
  group.notes.text_demo_cases = demoCases;
}

// =================================================================================================
// 3b. Behaviour: platform modules, record and replay
// =================================================================================================
function makeBindings(name, bytes, dirName = "") {
  const dir = path.join(GENERATED, dirName);
  fs.mkdirSync(dir, { recursive: true });
  const wasmPath = path.join(dir, name + ".wasm");
  fs.writeFileSync(wasmPath, bytes);
  const run = spawnSync(process.execPath, [TOOL, wasmPath], { encoding: "utf8" });
  return { status: run.status, stdout: run.stdout, stderr: run.stderr, dir,
           json: path.join(dir, name + ".bindings.json"), layer: path.join(dir, name + ".bindings.mjs") };
}

// The scripted platform: everything it answers comes from a seed. `sinks` is what it was told.
function scriptedPlatform(seed) {
  const R = rng(seed);
  const sinks = [];
  let clock = 1000;
  const specials = [NaN, -0, Infinity, -Infinity, 5e-324, ofBits(0x7ff0000000000001n), ofBits(0xfff8000000000123n)];
  const profile = {
    gfx_upload: (slot, count, verts) => { sinks.push(["gfx_upload", [slot, count], sha256(verts)]); },
    gfx_draw: (first, count, scale) => { sinks.push(["gfx_draw", [first, count, scale], null]); },
    text_draw: { signature: "sink(f64,f64,u64) reads", fn: (x, y, n, label) => { sinks.push(["text_draw", [x, y, n], sha256(label)]); } },
    clock_ms: { signature: "source() -> f64", fn: () => {
      if (R.below(12) === 0) return specials[R.below(specials.length)];
      clock += R.below(40000) / 1000;
      return clock;
    } },
    input_poll: (limit, events) => {
      const count = R.below(limit + 1), view = new DataView(events.buffer, events.byteOffset, events.byteLength);
      for (let k = 0; k < count; k++) {
        view.setBigUint64(16 * k, R.below(3) ? BigInt(R.below(300)) : R.u64(), true);
        view.setBigUint64(16 * k + 8, R.below(6) ? bitsOf((R.below(2000000) - 1000000) / 1024) : R.u64(), true);
      }
      const ragged = count < limit && R.below(4) === 0 ? 1 + R.below(15) : 0;   // part of one more event
      for (let k = 0; k < ragged; k++) events[16 * count + k] = R.below(256);
      return 16 * count + ragged;
    },
    store_get: { bigint: true, fn: (key, label, saved) => {
      const n = [0, 8, 16, 32][R.below(4)];
      for (let k = 0; k < n; k++) saved[k] = R.below(256);
      return R.below(2) ? n : BigInt(n);
    } },
    not_bound_by_this_module: () => { throw new Error("never called"); },
  };
  return { profile, sinks };
}

async function platform() {
  begin("platform", "platform modules: bindings section, generated layer, record and replay, fuel, halt 11");
  const compileFile = name => {
    const compiled = W.compile(fs.readFileSync(path.join(HERE, "modules", name + ".hlir"), "latin1"));
    emitted.set("module " + name, compiled.bytes);
    return compiled;
  };
  const demo = compileFile("platform_demo"), fuelModule = compileFile("platform_fuel"), writes = compileFile("platform_writes");

  // ---- make_bindings: the list comes out of the module --------------------------------------------
  const made = makeBindings("platform_demo", demo.bytes);
  check(made.status === 0, "make_bindings platform_demo", made.stderr);
  const again = makeBindings("platform_demo", demo.bytes, "again");
  check(again.status === 0 && fs.readFileSync(made.json).equals(fs.readFileSync(again.json)) &&
        fs.readFileSync(made.layer).equals(fs.readFileSync(again.layer)), "make_bindings is deterministic");
  const info = JSON.parse(fs.readFileSync(made.json, "utf8"));
  const section = WebAssembly.Module.customSections(new WebAssembly.Module(demo.bytes), "mosaic.bindings");
  check(section.length === 1 && info.sha256 === sha256(Buffer.from(section[0])), "bindings.json sha256 = SHA-256 of the section payload");
  check(info.effects === "platform" && info.bindings.length === 6 && info.data.length === 1, "bindings.json counts");
  check(JSON.stringify(info.bindings.map(b => [b.name, b.class, b.params, b.returns, b.reads, b.writes])) ===
        JSON.stringify(demo.bindings.map(b => [b.name, b.class, b.params, b.returns, b.reads, b.writes])) &&
        JSON.stringify(info.data) === JSON.stringify(demo.data), "bindings.json equals what the compiler reported");
  check(JSON.stringify(info.bindings.map(b => b.signature)) === JSON.stringify(["sink(u64,u64) reads", "sink(u64,u64,f64)",
        "sink(f64,f64,u64) reads", "source() -> f64", "source(u64) -> u64 writes", "source(u64) -> u64 reads writes"]), "signatures");
  const imports = WebAssembly.Module.imports(new WebAssembly.Module(demo.bytes));
  check(imports.every(i => i.module === "mosaic_platform" && i.kind === "function") &&
        JSON.stringify(imports.map(i => i.name)) === JSON.stringify(info.bindings.map(b => b.name)), "imports are mosaic_platform.<binding>, in order");
  const exportsList = WebAssembly.Module.exports(new WebAssembly.Module(demo.bytes)).map(e => e.name);
  check(JSON.stringify(exportsList) === JSON.stringify(["run", "memory", "inputLength", "fuel", "halt"]), "the exports are r003's");
  group.notes.platform_demo = { wasm_bytes: demo.bytes.length, wasm_sha256: sha256(demo.bytes), bindings_sha256: info.sha256,
                                section_bytes: info.payload_bytes };
  const L = await import(pathToFileURL(made.layer).href);
  { // the layer's own SHA-256 against Node's
    const R = rng(7);
    let good = true;
    for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 120, 127, 128, 1000, 70000]) {
      const b = new Uint8Array(n); for (let k = 0; k < n; k++) b[k] = R.below(256);
      good = good && L.sha256Hex(b) === sha256(b);
    }
    check(good, "the generated layer's SHA-256 equals Node's on 13 lengths");
  }

  // ---- live, record, replay ---------------------------------------------------------------------
  const FRAMES = 400, SEED = 68001;
  const play = (mode, options = {}, frames = FRAMES) => {
    const script = mode === "replay" ? null : scriptedPlatform(SEED);
    const p = L.instantiate(demo.bytes, script && script.profile, { mode, ...options });
    const r = runner(p.exports, demo);
    const outputs = [], halts = [];
    let fuelUsed = 0n;
    for (let frame = 0; frame < frames; frame++) {
      const result = r.run(words(frame));
      outputs.push(hex(result.output)); halts.push(result.halt); fuelUsed += result.used;
    }
    return { p, outputs, halts, fuelUsed, memory: sha256(r.bytes()), memoryBytes: r.bytes().slice(), sinks: script && script.sinks };
  };
  const live = play("live"), record = play("record");
  check(live.halts.every(h => h === 0), "live run: no halt in " + FRAMES + " frames");
  check(JSON.stringify(live.outputs) === JSON.stringify(record.outputs) && live.memory === record.memory &&
        JSON.stringify(live.sinks) === JSON.stringify(record.sinks) && live.fuelUsed === record.fuelUsed,
        "recording changes nothing: output, memory, sinks and fuel equal the live run");
  const viewRun = play("live", { reads: "view" });
  check(JSON.stringify(live.outputs) === JSON.stringify(viewRun.outputs) && live.memory === viewRun.memory &&
        JSON.stringify(live.sinks) === JSON.stringify(viewRun.sinks), "reads: view gives the same run as reads: copy");
  const log = record.p.takeLog();
  const logText = JSON.stringify(log);
  fs.writeFileSync(path.join(GENERATED, "platform_demo.log.json"), logText + "\n");
  const sinkEntries = log.entries.filter(e => e[0] === "sink"), sourceEntries = log.entries.filter(e => e[0] === "source");
  check(sinkEntries.length === record.sinks.length && sinkEntries.length === record.p.calls.sink &&
        sourceEntries.length === record.p.calls.source, "the log has every call", sinkEntries.length + " " + record.sinks.length);
  { // the logged sink sequence against what the scripted platform itself saw
    let same = sinkEntries.length === record.sinks.length;
    const types = Object.fromEntries(info.bindings.map(b => [b.name, b.params]));
    sinkEntries.forEach((e, k) => {
      const [name, args, digest] = record.sinks[k];
      const text = args.map((v, j) => types[name][j] === "u64" ? BigInt(v).toString() : v !== v ? "nan" : bitsOf(v).toString(16).padStart(16, "0"));
      same = same && e[1] === name && JSON.stringify(e[2]) === JSON.stringify(text) && e[3] === digest;
    });
    check(same, "the logged sink sequence equals what the platform was told (names, arguments, bytes read)");
  }
  const replay = play("replay", { log: JSON.parse(logText) });
  check(JSON.stringify(replay.outputs) === JSON.stringify(record.outputs), "replay: equal output bytes in every frame");
  check(replay.memory === record.memory && Buffer.from(replay.memoryBytes).equals(Buffer.from(record.memoryBytes)), "replay: equal final memory");
  check(JSON.stringify(replay.halts) === JSON.stringify(record.halts) && replay.fuelUsed === record.fuelUsed, "replay: equal halts and fuel");
  let finished = null;
  try { finished = replay.p.finish(); } catch (error) { finished = error; }
  check(finished && finished.calls === log.entries.length, "replay: the log was used up", finished && finished.message);
  const replayed = replay.p.takeLog();
  check(JSON.stringify(replayed.entries.filter(e => e[0] === "sink")) === JSON.stringify(sinkEntries), "replay: equal sink sequence");
  check(JSON.stringify(replayed.entries) === JSON.stringify(log.entries) && replayed.seal === log.seal, "replay: the whole call sequence and seal are equal");
  group.notes.record_replay = { frames: FRAMES, sink_calls: sinkEntries.length, source_calls: sourceEntries.length,
    log_bytes: logText.length, log_seal: log.seal, final_memory_sha256: record.memory, fuel_used: String(record.fuelUsed),
    special_clock_values: sourceEntries.filter(e => e[1] === "clock_ms" && (e[4] === "nan" || /^[78f]ff|^8000/.test(e[4]))).length,
    ragged_polls: sourceEntries.filter(e => e[1] === "input_poll" && Number(e[4]) % 16).length,
    outputs_sha256: sha256(Buffer.from(record.outputs.join("\n"))) };
  check(group.notes.record_replay.special_clock_values > 5 && group.notes.record_replay.ragged_polls > 5 &&
        sourceEntries.some(e => e[1] === "store_get" && e[4] !== "0"), "the script exercised NaN/infinite clocks, part events and the store");
  check(new Set(record.outputs).size > FRAMES / 2, "the frames differ from each other");

  // ---- a changed log must be noticed ---------------------------------------------------------------
  const reseal = entries => ({ ...log, entries, seal: L.sha256Hex(new TextEncoder().encode(JSON.stringify([log.schema, log.bindings_sha256, entries]))) });
  check(reseal(log.entries).seal === log.seal, "(the test's own reseal reproduces the seal)");
  const copy = () => JSON.parse(JSON.stringify(log.entries));
  const firstPoll = log.entries.findIndex(e => e[1] === "input_poll" && Number(e[4]) >= 32);
  const firstClock = log.entries.findIndex(e => e[1] === "clock_ms" && e[4] !== "nan");
  const firstDraw = log.entries.findIndex(e => e[1] === "gfx_draw");
  { // 1. edited without resealing: refused before anything runs
    const e = copy(); e[firstClock][4] = "4090000000000000";
    throws(() => L.instantiate(demo.bytes, null, { mode: "replay", log: { ...log, entries: e } }), /seal mismatch/, "tampered log (no reseal): seal mismatch");
    throws(() => L.instantiate(demo.bytes, null, { mode: "replay", log: { ...log, seal: log.seal.replace(/^./, c => c === "0" ? "1" : "0") } }), /seal mismatch/, "tampered seal");
    throws(() => L.instantiate(demo.bytes, null, { mode: "replay", log: { ...log, bindings_sha256: "00".repeat(32) } }), /another binding list/, "log for another binding list");
    throws(() => L.instantiate(demo.bytes, null, { mode: "replay", log: { entries: [] } }), /not a mosaic\.platform\.log\.v1 log/, "not a log");
    throws(() => L.instantiate(demo.bytes, null, { mode: "replay" }), /not a mosaic\.platform\.log\.v1 log/, "replay without a log");
  }
  const diverges = (entries, name, expectIndex) => {
    let outcome = "no error";
    let state = null;
    try {
      state = play("replay", { log: reseal(entries) });
      state.p.finish();
    } catch (error) { outcome = error instanceof L.ReplayError ? "ReplayError at " + error.index : "other: " + error.message; }
    if (outcome === "no error") {
      // a change the module never looks at cannot show in the call sequence; then output or memory must differ
      outcome = JSON.stringify(state.outputs) !== JSON.stringify(record.outputs) || state.memory !== record.memory
        ? "output or memory differs" : "UNNOTICED";
    }
    check(outcome !== "UNNOTICED" && !outcome.startsWith("other") && (expectIndex === undefined || outcome === "ReplayError at " + expectIndex),
          "tampered log (resealed): " + name, outcome);
    return outcome;
  };
  const outcomes = {};
  { const e = copy(); e[firstClock][4] = bitsOf(123456.5).toString(16).padStart(16, "0"); outcomes.source_result = diverges(e, "a clock answer changed"); }
  { const e = copy(); const w = e[firstPoll][5]; e[firstPoll][5] = (w[0] === "f" ? "0" : "f") + w.slice(1); outcomes.written_bytes = diverges(e, "bytes written by input_poll changed"); }
  { const e = copy(); e[firstPoll][4] = String(Number(e[firstPoll][4]) - 16); e[firstPoll][5] = e[firstPoll][5].slice(0, -32); outcomes.count = diverges(e, "an event dropped from a poll"); }
  { const e = copy(); e[firstDraw][2][1] = String(BigInt(e[firstDraw][2][1]) + 1n); outcomes.sink_argument = diverges(e, "a sink argument changed", firstDraw); }
  { const e = copy(); e.splice(firstDraw, 1); outcomes.sink_removed = diverges(e, "a sink call removed", firstDraw); }
  { const e = copy(); e.splice(firstDraw, 0, e[firstDraw]); outcomes.sink_repeated = diverges(e, "a sink call repeated", firstDraw + 1); }
  { const e = copy(); [e[firstDraw - 1], e[firstDraw]] = [e[firstDraw], e[firstDraw - 1]]; outcomes.reordered = diverges(e, "two calls swapped", firstDraw - 1); }
  { const e = copy(); e[firstDraw][3] = "00".repeat(32); outcomes.sink_bytes_field = diverges(e, "a digest where a sink reads nothing", firstDraw); }
  { const e = copy(); const up = e.findIndex(x => x[1] === "gfx_upload"); e[up][3] = "00".repeat(32); outcomes.sink_bytes = diverges(e, "the bytes a sink read changed", up); }
  { const e = copy(); e.pop(); outcomes.truncated = diverges(e, "the last entry removed", e.length); }
  { const e = copy(); e.push(e.at(-1)); outcomes.extended = diverges(e, "an entry added at the end", e.length - 1); }
  group.notes.tamper_outcomes = outcomes;

  // ---- what stops instantiation ----------------------------------------------------------------------
  const good = () => scriptedPlatform(1).profile;
  { const p = good(); delete p.clock_ms; throws(() => L.instantiate(demo.bytes, p), /missing binding clock_ms \(source\(\) -> f64\)/, "a missing binding stops instantiation"); }
  throws(() => L.instantiate(demo.bytes, null), /missing binding gfx_upload/, "no profile at all");
  { const p = good(); p.clock_ms = { signature: "source() -> u64", fn: () => 0 };
    throws(() => L.instantiate(demo.bytes, p), /signature mismatch for clock_ms: the profile says "source\(\) -> u64", the module declares "source\(\) -> f64"/, "a signature mismatch stops instantiation"); }
  { const p = good(); const f = () => {}; f.signature = "sink(u64,u64)"; p.gfx_upload = f;
    throws(() => L.instantiate(demo.bytes, p), /signature mismatch for gfx_upload/, "a signature carried by the function itself"); }
  throws(() => L.instantiate(demo.bytes, good(), { requireSignatures: true }), /declares no signature for gfx_upload/, "requireSignatures");
  { const p = good(); p.gfx_draw = 5; throws(() => L.instantiate(demo.bytes, p), /missing binding gfx_draw/, "a profile entry that is not a function"); }
  throws(() => L.instantiate(fuelModule.bytes, good()), /binding list mismatch/, "a layer generated for another module");
  { // the same module with one byte of its bindings section changed (a sink turned into a source)
    const bytes = demo.bytes.slice(), text = Buffer.from(bytes).toString("latin1");
    const at = text.indexOf("mosaic.bindings") + "mosaic.bindings".length + 2 + 1 + 1 + "gfx_upload".length;
    check(bytes[at] === 0, "(the class byte of gfx_upload is where the test expects it)");
    bytes[at] = 1;
    check(WebAssembly.validate(bytes), "(the edited module is still valid WebAssembly)");
    throws(() => L.instantiate(bytes, good()), /binding list mismatch/, "a module whose bindings section was edited");
    const edited = makeBindings("edited", bytes, "edited");
    check(edited.status === 2 && /source gfx_upload result/.test(edited.stderr), "make_bindings refuses the edited section", edited.stderr);
  }
  throws(() => L.instantiate(demo.bytes, good(), { mode: "sideways" }), /mode sideways/, "unknown mode");
  { // the raw engine check: an import object without one of the functions
    let message = "";
    try { new WebAssembly.Instance(new WebAssembly.Module(demo.bytes), { mosaic_platform: {} }); } catch (error) { message = error.constructor.name; }
    check(message === "LinkError" || message === "TypeError", "without the layer the engine itself refuses a missing import", message);
  }
  { // make_bindings on modules without bindings
    const sealed = W.compile("(module s (profile sh2) (entry main) (fuel 9) (effects bounded_stream) (input 8) (output 8) (fn main (params) (locals) (returns u64) (block (return (u64 0)))))");
    emitted.set("inline sealed", sealed.bytes);
    check(makeBindings("sealed", sealed.bytes, "sealed").status === 1, "make_bindings: exit 1 for a sealed module without data");
    fs.mkdirSync(path.join(GENERATED, "garbage"), { recursive: true });
    check(makeBindings("garbage", Buffer.from("not a module"), "garbage").status === 2, "make_bindings: exit 2 for a file that is no module");
    const data = W.compile(fs.readFileSync(path.join(HERE, "fixtures", "accept", "data_layout.hlir"), "latin1"));
    const dm = makeBindings("data_layout", data.bytes);
    const di = dm.status === 0 ? JSON.parse(fs.readFileSync(dm.json, "utf8")) : {};
    check(dm.status === 0 && di.effects === "bounded_stream" && di.bindings.length === 0 && JSON.stringify(di.data) === JSON.stringify(data.data),
          "make_bindings on a sealed data module: no bindings, the data arenas listed");
    const DL = await import(pathToFileURL(dm.layer).href);
    const p = DL.instantiate(data.bytes, {});
    check(runner(p.exports, data).run(new Uint8Array(0)).halt === 0, "a sealed data module runs through its (empty) generated layer");
  }

  // ---- fuel --------------------------------------------------------------------------------------
  { const fm = makeBindings("platform_fuel", fuelModule.bytes);
    const FL = await import(pathToFileURL(fm.layer).href);
    // tick k (1-based) pays for: fa, fa, nothing (assign), fq, nothing (assign), fq, fq, nothing (return)
    const paysFor = ["fa", "fa", null, "fq", null, "fq", "fq", null];
    const table = [];
    for (const route of ["raw imports", "generated layer"]) {
      for (let fuel = 0n; fuel <= 9n; fuel++) {
        const seen = [];
        let answers = 0n;
        const fa = v => { seen.push("fa"); }, fq = () => { seen.push("fq"); return ++answers; };
        const x = route === "raw imports"
          ? new WebAssembly.Instance(new WebAssembly.Module(fuelModule.bytes), { mosaic_platform: { fa, fq } }).exports
          : FL.instantiate(fuelModule.bytes, { fa, fq }).exports;
        const r = runner(x, fuelModule).run(new Uint8Array(0), fuel);
        const complete = fuel >= 8n;
        const wantCalls = paysFor.slice(0, Number(complete ? 8n : fuel)).filter(Boolean);
        check(r.halt === (complete ? 0 : 8) && r.used === (complete ? 8n : fuel) && JSON.stringify(seen) === JSON.stringify(wantCalls),
              "fuel " + fuel + " through " + route, JSON.stringify({ halt: r.halt, used: String(r.used), seen }));
        if (complete) check(r.output.length === 5, "fuel run result: the answers 1, then 2 + 3, so 5 output bytes", r.output.length);
        if (route === "raw imports") table.push({ fuel: Number(fuel), halt: r.halt, used: Number(r.used), calls: seen.length });
      }
    }
    check(String(fuelModule.fuel) === "8", "platform_fuel declares exactly the fuel it needs");
    group.notes.fuel_table = table;
  }

  // ---- halt 11 -------------------------------------------------------------------------------------
  { // ---- r005: a writable packed byte arena read and written by the platform -------------------------
    const pb = compileFile("platform_bytes"), pm = makeBindings("platform_bytes", pb.bytes);
    const refs = pb.bindings.flatMap(b => [b.reads, b.writes]).filter(Boolean).map(a => [a.name, a.bytes, a.stride]);
    check(JSON.stringify(refs) === '[["pb_key",5,1],["pb_text",40,1],["pb_text",40,1]]', "byte arenas in the bindings list: byte length, stride 1", JSON.stringify(refs));
    const PL = await import(pathToFileURL(pm.layer).href);
    const text = "Kills 12, {deaths} zero", seen = [];
    const profile = count => ({
      fetch: (slot, key, to) => { seen.push(slot, Buffer.from(key).toString("latin1"), to.length); to.set(Buffer.from(text, "latin1")); return count; },
      show: (n, shown) => { seen.push(n, Buffer.from(shown).toString("latin1")); } });
    const p = PL.instantiate(pb.bytes, profile(text.length), { mode: "record" });
    const r = runner(p.exports, pb).run(new Uint8Array(0));
    check(r.halt === 0 && Buffer.from(r.output).toString("latin1") === "\x17\0\0\0\0\0\0\0KILLS 12", "the module reads and rewrites the bytes the source wrote", hex(r.output));
    check(JSON.stringify(seen) === JSON.stringify([7, "score", 40, 23, text.toUpperCase().padEnd(40, "\0")]), "the platform sees packed bytes", JSON.stringify(seen));
    const log = p.takeLog();
    const again = PL.instantiate(pb.bytes, null, { mode: "replay", log });
    const back = runner(again.exports, pb).run(new Uint8Array(0));
    check(back.halt === 0 && hex(back.output) === hex(r.output) && back.used === r.used, "replay of a byte arena log");
    const all = PL.instantiate(pb.bytes, profile(40)), over = PL.instantiate(pb.bytes, profile(41));
    check(runner(all.exports, pb).run(new Uint8Array(0)).halt === 0, "a count of the whole byte arena");
    check(runner(over.exports, pb).run(new Uint8Array(0)).halt === 11, "a count above a byte arena's length halts with 11");
  }
  { const wm = makeBindings("platform_writes", writes.bytes);
    const WL = await import(pathToFileURL(wm.layer).href);
    const cases = [];
    const raw = (fill, time = () => 1.5) => runner(new WebAssembly.Instance(new WebAssembly.Module(writes.bytes),
      { mosaic_platform: { wfill: fill, wtime: time } }).exports, writes).run(new Uint8Array(0));
    const viaLayer = (fill, time = () => 1.5, options = {}) => {
      const p = WL.instantiate(writes.bytes, { wfill: fill, wtime: time }, options);
      const r = runner(p.exports, writes).run(new Uint8Array(0));
      return { ...r, p };
    };
    const outWords = r => r.halt ? null : [new DataView(r.output.buffer).getBigUint64(0, true), new DataView(r.output.buffer).getBigUint64(8, true)];
    // the module's own check, with no layer at all
    for (const [count, halt] of [[0n, 0], [15n, 0], [16n, 0], [17n, 11], [1n << 32n, 11], [-1n, 11], [(1n << 63n), 11]]) {
      const r = raw(() => count);
      check(r.halt === halt && (halt || outWords(r)[0] === count), "raw import: count " + count + " -> halt " + halt, r.halt);
      cases.push({ route: "raw", count: String(BigInt.asUintN(64, count)), halt: r.halt });
    }
    check(raw(() => 3n, () => NaN).halt === 0 && outWords(raw(() => 3n, () => NaN))[1] === 0xFFF8000000000000n, "a NaN from the platform becomes the default NaN");
    check(outWords(raw(() => 3n, () => -0))[1] === 1n << 63n && outWords(raw(() => 3n, () => Infinity))[1] === 0x7FF0000000000000n, "other f64 results pass unchanged");
    // through the layer: the same check, and the layer's own
    for (const [what, fill, time, halt, pattern] of [
      ["count 16", () => 16, undefined, 0, null],
      ["count 17 (the module's check)", () => 17, undefined, 11, null],
      ["count 2^53 as BigInt", () => 1n << 53n, undefined, 11, null],
      ["a string for a u64", () => "16", undefined, 11, /returned 16 \(string\) for a u64/],
      ["a negative count", () => -1, undefined, 11, /returned -1 \(number\) for a u64/],
      ["a fractional count", () => 1.5, undefined, 11, /returned 1\.5 \(number\) for a u64/],
      ["a count of 2^64", () => 1n << 64n, undefined, 11, /for a u64/],
      ["nothing returned", () => undefined, undefined, 11, /returned undefined/],
      ["a BigInt for an f64", () => 1, () => 5n, 11, /returned 5 \(bigint\) for an f64/],
      ["a function that throws", () => { throw new Error("socket closed"); }, undefined, 11, /wfill threw: socket closed/],
    ]) {
      const r = viaLayer(fill, time);
      const ok = r.halt === halt && (pattern === null || (r.error instanceof WL.PlatformError && r.error.halt === 11 && pattern.test(r.error.message)));
      check(ok, "layer: " + what + " -> halt " + halt, r.halt + " " + (r.error && r.error.message));
      cases.push({ route: "layer", what, halt: r.halt });
    }
    // record mode: bytes changed at or past the returned count
    const sloppy = cells => { cells.fill(0xAB); return 8; };
    const rec = viaLayer(sloppy, undefined, { mode: "record" });
    check(rec.halt === 11 && /returned the count 8 but changed byte 8 of w_cells/.test(rec.error.message), "record: a write past the returned count is a breach", rec.error && rec.error.message);
    check(viaLayer(sloppy).halt === 0, "(live mode does not look for it: see DESIGN-NOTES)");
    // a recorded halt 11 replays as a halt 11
    const bad = viaLayer(() => 17, undefined, { mode: "record" });
    const badLog = bad.p.takeLog();
    const again11 = WL.instantiate(writes.bytes, null, { mode: "replay", log: badLog });
    const r11 = runner(again11.exports, writes).run(new Uint8Array(0));
    check(bad.halt === 11 && r11.halt === 11 && badLog.entries.length === 1 && badLog.entries[0][5] === null && again11.finish().calls === 1,
          "a recorded halt 11 replays as halt 11");
    // NaN through record and replay
    const nanRun = viaLayer(cells => { cells[0] = 7; return 1; }, () => ofBits(0x7ff4000000000001n), { mode: "record" });
    const nanLog = nanRun.p.takeLog();
    const nanReplay = WL.instantiate(writes.bytes, null, { mode: "replay", log: nanLog });
    const nr = runner(nanReplay.exports, writes).run(new Uint8Array(0));
    check(nanLog.entries[1][4] === "nan" && hex(nr.output) === hex(nanRun.output) && outWords(nr)[1] === 0xFFF8000000000000n, "a NaN clock records as nan and replays to the same bits");
    // a u64 above 2^53 needs a BigInt entry
    const big = W.compile("(module b (profile sh2) (entry main) (fuel 9) (effects platform) (input 8) (output 8) (bind bs (class sink) (params (v u64))) (fn main (params) (locals) (returns u64) (block (host bs (u64 18446744073709551615)) (return (u64 0)))))");
    emitted.set("inline big argument", big.bytes);
    const bm = makeBindings("big_argument", big.bytes);
    const BL = await import(pathToFileURL(bm.layer).href);
    let got = null;
    throws(() => runner(BL.instantiate(big.bytes, { bs: v => { got = v; } }).exports, big).run(new Uint8Array(0)), /above 2\^53 - 1: its profile entry must say bigint: true/, "a u64 above 2^53 is not handed over as a Number");
    runner(BL.instantiate(big.bytes, { bs: { bigint: true, fn: v => { got = v; } } }).exports, big).run(new Uint8Array(0));
    check(got === (1n << 64n) - 1n, "with bigint: true the u64 arrives whole and unsigned", String(got));
    group.notes.halt11_cases = cases;
  }

  // ---- cost of a call (open item O3), for information only: no pass or fail rests on it -------------
  { const bench = W.compile(`(module bench (profile sh2) (entry main) (fuel 100000000) (effects platform) (input 8) (output 8)
      (bind bu (class sink) (params (a u64) (b u64) (c u64)))
      (bind bf (class sink) (params (a f64) (b f64) (c f64)))
      (fn main (params) (locals (i u64) (n u64) (x f64)) (returns u64) (block
        (assign n (getword input byte (u64 0))) (assign i (u64 0)) (assign x (f64 0.5))
        (while 100000000 (lt i n) (block
          (if (eq (band n (u64 1)) (u64 0)) (block (host bu i i i)) (block (host bf x x x)))
          (assign i (add i (u64 1)))))
        (return (u64 0)))))`);
    emitted.set("inline bench", bench.bytes);
    const bm = makeBindings("bench", bench.bytes);
    const BL = await import(pathToFileURL(bm.layer).href);
    let sum = 0;
    const N = 400000n;
    const time = (x, n) => { const r = runner(x, bench); r.run(words(n)); const t = performance.now(); r.run(words(n)); return (performance.now() - t) * 1e6 / Number(n); };
    const rawX = new WebAssembly.Instance(new WebAssembly.Module(bench.bytes), { mosaic_platform: { bu: (a, b, c) => { sum += Number(a); }, bf: (a, b, c) => { sum += a; } } }).exports;
    const mk = options => BL.instantiate(bench.bytes, { bu: (a, b, c) => { sum += a; }, bf: (a, b, c) => { sum += a; } }, options).exports;
    group.notes.call_cost_ns_informational = {
      note: "one loop pass with one sink call of three arguments, nanoseconds, this machine, one timing each after a warm-up",
      raw_import_u64_bigint: Math.round(time(rawX, N)), raw_import_f64: Math.round(time(rawX, N + 1n)),
      layer_live_u64: Math.round(time(mk({}), N)), layer_live_f64: Math.round(time(mk({}), N + 1n)),
      layer_record_u64: Math.round(time(mk({ mode: "record" }), 100000n)),
    };
    void sum;
  }
}

// =================================================================================================
// 4. Every module this run compiled: valid WebAssembly, and it instantiates in Node.
// =================================================================================================
function validate() {
  begin("validate", "every emitted module validates and instantiates");
  for (const [name, bytes] of emitted) {
    const valid = WebAssembly.validate(bytes);
    check(valid, "WebAssembly.validate " + name);
    if (!valid) continue;
    try {
      const module = new WebAssembly.Module(bytes);
      const table = Object.fromEntries(WebAssembly.Module.imports(module).map(i => [i.name, () => {}]));
      const x = new WebAssembly.Instance(module, { mosaic_platform: table }).exports;
      check(typeof x.run === "function" && x.memory instanceof WebAssembly.Memory && x.fuel && x.halt && x.inputLength, "exports " + name);
    } catch (error) { check(false, "instantiate " + name, error.message); }
  }
  group.notes.modules = emitted.size;
  group.notes.note = "every module this runner compiled";
}

// =================================================================================================
fs.mkdirSync(GENERATED, { recursive: true });
const started = Date.now();
let crashed = null;
try {
  fixtures();
  textLibrary();
  await platform();
  validate();
} catch (error) {
  crashed = error;
  begin("crash", "the runner itself failed");
  check(false, "runner", error && error.stack);
}
const total = groups.reduce((n, g) => n + g.checks, 0), failed = groups.reduce((n, g) => n + g.failed, 0);
const fileHash = p => ({ path: rel(p), sha256: sha256(fs.readFileSync(p)), bytes: fs.statSync(p).size });
const results = {
  schema: "mosaic.compiler.r004.s1s2.qualification.v1",
  target: W.VERSION, node: process.version, platform: process.platform + " " + process.arch,
  scope: "JavaScript reference target only. The self-hosted compiler and the native side are checked by qualify.py.",
  result: failed === 0 && !crashed ? "PASS" : "FAIL",
  checks: total, failed,
  groups,
  files: [R4_PATH, path.join(ROOT, "lib", "text.hlir"), TOOL, path.join(ROOT, "tools", "bindings_layer.template.mjs"),
          path.join(HERE, "run.mjs"), path.join(HERE, "fixtures", "EXPECTED.json")].map(fileHash),
};
fs.writeFileSync(path.join(ROOT, "qualification", "results.json"), JSON.stringify(results, null, 1) + "\n");
for (const g of groups) {
  console.log((g.failed ? "FAIL " : "PASS ") + g.id.padEnd(10) + String(g.checks - g.failed).padStart(6) + " / " + String(g.checks).padEnd(6) + " " + g.title);
  for (const f of g.failures.slice(0, 12)) console.log("       - " + f.name + (f.detail ? ": " + f.detail.slice(0, 220) : ""));
}
console.log((failed === 0 && !crashed ? "RESULT PASS " : "RESULT FAIL ") + (total - failed) + " of " + total + " checks, " +
            ((Date.now() - started) / 1000).toFixed(1) + " s, results in qualification/results.json");
process.exitCode = failed === 0 && !crashed ? 0 : 1;
