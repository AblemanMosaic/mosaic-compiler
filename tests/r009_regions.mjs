// r009: region parameters (arenas as parameters).
//
//   node tests/r009_regions.mjs <compiler.exe>
//
// A parameter declared with a shape, (NAME (bytes read)), (NAME (bytes)) or
// (NAME (record (FIELD TYPE) ...)), takes a region: the argument is a region's name, or a region
// parameter of the calling function passed on. The rule this kit checks is one of substitution:
// a module with region parameters behaves as the module in which every such function is written
// out once for each tuple of regions it is called with, the parameter's name replaced by the
// region's. `copies` below writes that second module from the first. For every program here:
//   - the JavaScript target and the compiler with (target wasm) give the same module bytes;
//   - the native program run on each input gives the JavaScript target's output and halt;
//   - the module of copies, run by the JavaScript target, gives the same output, halt and fuel;
//   - the module of copies, which uses nothing of r009's region parameters, compiles to the bytes
//     the compiler gave before they existed (PINS: sha256 of the native program and of the
//     module, written by `node tests/r009_regions.mjs --pins <compiler built before the change>`);
//   - an index is in range through a parameter exactly where it is in range by name: the last
//     index completes and the next halts 4, for every kind of region and two extents of each;
//   - sources that must be refused are refused by all three, natively and with (target wasm) in
//     the same category;
//   - one WebAssembly instance run again behaves as the instance of the copies run again.
// A last section generates programs at random (a fixed seed) and holds them to the same rule.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { mapOf, faults } from "../tools/sourcemap.mjs";
import {win64Before} from "./win64_before.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const W = createRequire(import.meta.url)(path.join(ROOT, "wasm", "sh2-wasm-f64-strict.js"));
const PLAIN = createRequire(import.meta.url)(path.join(ROOT, "wasm", "sh2-wasm-f64.js"));
const pinMode = process.argv[2] === "--pins";
const EXE = pinMode ? process.argv[3] : process.argv[2];
if (!EXE) { console.error("usage: node tests/r009_regions.mjs <compiler.exe>"); process.exit(2); }
const work = fs.mkdtempSync(path.join(os.tmpdir(), "r009-regions-"));

const PINS = {"kinds":{"native":"81490a2909eca2d78d956e72aab417ca3567c1258f07489894db1b0946dd6995","wasm":"ab11a972d3a2c680a72d46601246276c6e21c40db1c6db21ab4d735d049be05a"},"levels":{"native":"7d0dd3a9e1b9010525d3187b5772ff93857af0b31152f7760b3c6d0637f47f6c","wasm":"1500006c9c8fffd63692080e97d94aeb2c048f82d28d651ab7185b22b7895c89"},"levels_depth_1":{"native":"3982755e630e16869fd7ff51598e75de2b5fb8888d8489a94e6e26e91732dd69","wasm":"6ac6b8a96ffe6a140953cd1be5cdc578abe54af5a27d656e57b43de47874bad3"},"levels_depth_3":{"native":"86e955cc2f7bc729d1d860b8a668c082d97215f7f150a3dceb906a9a3d56f9ab","wasm":"9b659f4b395fdfb5ff3ae9aad69867101e1bc325e6c693ad8c9dc0f091ea9841"},"levels_depth_40":{"native":"39868ef4215b1602869c531b36127dca29eb0f1312decf9283e46a117926eb50","wasm":"895ceb2f31b219e3f9137a077a54aa4ceb94fa2f56658d0dbc65ce30df2c690a"}};

// ---- the module of copies ----------------------------------------------------------------------
// A source as a tree of lists and tokens (a quoted literal is one token), and back.
function read(text) {
  const scan = /;[^\n]*|"(?:[^"\\\n]|\\[^\n])*"|[()]|[^\s()";]+/g, stack = [[]];
  for (let m; (m = scan.exec(text));) {
    if (m[0][0] === ";") continue;
    if (m[0] === "(") stack.push([]);
    else if (m[0] === ")") { const list = stack.pop(); stack.at(-1).push(list); }
    else stack.at(-1).push(m[0]);
  }
  return stack[0][0];
}
const write = node => Array.isArray(node) ? "(" + node.map(write).join(" ") + ")" : node;
const REGION_FORMS = new Set(["get", "put", "getword", "putword", "get32", "put32", "cap", "len"]);
// The same module with no region parameter: a function that has one is written once for every
// tuple of regions it is called with, under a name made of its own and theirs.
function copies(text) {
  const tree = read(text);
  const fns = new Map(tree.filter(form => Array.isArray(form) && form[0] === "fn").map(form => [form[1], form]));
  const shaped = p => Array.isArray(p[1]);
  const generic = form => form[2].slice(1).some(shaped);
  const made = new Set(), added = [];
  const rewrite = (node, env) => {
    if (!Array.isArray(node)) return node;
    if (REGION_FORMS.has(node[0]) && typeof node[1] === "string")
      return [node[0], env.get(node[1]) ?? node[1], ...node.slice(2).map(x => rewrite(x, env))];
    if (node[0] === "call" && fns.has(node[1])) {
      const params = fns.get(node[1])[2].slice(1), regions = [], values = [];
      node.slice(2).forEach((arg, k) => { if (params[k] && shaped(params[k])) regions.push(env.get(arg) ?? arg); else values.push(rewrite(arg, env)); });
      return ["call", copy(node[1], regions), ...values];
    }
    return node.map(x => rewrite(x, env));
  };
  const copy = (name, regions) => {
    const form = fns.get(name), params = form[2].slice(1);
    if (!generic(form)) return name;
    const id = name + "_of_" + regions.join("_");
    if (!made.has(id)) {
      made.add(id);
      const env = new Map();
      let k = 0;
      for (const p of params) if (shaped(p)) env.set(p[0], regions[k++]);
      const at = added.length;
      added.push(null);
      added[at] = ["fn", id, ["params", ...params.filter(p => !shaped(p))], form[3], form[4], rewrite(form[5], env)];
    }
    return id;
  };
  const out = [];
  for (const form of tree) {
    if (!Array.isArray(form) || form[0] !== "fn") out.push(form);
    else if (!generic(form)) out.push([...form.slice(0, 5), rewrite(form[5], new Map())]);
  }
  return write([...out, ...added]).replace(/\(fn /g, "\n (fn ") + "\n";
}

// ---- helpers -----------------------------------------------------------------------------------
let checks = 0;
const bad = [];
const check = (ok, label) => { checks++; if (!ok) bad.push(label); return ok; };
const compiler = text => spawnSync(EXE, [], {input: text, maxBuffer: 1 << 28});
const same = (a, b) => a.length === b.length && Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;
const sha = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const tally = {results: 0, halts: {}};
const note = halt => { if (halt) tally.halts[halt] = (tally.halts[halt] || 0) + 1; else tally.results++; };
const show = r => r.halt + ":" + Buffer.from(r.output).toString("hex") + (r.used === undefined ? "" : " fuel " + r.used);
const jsRun = (instance, bytes) => { try { return instance.run(new Uint8Array(bytes)); } catch (error) { return {halt: -1, output: [], error: String(error.message).slice(0, 60)}; } };
const pins = {};
let built = 0;
// Compile the program three ways and its module of copies with the JavaScript target; returns
// {js, exe, flat} or null. pin: the name under which the copies' bytes are pinned.
function build(name, text, pin) {
  let flatText;
  try { flatText = copies(text); } catch (error) { check(false, `${name}: no module of copies: ${error.message}`); return null; }
  if (pinMode) {
    if (pin) { const n = compiler(flatText), w = compiler("(target wasm)\n" + flatText); pins[pin] = {native: n.status === 0 ? sha(n.stdout) : "exit " + n.status, wasm: w.status === 0 ? sha(w.stdout) : "exit " + w.status}; }
    return null;
  }
  let js, flat;
  try { js = W.compile(text); } catch (error) { check(false, `${name}: the JavaScript target refuses: ${error.message}`); return null; }
  try { flat = W.compile(flatText); } catch (error) { check(false, `${name}: the JavaScript target refuses the module of copies: ${error.message}`); return null; }
  check(same(PLAIN.compile(text).bytes, js.bytes), `${name}: the plain JavaScript target's bytes differ from the strict target's`);
  const w = compiler("(target wasm)\n" + text), n = compiler(text);
  check(w.status === 0 && same(w.stdout, js.bytes), `${name}: (target wasm) differs from the JavaScript target (exit ${w.status & 255})`);
  if (!check(n.status === 0, `${name}: refused natively (exit ${n.status & 255})`)) return null;
  if (pin) {
    const fn = compiler(flatText), fw = compiler("(target wasm)\n" + flatText);
    check(fw.status === 0 && same(fw.stdout, flat.bytes), `${name}: (target wasm) of the module of copies differs from the JavaScript target`);
    check(PINS[pin] && fn.status === 0 && sha(win64Before(fn.stdout)) === PINS[pin].native, `${name}: the native program of the module of copies is not the one the compiler gave before region parameters`);
    check(PINS[pin] && fw.status === 0 && sha(fw.stdout) === PINS[pin].wasm, `${name}: the module of copies is not the one the compiler gave before region parameters`);
  }
  const exe = path.join(work, "p" + (++built) + ".exe");
  fs.writeFileSync(exe, n.stdout);
  return {js, exe, flat, native: n.stdout, wasm: w.stdout, text, flatText};
}
// One input: the native program and the JavaScript target (a fresh instance, or the one given)
// agree; the module of copies gives the same output, halt and fuel. want: the expected halt.
function run(name, b, bytes, want, instances) {
  const js = jsRun(instances ? instances[0] : W.instantiate(b.js), bytes);
  const flat = jsRun(instances ? instances[1] : W.instantiate(b.flat), bytes);
  note(js.halt);
  const ran = instances ? null : spawnSync(b.exe, [], {input: bytes});
  if (ran) check(js.halt > 0 ? ran.status === js.halt && ran.stdout.length === 0 : js.halt === 0 && ran.status === 0 && same(ran.stdout, js.output),
        `${name}: native exit ${ran.status} ${ran.stdout.toString("hex").slice(0, 40)}, JavaScript target ${js.error || show(js)}`);
  check(js.halt >= 0 && js.halt === flat.halt && same(js.output, flat.output) && js.used === flat.used, `${name}: ${js.error || show(js).slice(0, 60)}, the module of copies ${flat.error || show(flat).slice(0, 60)}`);
  if (want !== undefined) check(js.halt === want, `${name}: halt ${js.error || js.halt}, expected ${want}`);
  return js;
}
const u64 = n => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt.asUintN(64, BigInt(n))); return b; };
const head = (name, fuel, input, output, extra = "") => `(module ${name} (profile sh2) (entry main)\n (fuel ${fuel}) (effects bounded_stream) (input ${input}) (output ${output})${extra}\n`;

// ---- 1. every kind of region, two of each, at the exact boundary ---------------------------------
const REC = "(record (x u64) (y f64) (k u8) (s i32) (w i64) (c u32) (t bool))", UREC = "(record (v u64) (b u8))";
// what is in range: the extent, or for the input the length of the run
const BOUND = {output: 64, ba: 16, bb: 40, da: 12, db: 25, ra: 3, rb: 9, ua: 12, ub: 20};
const READERS = ["input", "output", "ba", "bb", "da", "db"], WRITERS = ["output", "ba", "bb"];
// [op, the regions it is called with, the call, cells an access spans]
const OPS = [
  [0, READERS, r => `(call rd ${r} i)`, 1], [1, READERS, r => `(call rdw ${r} i)`, 8], [2, READERS, r => `(call rdd i ${r})`, 4],
  [3, WRITERS, r => `(call wr ${r} i v)`, 1], [4, WRITERS, r => `(call wrw i ${r} v)`, 8], [5, WRITERS, r => `(call wrd i v ${r})`, 4],
  [6, ["ra", "rb"], r => `(call rec ${r} i v)`, 1], [7, ["ua", "ub"], r => `(call urec ${r} i v)`, 8]];
const kinds = head("kinds", 200000, 64, 64) + ` (arena ba 16 (bytes))
 (arena bb 40 (bytes))
 (arena ra 3 ${REC})
 (arena rb 9 ${REC})
 (arena ua 12 ${UREC})
 (arena ub 20 ${UREC})
 (data da (bytes "hello, world"))
 (data db (hex 000102030405060708090a0b0c0d0e0f101112131415161718))
 (fn rd (params (src (bytes read)) (i u64)) (locals) (returns u64)
  (block (return (cast u64 (get src byte i)))))
 (fn rdw (params (src (bytes read)) (i u64)) (locals) (returns u64)
  (block (return (getword src byte i))))
 (fn rdd (params (i u64) (src (bytes read))) (locals) (returns u64)
  (block (return (cast u64 (get32 src byte i)))))
 (fn wr (params (dst (bytes)) (i u64) (v u64)) (locals) (returns u64)
  (block (put dst byte i (cast u8 v)) (return (add (cast u64 (get dst byte i)) (cap dst)))))
 (fn wrw (params (i u64) (dst (bytes)) (v u64)) (locals) (returns u64)
  (block (putword dst byte i v) (return (add (getword dst byte i) (cap dst)))))
 (fn wrd (params (i u64) (v u64) (dst (bytes))) (locals) (returns u64)
  (block (put32 dst byte i (cast u32 v)) (return (add (cast u64 (get32 dst byte i)) (cap dst)))))
 (fn rec (params (t ${REC}) (i u64) (v u64)) (locals (r u64)) (returns u64)
  (block
   (put t x i v) (put t y i (utof v)) (put t k i (cast u8 v)) (put t s i (cast i32 v))
   (put t w i (cast i64 v)) (put t c i (cast u32 v)) (put t t i (eq (band v (u64 1)) (u64 1)))
   (assign r (add (get t x i) (cast u64 (get t y i))))
   (assign r (add r (cast u64 (get t k i))))
   (assign r (add r (cast u64 (get t s i))))
   (assign r (add r (cast u64 (get t w i))))
   (assign r (add r (cast u64 (get t c i))))
   (if (get t t i) (block (assign r (add r (u64 1000)))) (block))
   (return (add r (cap t)))))
 (fn urec (params (t ${UREC}) (i u64) (v u64)) (locals (r u64)) (returns u64)
  (block
   (putword t b i v)
   (assign r (getword t b i))
   (put32 t b i (cast u32 (lshr v (u64 3))))
   (assign r (add r (cast u64 (get32 t b i))))
   (put t v i r)
   (return (add (add r (get t v i)) (cap t)))))
 (fn main (params) (locals (op u64) (w u64) (i u64) (v u64) (r u64) (j u64)) (returns u64)
  (block
   (for 64 j (u64 0) (u64 16) (block (put ba byte j (cast u8 (add (mul j (u64 7)) (u64 1))))))
   (for 64 j (u64 0) (u64 40) (block (put bb byte j (cast u8 (add (mul j (u64 5)) (u64 3))))))
   (for 64 j (u64 0) (u64 64) (block (put output byte j (cast u8 (add (mul j (u64 3)) (u64 9))))))
   (assign op (cast u64 (get input byte (u64 0))))
   (assign w (cast u64 (get input byte (u64 1))))
   (assign i (getword input byte (u64 2)))
   (assign v (getword input byte (u64 10)))
${OPS.flatMap(([op, regions, call]) => regions.map((r, w) => `   (if (and (eq op (u64 ${op})) (eq w (u64 ${w}))) (block (assign r ${call(r)})) (block))`)).join("\n")}
   (putword output byte (u64 0) r)
   (return (u64 64)))))
`;
let boundaryRuns = 0;
{
  const b = build("kinds", kinds, "kinds");
  if (b) for (const [op, regions, , span] of OPS) regions.forEach((region, w) => {
    for (const length of region === "input" ? [18, 19, 33, 64] : [18]) {
      const bound = region === "input" ? length : BOUND[region];
      const last = bound - span;                    // the greatest index whose access is in range
      const indexes = new Set([0n, 1n, BigInt(last), BigInt(last + 1), BigInt(bound - 1), BigInt(bound), BigInt(bound + 1), 255n, 1n << 32n, (1n << 64n) - 1n, (1n << 64n) - BigInt(span), (1n << 64n) - 8n]);
      for (const index of indexes) {
        if (index < 0n) continue;
        const bytes = Buffer.concat([Buffer.from([op, w]), u64(index), u64(0x1122334455667788n + index), Buffer.alloc(46, 0xa5)]).subarray(0, length);
        run(`kinds: op ${op} on ${region} (bound ${bound}), index ${index}`, b, bytes, last >= 0 && index <= BigInt(last) ? 0 : 4);
        boundaryRuns++;
      }
    }
  });
}

// ---- 2. passed on through levels, recursion, many parameters -----------------------------------
const PAIR = "(record (x u64) (k u8))";
const A12 = Array.from({length: 12}, (_, k) => `a${k + 1}`);
const levels = (D = "", fuel = 100000) => head("levels", fuel, 32, 64, D ? "\n " + D : "") + ` (arena ba 16 (bytes))
 (arena bb 24 (bytes))
 (arena ra 4 ${PAIR})
 (arena rb 7 ${PAIR})
 (data da (bytes "0123456789abcdef"))
 (fn copyn (params (src (bytes read)) (dst (bytes)) (n u64)) (locals (i u64)) (returns u64)
  (block (for 64 i (u64 0) n (block (put dst byte i (get src byte i)))) (return n)))
 (fn sum (params (src (bytes read)) (n u64)) (locals (i u64) (s u64)) (returns u64)
  (block (for 64 i (u64 0) n (block (assign s (add s (cast u64 (get src byte i)))))) (return s)))
 (fn lc (params (a (bytes read)) (b (bytes)) (n u64)) (locals) (returns u64)
  (block (return (call copyn a b n))))
 (fn lb (params (n u64) (b (bytes)) (a (bytes read))) (locals) (returns u64)
  (block (return (add (call lc a b n) (u64 1)))))
 (fn la (params (x (bytes)) (n u64) (y (bytes))) (locals (r u64)) (returns u64)
  (block (assign r (call lb n y x)) (return (add r (call lb (udiv n (u64 2)) x y)))))
 (fn swap (params (a (bytes)) (b (bytes)) (n u64) (d u64)) (locals (r u64)) (returns u64)
  (block
   (if (eq d (u64 0)) (block (return (add (mul (call sum a n) (u64 1000)) (call sum b n)))) (block))
   (put a byte (urem d (cap a)) (cast u8 d))
   (assign r (call swap b a n (sub d (u64 1))))
   (return (add r (cap a)))))
 (fn ping (params (t ${PAIR}) (u ${PAIR}) (d u64)) (locals) (returns u64)
  (block
   (if (eq d (u64 0)) (block (return (add (get t x (u64 0)) (cap u)))) (block))
   (put t x (urem d (cap t)) (add (get u x (urem d (cap u))) d))
   (put u k (urem d (cap u)) (cast u8 (get t x (u64 0))))
   (return (call pong u t (sub d (u64 1))))))
 (fn pong (params (u ${PAIR}) (t ${PAIR}) (d u64)) (locals (r u64)) (returns u64)
  (block
   (if (eq d (u64 0)) (block (return (cast u64 (get u k (u64 0))))) (block))
   (assign r (call ping t u (sub d (u64 1))))
   (return (add r (u64 3)))))
 (fn down (params (a (bytes)) (b (bytes read)) (n u64)) (locals) (returns u64)
  (block
   (if (eq n (u64 0)) (block (return (cast u64 (get b byte (u64 1))))) (block))
   (put a byte (u64 0) (cast u8 n))
   (return (add (u64 1) (call down a b (sub n (u64 1)))))))
 (fn many (params (p1 (bytes read)) (v1 u64) (p2 (bytes)) (v2 f64) (p3 ${PAIR}) (v3 u8) (p4 ${PAIR}) (v4 i32) (p5 (bytes read)) (v5 bool) (p6 (bytes)) (v6 i64)) (locals (r u64)) (returns u64)
  (block
   (put p2 byte v1 v3)
   (put p6 byte (u64 2) (get p1 byte v1))
   (put p3 x (u64 1) (cast u64 v2))
   (put p4 k (u64 2) (get p5 byte (u64 3)))
   (assign r (add (get p3 x (u64 1)) (cast u64 (get p4 k (u64 2)))))
   (assign r (add r (add (cast u64 v4) (cast u64 v6))))
   (if v5 (block (assign r (add r (cast u64 (get p2 byte v1))))) (block))
   (return (add r (add (cap p2) (add (cap p3) (add (cap p4) (cap p6))))))))
 (fn six (params (a (bytes read)) (v1 u64) (v2 u64) (v3 u64) (v4 u64)) (locals) (returns u64)
  (block (return (add (add (cast u64 (get a byte v1)) (mul v2 (u64 256))) (add (mul v3 (u64 65536)) (mul v4 (u64 16777216)))))))
 (fn seven (params (v1 u64) (a (bytes read)) (b (bytes)) (c (bytes read))) (locals) (returns u64)
  (block (put b byte v1 (get a byte v1)) (return (add (cast u64 (get b byte v1)) (cast u64 (get c byte v1))))))
 (fn twelve (params ${A12.map(a => `(${a} (bytes read))`).join(" ")}) (locals (r u64)) (returns u64)
  (block
${A12.map((a, k) => `   (assign r (add (mul r (u64 3)) (cast u64 (get ${a} byte (u64 ${k % 4})))))`).join("\n")}
   (return r)))
 (fn last (params (v1 u64) (v2 u64) (t ${PAIR})) (locals) (returns u64)
  (block (put t x v1 v2) (return (add (get t x v1) (cap t)))))
 (fn main (params) (locals (mode u64) (n u64) (d u64) (r u64) (j u64)) (returns u64)
  (block
   (for 64 j (u64 0) (u64 16) (block (put ba byte j (cast u8 (add (mul j (u64 7)) (u64 1))))))
   (for 64 j (u64 0) (u64 24) (block (put bb byte j (cast u8 (add (mul j (u64 5)) (u64 3))))))
   (assign mode (cast u64 (get input byte (u64 0))))
   (assign n (getword input byte (u64 1)))
   (assign d (getword input byte (u64 9)))
   (if (eq mode (u64 0)) (block (assign r (call la ba n bb))) (block))
   (if (eq mode (u64 1)) (block (assign r (call la output n ba))) (block))
   (if (eq mode (u64 2)) (block (assign r (call swap ba bb n d))) (block))
   (if (eq mode (u64 3)) (block (assign r (call swap output ba n d))) (block))
   (if (eq mode (u64 4)) (block (assign r (call ping ra rb d))) (block))
   (if (eq mode (u64 5)) (block (assign r (call pong rb ra d))) (block))
   (if (eq mode (u64 6)) (block (assign r (call many input n ba (f64 2.5) ra (u8 9) rb (i32 -4) da (lt n d) output (i64 -6)))) (block))
   (if (eq mode (u64 7)) (block (assign r (call many da n bb (f64 1e3) rb (u8 200) rb (i32 7) input (lt n d) bb (i64 5)))) (block))
   (if (eq mode (u64 8)) (block (assign r (call six input n d (u64 3) (u64 4)))) (block))
   (if (eq mode (u64 9)) (block (assign r (call six da n d (u64 5) (u64 6)))) (block))
   (if (eq mode (u64 10)) (block (assign r (call seven n input ba da))) (block))
   (if (eq mode (u64 11)) (block (assign r (call seven n bb output ba))) (block))
   (if (eq mode (u64 12)) (block (assign r (call twelve input output ba bb da input output ba bb da ba bb))) (block))
   (if (eq mode (u64 13)) (block (assign r (call last n d ra))) (block))
   (if (eq mode (u64 14)) (block (assign r (call last n d rb))) (block))
   (if (eq mode (u64 15)) (block (assign r (call down ba da n))) (block))
   (if (eq mode (u64 16)) (block (assign r (call down output input n))) (block))
   (if (eq mode (u64 17)) (block (assign r (call six input (udiv n (u64 0)) (cast u64 (get input byte (u64 99))) (u64 3) (u64 4)))) (block))
   (if (eq mode (u64 18)) (block (assign r (call seven (cast u64 (get input byte (u64 99))) input ba da))) (block))
   (if (eq mode (u64 19)) (block (assign r (call many input (cadd n d) ba (f64 2.5) ra (cast u8 (udiv n (u64 0))) rb (i32 -4) da true output (i64 -6)))) (block))
   (if (eq mode (u64 20)) (block (assign r (call copyn da ba n))) (block))
   (if (eq mode (u64 21)) (block (assign r (call copyn input output n))) (block))
   (putword output byte (u64 32) r)
   (return (u64 40)))))
`;
const levelInput = (mode, n, d, length = 32) => Buffer.concat([Buffer.from([mode]), u64(n), u64(d), Buffer.alloc(15, 0x5a)]).subarray(0, length);
let levelRuns = 0;
{
  const b = build("levels", levels("(depth 40)"), "levels_depth_40");
  // [mode, n, d, the expected halt]
  const cases = [[0, 16, 0, 0], [0, 17, 0, 4], [0, 0, 0, 0], [1, 16, 0, 0], [1, 17, 0, 4], [1, 32, 0, 4], [2, 16, 0, 0], [2, 16, 1, 0], [2, 16, 9, 0], [2, 17, 3, 4], [2, 24, 4, 4],
    [3, 16, 5, 0], [3, 17, 2, 4], [4, 0, 0, 0], [4, 0, 1, 0], [4, 0, 6, 0], [4, 0, 41, 32], [5, 0, 0, 0], [5, 0, 7, 0], [5, 0, 40, 32],
    [6, 0, 1, 0], [6, 15, 1, 0], [6, 16, 1, 4], [6, 31, 0, 4], [6, 3, 3, 0], [7, 15, 20, 0], [7, 11, 1, 0], [7, 16, 1, 4], [8, 31, 2, 0], [8, 32, 2, 4], [9, 15, 2, 0], [9, 16, 2, 4],
    [10, 15, 0, 0], [10, 16, 0, 4], [11, 15, 0, 0], [11, 16, 0, 4], [11, 24, 0, 4], [12, 0, 0, 0], [13, 3, 77, 0], [13, 4, 77, 4], [14, 6, 78, 0], [14, 7, 78, 4],
    [15, 0, 0, 0], [15, 1, 0, 0], [15, 50, 0, 32], [16, 9, 0, 0], [17, 5, 0, 6], [18, 0, 0, 4], [19, 1, 1, 6], [19, (1n << 64n) - 1n, 1, 5], [20, 16, 0, 0], [20, 17, 0, 4], [21, 32, 0, 0], [21, 33, 0, 4]];
  if (b) for (const [mode, n, d, want] of cases) { run(`levels: mode ${mode}, n ${n}, d ${d}`, b, levelInput(mode, n, d), want); levelRuns++; }
  // the input's bound is the length of the run: a shorter run, the same module
  if (b) for (const [length, n, want] of [[20, 20, 0], [20, 21, 4], [17, 17, 0], [17, 18, 4]]) { run(`levels: copy input to output, ${length} bytes given, n ${n}`, b, levelInput(21, n, 0, length), want); levelRuns++; }
  // fuel: exactly enough completes, one less halts 8, through the parameters as through the names
  if (b) {
    const used = Number(W.instantiate(b.js).run(new Uint8Array(levelInput(2, 16, 9))).used);
    for (const [fuel, want] of [[used, 0], [used - 1, 8], [used + 1, 0], [Math.floor(used / 2), 8]]) {
      const tight = build(`levels, fuel ${fuel}`, levels("(depth 40)", fuel));
      if (tight) { run(`levels, fuel ${fuel}: swap 9 deep`, tight, levelInput(2, 16, 9), want); levelRuns++; }
    }
  }
}

// ---- 3. with (depth N): a region parameter changes nothing of the count ------------------------
for (const N of [1, 3, 40]) {
  const b = build(`levels, (depth ${N})`, levels(`(depth ${N})`), `levels_depth_${N}`);
  if (!b) continue;
  // down: n + 1 calls active at the deepest point
  for (const [n, want] of [[N - 1, 0], [N, 32], [N + 1, 32]]) { run(`levels, (depth ${N}): down ${n + 1} calls deep, byte arenas`, b, levelInput(15, n, 0), want); run(`levels, (depth ${N}): down ${n + 1} calls deep, streams`, b, levelInput(16, n, 0), want); levelRuns += 2; }
  // la -> lb -> lc -> copyn: four calls active
  run(`levels, (depth ${N}): four levels`, b, levelInput(0, 16, 0), N >= 4 ? 0 : 32);
  // an index out of range inside a deep call, and a call too many: whichever comes first
  run(`levels, (depth ${N}): swap`, b, levelInput(2, 17, 2), N >= 4 ? 4 : 32);
  levelRuns += 2;
}

// ---- 4. one instance, run after run -------------------------------------------------------------
let sequences = 0;
{
  const b = build("kinds, one instance", kinds);
  if (b) {
    const pair = [W.instantiate(b.js), W.instantiate(b.flat)];
    const x = new WebAssembly.Instance(new WebAssembly.Module(b.wasm)).exports;
    check(Object.keys(x).sort().join() === "fuel,halt,inputLength,memory,run", `kinds: exports ${Object.keys(x).sort().join()}`);
    // writes stay in the arenas; a halted run leaves what it wrote; the input's bound follows each run
    const steps = [[6, 0, 2, 18], [6, 0, 3, 18], [6, 1, 8, 18], [7, 0, 4, 18], [7, 0, 5, 18], [7, 1, 12, 18], [3, 1, 15, 18], [0, 2, 15, 18], [4, 2, 32, 18], [1, 3, 32, 18], [4, 2, 33, 18], [1, 3, 30, 18],
      [0, 0, 17, 18], [0, 0, 18, 18], [0, 0, 18, 19], [0, 0, 63, 64], [0, 0, 63, 40], [1, 0, 11, 19], [1, 0, 12, 19], [2, 0, 15, 19], [2, 0, 16, 19], [5, 0, 60, 18], [5, 0, 61, 18], [2, 1, 60, 18], [6, 1, 9, 18], [6, 1, 8, 18]];
    for (const [op, w, index, length] of steps) {
      const bytes = Buffer.concat([Buffer.from([op, w]), u64(index), u64(0x0102030405060708n * BigInt(index + 1)), Buffer.alloc(46, 0x3c)]).subarray(0, length);
      const r = run(`kinds, one instance: op ${op}, region ${w}, index ${index}, ${length} bytes`, b, bytes, undefined, pair);
      // the compiler's own module, run by hand
      new Uint8Array(x.memory.buffer).set(bytes, 0);
      x.inputLength.value = BigInt(length); x.fuel.value = b.js.fuel; x.halt.value = 0;
      let halt = 0, out = "";
      try { const n = Number(x.run()); out = Buffer.from(new Uint8Array(x.memory.buffer).slice(b.js.outputBase, b.js.outputBase + n)).toString("hex"); } catch { halt = x.halt.value || -1; }
      check(halt === r.halt && (halt !== 0 || out === Buffer.from(r.output).toString("hex")), `kinds, the compiler's module by hand: op ${op}, index ${index}: halt ${halt}, the runner's ${r.halt}`);
      sequences++;
    }
  }
}

// ---- 5. source maps ------------------------------------------------------------------------------
let maps = 0;
if (!pinMode) for (const [name, text] of [["kinds", kinds], ["levels", levels("(depth 9)")]]) {
  const statements = (text.match(/\((assign|put|putword|put32|if|while|for|require|return|host) /g) || []).length, functions = (text.match(/\(fn /g) || []).length;
  for (const target of ["wasm", "linux", "win64"]) {
    const a = await mapOf(text, target, "node", ROOT);
    if (!check(a.refused === undefined, `map ${name} ${target}: refused`)) continue;
    maps++;
    check(a.entries.length === statements + functions, `map ${name} ${target}: ${a.entries.length} entries for ${functions} functions and ${statements} statements`);
    const wrong = faults(text, a.entries, a.output.length);
    check(wrong.length === 0, `map ${name} ${target}: ${wrong[0]}`);
    if (target === "win64") {
      const exe = await mapOf(text, "win64", path.resolve(EXE), ROOT);
      check(JSON.stringify(exe.entries) === JSON.stringify(a.entries), `map ${name}: the map from the compiler program differs from the in-Node compiler's`);
    }
  }
}

// ---- 6. refusals -------------------------------------------------------------------------------
// H(functions, the body of main, header forms)
const H = (fns, body = "(return (u64 0))", extra = "") => head("t", 1000, 16, 16) + ` (arena ba 8 (bytes))
 (arena ra 4 (record (x u64) (k u8)))
 (arena rk 4 (record (k u8) (x u64)))
 (arena one 4 (record (byte u8)))
 (data da (hex 0001020304050607))
${extra}${fns} (fn main (params) (locals (r u64) (ba2 u64)) (returns u64)
  (block ${body})))
`;
const F = (params, body, locals = "") => ` (fn f (params ${params}) (locals ${locals}) (returns u64)\n  (block ${body}))\n`;
const RD = F("(p (bytes read))", "(return (cast u64 (get p byte (u64 0))))"), WR = F("(p (bytes))", "(put p byte (u64 0) (u8 1)) (return (u64 0))");
const RX = F("(t (record (x u64) (k u8)))", "(return (get t x (u64 0)))");
const G = ` (fn g (params (v u64)) (locals) (returns u64)\n  (block (return v)))\n`;
const refused = [
  // what cannot be written is never written through a parameter
  ["put through (bytes read)", H(F("(p (bytes read))", "(put p byte (u64 0) (u8 1)) (return (u64 0))"), "(assign r (call f ba)) (return r)"), 15],
  ["putword through (bytes read)", H(F("(p (bytes read))", "(putword p byte (u64 0) (u64 1)) (return (u64 0))"), "(assign r (call f ba)) (return r)"), 15],
  ["put32 through (bytes read)", H(F("(p (bytes read))", "(put32 p byte (u64 0) (u32 1)) (return (u64 0))"), "(assign r (call f ba)) (return r)"), 15],
  ["a (bytes read) parameter passed on as (bytes)", H(WR + ` (fn h (params (q (bytes read))) (locals) (returns u64)\n  (block (return (call f q))))\n`), 15],
  ["the input passed as (bytes)", H(WR, "(assign r (call f input)) (return r)"), 15],
  ["a data form passed as (bytes)", H(WR, "(assign r (call f da)) (return r)"), 15],
  // shapes
  ["a record arena passed as (bytes read)", H(RD, "(assign r (call f ra)) (return r)"), 15],
  ["a record arena of one u8 field named byte passed as (bytes)", H(WR, "(assign r (call f one)) (return r)"), 15],
  ["a byte arena passed as a record", H(RX, "(assign r (call f ba)) (return r)"), 15],
  ["the output passed as a record", H(RX, "(assign r (call f output)) (return r)"), 15],
  ["a data form passed as a record", H(RX, "(assign r (call f da)) (return r)"), 15],
  ["fields in another order", H(RX, "(assign r (call f rk)) (return r)"), 15],
  ["a field of another name", H(F("(t (record (x u64) (j u8)))", "(return (get t x (u64 0)))"), "(assign r (call f ra)) (return r)"), 15],
  ["a field of another type", H(F("(t (record (x u64) (k u32)))", "(return (get t x (u64 0)))"), "(assign r (call f ra)) (return r)"), 15],
  ["a field too few", H(F("(t (record (x u64)))", "(return (get t x (u64 0)))"), "(assign r (call f ra)) (return r)"), 15],
  ["a field too many", H(F("(t (record (x u64) (k u8) (z u64)))", "(return (get t x (u64 0)))"), "(assign r (call f ra)) (return r)"), 15],
  ["a record parameter of another shape passed on", H(RX + ` (fn h (params (q (record (k u8) (x u64)))) (locals) (returns u64)\n  (block (return (call f q))))\n`), 15],
  ["a byte parameter passed on as a record", H(RX + ` (fn h (params (q (bytes))) (locals) (returns u64)\n  (block (return (call f q))))\n`), 15],
  ["a record parameter passed on as (bytes read)", H(RD + ` (fn h (params (q (record (x u64) (k u8)))) (locals) (returns u64)\n  (block (return (call f q))))\n`), 15],
  // the argument
  ["an unknown region as the argument", H(RD, "(assign r (call f nowhere)) (return r)"), 14],
  ["a value as the argument", H(RD, "(assign r (call f (u64 1))) (return r)"), 15],
  ["a local of the caller, no region of that name", H(RD, "(assign r (call f ba2)) (return r)"), 14],
  ["an argument too few", H(RD, "(assign r (call f)) (return r)"), 16],
  ["an argument too many", H(RD, "(assign r (call f ba ba)) (return r)"), 16],
  ["a region's name where a value is expected", H(G, "(assign r (call g ba)) (return r)"), 14],
  // a region parameter is not a value
  ["assigned to a local", H(F("(p (bytes))", "(assign v p) (return v)", "(v u64)"), "(assign r (call f ba)) (return r)"), 15],
  ["returned", H(F("(p (bytes))", "(return p)"), "(assign r (call f ba)) (return r)"), 15],
  ["compared", H(F("(p (bytes)) (q (bytes))", "(if (eq p q) (block) (block)) (return (u64 0))"), "(assign r (call f ba ba)) (return r)"), 15],
  ["computed with", H(F("(p (bytes))", "(return (add p (u64 1)))"), "(assign r (call f ba)) (return r)"), 15],
  ["cast", H(F("(p (bytes))", "(return (cast u64 p))"), "(assign r (call f ba)) (return r)"), 15],
  ["passed where a value is expected", H(G + F("(p (bytes))", "(return (call g p))"), "(assign r (call f ba)) (return r)"), 15],
  ["as an index", H(F("(p (bytes))", "(return (cast u64 (get p byte p)))"), "(assign r (call f ba)) (return r)"), 15],
  ["as the value of a put", H(F("(p (bytes))", "(put p byte (u64 0) p) (return (u64 0))"), "(assign r (call f ba)) (return r)"), 15],
  ["assigned a value", H(F("(p (bytes))", "(assign p (u64 1)) (return (u64 0))"), "(assign r (call f ba)) (return r)"), 15],
  ["assigned another region parameter", H(F("(p (bytes)) (q (bytes))", "(assign p q) (return (u64 0))"), "(assign r (call f ba ba)) (return r)"), 15],
  ["as the variable of a for", H(F("(p (bytes))", "(for 4 p (u64 0) (u64 2) (block)) (return (u64 0))"), "(assign r (call f ba)) (return r)"), 15],
  ["as a require condition", H(F("(p (bytes))", "(require p) (return (u64 0))"), "(assign r (call f ba)) (return r)"), 15],
  // len and cap
  ["(len P)", H(F("(p (bytes read))", "(return (len p))"), "(assign r (call f input)) (return r)"), 15],
  ["(len P) of a (bytes) parameter", H(F("(p (bytes))", "(return (len p))"), "(assign r (call f ba)) (return r)"), 15],
  ["(cap P) of a (bytes read) parameter", H(F("(p (bytes read))", "(return (cap p))"), "(assign r (call f ba)) (return r)"), 15],
  // fields and types, decided at compile time
  ["a field the record shape has not", H(F("(t (record (x u64) (k u8)))", "(return (get t y (u64 0)))"), "(assign r (call f ra)) (return r)"), 14],
  ["a field of a byte parameter that is not byte", H(F("(p (bytes read))", "(return (get p x (u64 0)))"), "(assign r (call f ba)) (return r)"), 14],
  ["byte of a record parameter", H(F("(t (record (x u64) (k u8)))", "(return (cast u64 (get t byte (u64 0))))"), "(assign r (call f ra)) (return r)"), 14],
  ["getword on a field that is not u8", H(F("(t (record (x u64) (k u8)))", "(return (getword t x (u64 0)))"), "(assign r (call f ra)) (return r)"), 15],
  ["putword on a field that is not u8", H(F("(t (record (x u64) (k u8)))", "(putword t x (u64 0) (u64 1)) (return (u64 0))"), "(assign r (call f ra)) (return r)"), 15],
  ["a put of the wrong type", H(F("(t (record (x u64) (k u8)))", "(put t k (u64 0) (u64 1)) (return (u64 0))"), "(assign r (call f ra)) (return r)"), 15],
  ["a get used at the wrong type", H(F("(t (record (x u64) (k u8)))", "(return (get t k (u64 0)))"), "(assign r (call f ra)) (return r)"), 15],
  ["an index that is not u64", H(F("(p (bytes read))", "(return (cast u64 (get p byte (u32 0))))"), "(assign r (call f ba)) (return r)"), 15],
  ["a putword value that is not u64", H(F("(p (bytes))", "(putword p byte (u64 0) (u32 1)) (return (u64 0))"), "(assign r (call f ba)) (return r)"), 15],
  // the shape's own form
  ["(bytes write)", H(F("(p (bytes write))", "(return (u64 0))")), 16],
  ["(bytes read read)", H(F("(p (bytes read read))", "(return (u64 0))")), 16],
  ["(record) without a field", H(F("(p (record))", "(return (u64 0))")), 16],
  ["an unknown shape word", H(F("(p (words))", "(return (u64 0))")), 16],
  ["an empty shape", H(F("(p ())", "(return (u64 0))")), 16],
  ["a nested shape", H(F("(p ((bytes)))", "(return (u64 0))")), 16],
  ["a field without a type", H(F("(p (record (x)))", "(return (u64 0))")), 16],
  // the third part of a field is the count of an array field (tests/r009_records.mjs): a word there is a bad number
  ["a field with two types", H(F("(p (record (x u64 u64)))", "(return (u64 0))")), 17],
  ["a field of four parts", H(F("(p (record (x u64 2 2)))", "(return (u64 0))")), 16],
  ["a field that is a word", H(F("(p (record x))", "(return (u64 0))")), 16],
  ["a field of an unknown type", H(F("(p (record (x u9)))", "(return (u64 0))")), 15],
  ["a field whose type is a shape", H(F("(p (record (x (bytes))))", "(return (u64 0))")), 15],
  ["two fields of one name", H(F("(p (record (x u64) (x u8)))", "(return (u64 0))")), 19],
  ["a field with a reserved name", H(F("(p (record (for u64)))", "(return (u64 0))")), 13],
  ["a shape with a third part", H(F("(p (bytes) u64)", "(return (u64 0))")), 16],
  // where a shape may not stand
  ["a shape as a local's type", H(F("", "(return (u64 0))", "(p (bytes))")), 15],
  ["a shape as the return type", H(` (fn f (params) (locals) (returns (bytes))\n  (block (return (u64 0))))\n`), 15],
  ["the entry with a region parameter", head("t", 1000, 16, 16) + ` (fn main (params (p (bytes read))) (locals) (returns u64)\n  (block (return (u64 0)))))\n`, 21],
  ["a region parameter named input", H(F("(input (bytes read))", "(return (u64 0))")), 13],
  ["two parameters of one name", H(F("(p (bytes)) (p u64)", "(return (u64 0))")), 19],
  ["a local with a region parameter's name", H(F("(p (bytes))", "(return (u64 0))", "(p u64)")), 19],
  ["thirteen parameters, regions among them", H(F(Array.from({length: 13}, (_, k) => k % 2 ? `(v${k} u64)` : `(p${k} (bytes read))`).join(" "), "(return (u64 0))")), 18],
  // the word params is reserved: no name reaches a parameter's second word
  ["params as a destination", H(F("(p (bytes))", "(assign params (u64 1)) (return (u64 0))"), "(assign r (call f ba)) (return r)"), 15],
  ["params as a region", H(F("(p (bytes))", "(return (cast u64 (get params byte (u64 0))))"), "(assign r (call f ba)) (return r)"), 14],
  // platform bindings take no region parameter
  ["a region parameter as a host argument", head("t", 1000, 16, 16).replace("bounded_stream", "platform") + ` (arena ba 8 (bytes))\n (bind tell (class sink) (params (v u64)))\n` +
    F("(p (bytes))", "(host tell p) (return (u64 0))") + ` (fn main (params) (locals (r u64)) (returns u64)\n  (block (assign r (call f ba)) (return r))))\n`, 15],
  ["a region parameter's name in a bind", head("t", 1000, 16, 16).replace("bounded_stream", "platform") + ` (arena ba 8 (bytes))\n (bind tell (class sink) (params (v u64)) (reads p))\n` +
    F("(p (bytes))", "(host tell (u64 1)) (return (u64 0))") + ` (fn main (params) (locals (r u64)) (returns u64)\n  (block (assign r (call f ba)) (return r))))\n`, 14],
];
const PLAIN_ACCEPTS = new Set(["a get used at the wrong type", "a shape as the return type"]);
if (!pinMode) for (const [name, text, category] of refused) {
  let js = "accepted";
  try { W.compile(text); } catch { js = "refused"; }
  let plain = "accepted";
  try { PLAIN.compile(text); } catch { plain = "refused"; }
  const w = compiler("(target wasm)\n" + text), n = compiler(text);
  check(js === "refused" && w.status !== 0 && n.status !== 0 && (w.status & 255) === (n.status & 255) && w.stdout.length === 0 && n.stdout.length === 0,
        `refusal, ${name}: JavaScript target ${js}, (target wasm) exit ${w.status & 255}, native exit ${n.status & 255}`);
  check((n.status & 255) === category, `refusal, ${name}: category ${n.status & 255}, expected ${category}`);
  // what the plain target must refuse too: all that is about a region parameter's meaning (it does not check a return's type)
  if ((category === 15 || category === 14) && !PLAIN_ACCEPTS.has(name)) check(plain === "refused", `refusal, ${name}: the plain JavaScript target ${plain}`);
}
// accepted: twelve region parameters; a value of the caller named like a region does not hide it
// as an argument; a region parameter hides a region of its name; names shared across namespaces
const accepted = [
  ["a local named like the region passed", H(RD, "(assign ba2 (u64 3)) (assign r (call f ba)) (return r)").replaceAll("ba2", "ba")],
  ["a parameter named like another region", H(F("(ra (bytes read)) (da (bytes))", "(put da byte (u64 1) (get ra byte (u64 2))) (return (cast u64 (get da byte (u64 1))))"), "(assign r (call f da ba)) (putword output byte (u64 0) r) (return (u64 8))")],
  ["a parameter, a function and a field of one name", H(` (fn x (params (x (record (x u64) (k u8))) (k u64)) (locals) (returns u64)\n  (block (put x x k k) (return (get x x k))))\n`, "(assign r (call x ra (u64 3))) (putword output byte (u64 0) r) (return (u64 8))")],
  ["(cap P) in a loop limit's place of use", H(F("(p (bytes)) (t (record (x u64) (k u8)))", "(for 64 i (u64 0) (cap p) (block (put p byte i (cast u8 (add i (cap t)))))) (return (getword p byte (u64 0)))", "(i u64)"), "(assign r (call f ba ra)) (putword output byte (u64 0) r) (return (u64 8))")],
  ["a define that reads a data form, used beside a parameter", H(F("(p (bytes read))", "(return (add first (cast u64 (get p byte (u64 1)))))"), "(assign r (call f da)) (putword output byte (u64 0) r) (return (u64 8))", " (define first (cast u64 (get da byte (u64 7))))\n")],
  // the expression of a define names the module's regions wherever it is used: a parameter of the using function does not hide them there
  ["defines that read a data form, used where a parameter has its name", H(F("(da (bytes))", "(put da byte (u64 7) (u8 99)) (putword da byte (u64 0) (u64 0)) (return (add (mul first (u64 1000)) (add (mul word (u64 7)) (add (mul n (u64 100000)) (cast u64 (get da byte (u64 7)))))))"),
    "(assign r (call f ba)) (putword output byte (u64 0) r) (assign r (call f output)) (putword output byte (u64 8) r) (return (u64 16))", " (define first (cast u64 (get da byte (u64 7))))\n (define word (getword da byte (u64 0)))\n (define n (len da))\n")],
];
for (const [name, text] of accepted) {
  const b = build("accepted, " + name, text);
  if (b) run("accepted, " + name, b, Buffer.alloc(0), 0);
}
// which halt comes first, as by name: the index is checked before the value is evaluated, and an
// index or a value that halts does so before the access
const Z = "(udiv (u64 1) (u64 0))";
const ordered = [
  ["put: an index out of range before a value that divides by zero", F("(p (bytes))", `(put p byte (u64 8) (cast u8 ${Z})) (return (u64 0))`), "ba", 4],
  ["put: a value that divides by zero, the index in range", F("(p (bytes))", `(put p byte (u64 7) (cast u8 ${Z})) (return (u64 0))`), "ba", 6],
  ["put: an index that divides by zero", F("(p (bytes))", `(put p byte ${Z} (u8 1)) (return (u64 0))`), "ba", 6],
  ["putword: an index out of range before the value", F("(p (bytes))", `(putword p byte (u64 1) ${Z}) (return (u64 0))`), "ba", 4],
  ["putword: the value, the index in range", F("(p (bytes))", `(putword p byte (u64 0) ${Z}) (return (u64 0))`), "ba", 6],
  ["put32: an index out of range before the value", F("(p (bytes))", `(put32 p byte (u64 5) (cast u32 ${Z})) (return (u64 0))`), "ba", 4],
  ["a record put: an index out of range before the value", F("(t (record (x u64) (k u8)))", `(put t x (u64 4) ${Z}) (return (u64 0))`), "ra", 4],
  ["a record put: the value, the index in range", F("(t (record (x u64) (k u8)))", `(put t x (u64 3) ${Z}) (return (u64 0))`), "ra", 6],
  ["get: an index that overflows", F("(p (bytes read))", "(return (cast u64 (get p byte (cadd (u64 18446744073709551615) (u64 1)))))"), "da", 5],
  ["get: nothing given, the input read at 0", F("(p (bytes read))", "(return (cast u64 (get p byte (u64 0))))"), "input", 4],
];
for (const [name, fn, region, want] of ordered) {
  const b = build("order, " + name, H(fn, `(assign r (call f ${region})) (return r)`));
  if (b) run("order, " + name, b, Buffer.alloc(0), want);
}

// ---- 7. programs at random ---------------------------------------------------------------------
let seed = 20261225;
const rnd = n => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return Math.floor(seed / 65536) % n; };
const pick = list => list[rnd(list.length)];
const S1 = "(record (x u64) (k u8))", S2 = "(record (k u8) (f f64) (s i32))";
function randomProgram(id) {
  const regions = [{name: "input", kind: "in"}, {name: "output", kind: "bytes"}];
  const forms = [];
  for (let k = 0; k < 3; k++) { regions.push({name: "b" + k, kind: "bytes"}); forms.push(` (arena b${k} ${14 + rnd(20)} (bytes))`); }
  for (let k = 0; k < 2; k++) { regions.push({name: "p" + k, kind: "s1"}); forms.push(` (arena p${k} ${13 + rnd(12)} ${S1})`); }
  for (let k = 0; k < 2; k++) { regions.push({name: "q" + k, kind: "s2"}); forms.push(` (arena q${k} ${13 + rnd(12)} ${S2})`); }
  for (let k = 0; k < 2; k++) { regions.push({name: "d" + k, kind: "data"}); forms.push(` (data d${k} (hex ${Array.from({length: 14 + rnd(12)}, () => (16 + rnd(200)).toString(16)).join("")}))`); }
  const SHAPE = {read: "(bytes read)", bytes: "(bytes)", s1: S1, s2: S2};
  // which regions, or parameters of the caller, fit a parameter of a shape
  const fits = (want, have) => want === "read" ? ["in", "bytes", "data", "read"].includes(have) : want === have;
  const count = 3 + rnd(4);
  const fns = Array.from({length: count}, (_, k) => ({name: "f" + k, params: Array.from({length: rnd(4)}, (_, j) => ({name: "g" + j, kind: pick(["read", "bytes", "s1", "s2", "read", "bytes"])}))}));
  const text = [];
  fns.forEach((fn, at) => {
    const values = ["v0", "v1", "t"];
    const depth = {n: 0};
    const expr = level => {
      const readable = fn.params.filter(p => p.kind === "read" || p.kind === "bytes"), s1 = fn.params.filter(p => p.kind === "s1"), s2 = fn.params.filter(p => p.kind === "s2");
      const writable = fn.params.filter(p => p.kind !== "read");
      const choice = rnd(level > 2 ? 3 : 12);
      if (choice === 0) return pick(values);
      if (choice === 1) return `(u64 ${rnd(40)})`;
      if (choice === 2) return `(add ${pick(values)} (u64 ${rnd(9)}))`;
      if (choice === 3 && readable.length) return `(cast u64 (get ${pick(readable).name} byte ${index(level + 1)}))`;
      if (choice === 4 && readable.length) return `(getword ${pick(readable).name} byte ${index(level + 1)})`;
      if (choice === 5 && readable.length) return `(cast u64 (get32 ${pick(readable).name} byte ${index(level + 1)}))`;
      if (choice === 6 && s1.length) return pick([`(get ${pick(s1).name} x ${index(level + 1)})`, `(cast u64 (get ${pick(s1).name} k ${index(level + 1)}))`, `(getword ${pick(s1).name} k ${index(level + 1)})`]);
      if (choice === 7 && s2.length) return pick([`(cast u64 (get ${pick(s2).name} f ${index(level + 1)}))`, `(cast u64 (get ${pick(s2).name} s ${index(level + 1)}))`, `(cast u64 (get32 ${pick(s2).name} k ${index(level + 1)}))`]);
      if (choice === 8 && writable.length) return `(cap ${pick(writable).name})`;
      if (choice === 9 && at + 1 < fns.length && depth.n < 3) { depth.n++; return call(fns[at + 1 + rnd(fns.length - at - 1)], fn.params, level + 1); }
      if (choice === 10) return `(mul ${expr(level + 1)} (u64 ${1 + rnd(5)}))`;
      return `(add ${expr(level + 1)} ${expr(level + 1)})`;
    };
    const index = level => { const c = rnd(12); return c < 5 ? `(u64 ${rnd(c === 0 ? 30 : 6)})` : c === 5 ? pick(values) : c === 6 ? expr(level + 1) : `(urem ${expr(level + 1)} (u64 ${1 + rnd(c === 7 ? 30 : 6)}))`; };
    // a call of fn `to` from a function whose region parameters are `own` (none in main)
    const call = (to, own, level) => {
      const args = to.params.map(p => { const from = [...own.filter(o => fits(p.kind, o.kind)), ...regions.filter(r => fits(p.kind, r.kind))]; return pick(from).name; });
      return `(call ${to.name} ${[...args, expr(level + 1), expr(level + 1)].join(" ")})`;
    };
    const statement = () => {
      const bytes = fn.params.filter(p => p.kind === "bytes"), s1 = fn.params.filter(p => p.kind === "s1"), s2 = fn.params.filter(p => p.kind === "s2");
      const c = rnd(9);
      if (c === 0 && bytes.length) return `(put ${pick(bytes).name} byte ${index(0)} (cast u8 ${expr(0)}))`;
      if (c === 1 && bytes.length) return `(putword ${pick(bytes).name} byte ${index(0)} ${expr(0)})`;
      if (c === 2 && bytes.length) return `(put32 ${pick(bytes).name} byte ${index(0)} (cast u32 ${expr(0)}))`;
      if (c === 3 && s1.length) return pick([`(put ${pick(s1).name} x ${index(0)} ${expr(0)})`, `(put ${pick(s1).name} k ${index(0)} (cast u8 ${expr(0)}))`, `(putword ${pick(s1).name} k ${index(0)} ${expr(0)})`, `(put32 ${pick(s1).name} k ${index(0)} (cast u32 ${expr(0)}))`]);
      if (c === 4 && s2.length) return pick([`(put ${pick(s2).name} f ${index(0)} (utof ${expr(0)}))`, `(put ${pick(s2).name} s ${index(0)} (cast i32 ${expr(0)}))`, `(put ${pick(s2).name} k ${index(0)} (cast u8 ${expr(0)}))`]);
      if (c === 5) return `(if (lt ${expr(1)} ${expr(1)}) (block (assign t (add t ${expr(1)}))) (block (assign v1 ${expr(1)})))`;
      if (c === 6) return `(for 6 i (u64 0) (u64 ${1 + rnd(4)}) (block (assign t (add t ${expr(1)}))))`;
      return `(assign t (add t ${expr(0)}))`;
    };
    // a function may call itself with its region parameters passed on, where the shapes allow
    const again = at % 2 === 0 ? `   (if (lt (u64 0) v0) (block (assign t (add t (call ${fn.name} ${[...fn.params.map(p => pick(fn.params.filter(o => fits(p.kind, o.kind))).name), "(sub v0 (u64 1))", "t"].join(" ")})))) (block))\n` : "";
    const body = Array.from({length: 2 + rnd(4)}, () => "   " + statement()).join("\n");
    text.push(` (fn ${fn.name} (params ${[...fn.params.map(p => `(${p.name} ${SHAPE[p.kind]})`), "(v0 u64)", "(v1 u64)"].join(" ")}) (locals (t u64) (i u64)) (returns u64)\n  (block\n${again}${body}\n   (return (add t v1))))`);
  });
  const calls = Array.from({length: 3 + rnd(4)}, () => { const to = pick(fns); const args = to.params.map(p => pick(regions.filter(r => fits(p.kind, r.kind))).name); return `   (assign r (add (mul r (u64 31)) (call ${to.name} ${[...args, `(u64 ${rnd(4)})`, `(cast u64 (get input byte (u64 ${rnd(3)})))`].join(" ")})))`; });
  return head("r" + id, 20000, 24, 32, "\n (depth 60)") + forms.join("\n") + "\n" + text.join("\n") + `\n (fn main (params) (locals (r u64)) (returns u64)\n  (block\n${calls.join("\n")}\n   (putword output byte (u64 0) r)\n   (return (u64 32)))))\n`;
}
let randomPrograms = 0, randomRuns = 0;
const randomHalts = {};
if (!pinMode) for (let id = 0; id < 60; id++) {
  const text = randomProgram(id);
  const b = build("random " + id, text);
  if (!b) { if (bad.length < 3) console.log(text); continue; }
  randomPrograms++;
  for (let k = 0; k < 4; k++) {
    const bytes = Buffer.from(Array.from({length: [3, 14, 20, 24][k]}, () => rnd(256)));
    const r = run(`random ${id}, input ${bytes.toString("hex")}`, b, bytes);
    randomHalts[r.halt] = (randomHalts[r.halt] || 0) + 1;
    randomRuns++;
  }
}

if (pinMode) {
  const file = fileURLToPath(import.meta.url), text = fs.readFileSync(file, "utf8");
  const line = "const PINS = " + JSON.stringify(pins) + ";";
  fs.writeFileSync(file, text.replace(/^const PINS = .*$/m, () => line));
  console.log("PINS written for " + Object.keys(pins).length + " programs from " + path.basename(EXE));
  process.exit(0);
}
for (const line of bad.slice(0, 25)) console.log("FAIL " + line);
console.log((bad.length ? `RESULT FAIL ${bad.length} of ` : "RESULT PASS ") + `${checks} checks: ${built} programs three ways and against their modules of copies, ${boundaryRuns} runs at the bounds of 9 regions and the input, ` +
  `${levelRuns} runs through levels, recursion and (depth N), ${sequences} runs on kept instances, ${maps} maps, ${refused.length} refusals, ${ordered.length} orders of halts, ${randomPrograms} random programs in ${randomRuns} runs (by halt: ${JSON.stringify(randomHalts)}), ` +
  `runs: ${tally.results} results, halts ${JSON.stringify(tally.halts)}`);
process.exit(bad.length ? 1 : 0);
