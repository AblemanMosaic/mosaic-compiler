// Join a backend with the base compiler: makeTarget("armv7") and the like, called by
// tools/make-armv7.mjs, make-riscv32.mjs, make-riscv64.mjs, make-xtensa.mjs, make-esp32.mjs,
// make-pico2.mjs and make-arm64.mjs, writes source/TARGET-growable-compiler-v1.hlir.
//
// The base is source/growable-compiler-v1.hlir (the Linux x86-64 compiler). source/TARGET-backend.hlir
// names the functions that write machine code and gives their versions for the target; everything else
// (the reader, the type rules, the refusals, the WebAssembly target) is the base source unchanged.
// --check only compares the file on disk with what would be written.
//
// Sections of the backend file (see its header): ";;; arena", ";;; add", ";;; replace NAME",
// ";;; patch NAME" with ";;; old" / ";;; new" / ";;; end". A patch matches whole lines, ignoring
// indentation, and must match exactly once inside the named function.
// makeTarget(NAME, ["softfloat"]) puts source/f64-library.hlir into the compiler (library() below).
// Shorthand in the backend file: #N -> (u64 N); $HEX -> (u64 that number); [f a b] -> (assign discard (call f a b)).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// source/f64-library.hlir as two functions of the compiler: sf_text stores its text, packed eight bytes
// to a word, and sf_index gives the place of the function of each operation (see that file) in it.
// Comments, the defines (written out) and everything from f64op on stay out; names become short.
function library() {
  const text = fs.readFileSync(path.join(root, "source/f64-library.hlir"), "latin1").replace(/;[^\n]*/g, " ");
  const defines = new Map([...text.matchAll(/\(define ([a-z_0-9]+) (\(u64 \d+\))\)/g)].map(m => [m[1], m[2]]));
  const functions = text.slice(text.indexOf("(fn "), text.indexOf("(fn f64op ")), names = [...functions.matchAll(/\(fn ([a-z_0-9]+) /g)].map(m => m[1]);
  const short = functions.replace(/\((fn|call) ([a-z_0-9]+)/g, (_, w, n) => `(${w} f${names.indexOf(n)}`)
    .replace(/(?<=[ (])[a-z_0-9]+(?=[ )])/g, w => defines.get(w) ?? w).replace(/\s+/g, " ").replace(/ ?([()]) ?/g, "$1");
  [...functions.matchAll(/\(fn ([a-z_0-9]+) |\(call ([a-z_0-9]+)/g)].reduce((seen, m) => {
    if (m[1]) return seen.add(m[1]);
    if (!seen.has(m[2])) throw new Error("f64-library.hlir: " + m[2] + " is called before its definition");
    return seen;
  }, new Set());
  const operations = ["f64add", "f64sub", "f64mul", "f64div", "f64fma", "f64sqrt", "f64round", "f64round", "f64round", "f64round", "", "",
    "from_signed", "from_unsigned", "trig", "trig", "to_integer", "f64eq", "f64lt"];
  if (operations.some(n => n && !names.includes(n))) throw new Error("f64-library.hlir: an operation is missing");
  const bytes = Buffer.concat([Buffer.from(short, "latin1"), Buffer.alloc(63)]), out = [" (fn sf_text (params ) (locals (discard u64)) (returns u64)", "  (block"];
  out.push("  (put sfa size #0 #" + short.length + ")");
  for (let i = 0; i < short.length; i += 64) out.push("  [sf_put " + [0, 1, 2, 3, 4, 5, 6, 7].map(k => "#" + bytes.readBigUInt64LE(i + 8 * k)).join(" ") + "]");
  out.push("  (return #0)))", " (fn sf_index (params (op u64)) (locals ) (returns u64)", "  (block");
  operations.forEach((n, k) => { if (n) out.push(`  (if (eq op #${k}) (block (return #${names.indexOf(n)})) (block))`); });
  return [...out, "  (require false)", "  (return #0)))"];
}
// makeTarget("esp32", ["xtensa"]) puts esp32-backend.hlir on top of xtensa-backend.hlir: a later
// backend may replace a function that an earlier one replaced or added.
export function makeTarget(name, under = [], OUT = "source/" + name + "-growable-compiler-v1.hlir") {
const TOOL = name.startsWith("arm64") ? "make-arm64" : "make-" + name;
const BASE = "source/growable-compiler-v1.hlir", BACKS = [...under, name].map(t => "source/" + t + "-backend.hlir");
const fail = m => { console.error(TOOL + ": " + m); process.exit(1); };
const base = fs.readFileSync(path.join(root, BASE), "latin1").replace(/\r\n/g, "\n");

const expand = text => text.split("\n").map(line => {
  const c = line.indexOf(";");
  const code = c < 0 ? line : line.slice(0, c), rest = c < 0 ? "" : line.slice(c);
  return code.replace(/\$([0-9A-Fa-f]+)\b/g, (_, h) => "(u64 " + BigInt("0x" + h) + ")")
    .replace(/#(\d+)\b/g, "(u64 $1)").replace(/\[/g, "(assign discard (call ").replace(/\]/g, "))") + rest;
}).join("\n");

// the base: header lines, then functions, each from " (fn NAME" to the next
const lines = base.split("\n");
const starts = [];
lines.forEach((l, i) => { if (/^ \(fn [a-z0-9_]+ /.test(l)) starts.push(i); });
if (!starts.length) fail("no functions in the base");
const header = lines.slice(0, starts[0]);
const fns = starts.map((s, k) => {
  const end = k + 1 < starts.length ? starts[k + 1] : lines.length;
  return { name: /^ \(fn ([a-z0-9_]+) /.exec(lines[s])[1], text: lines.slice(s, end) };
});
const byName = new Map(fns.map(f => [f.name, f]));

// the backend's sections
const sections = [];
for (const [layer, file] of BACKS.entries()) {
let cur = null;
for (const line of fs.readFileSync(path.join(root, file), "latin1").replace(/\r\n/g, "\n").split("\n")) {
  const m = /^;;; (arena|add|replace|patch|old|new|end)\s*([a-z0-9_]*)\s*$/.exec(line);
  if (m) {
    if (m[1] === "old" || m[1] === "new") { if (!cur || cur.kind !== "patch") fail("stray ;;; " + m[1]); cur.part = m[1]; continue; }
    if (m[1] === "end") { cur = null; continue; }
    cur = { layer, kind: m[1], name: m[2], body: [], old: [], neu: [], part: "body" };
    sections.push(cur);
    continue;
  }
  if (!cur) continue;                       // the file's header comment
  (cur.part === "old" ? cur.old : cur.part === "new" ? cur.neu : cur.body).push(line);
}
}
if (under.includes("softfloat")) sections.push({ layer: 0, kind: "add", name: "", body: library(), old: [], neu: [], part: "body" });
// a later layer's patch replaces an earlier one of the same lines
const same = (a, b) => { const x = a.map(l => l.trim()).filter(Boolean), y = b.map(l => l.trim()).filter(Boolean); return x.length && y.some((_, i) => x.every((l, j) => y[i + j] === l)); };
for (let i = sections.length - 1; i >= 0; i--) { const s = sections[i];
  if (s.kind === "patch" && sections.some(t => t.kind === "patch" && t.layer > s.layer && t.name === s.name && same(s.old, t.old))) sections.splice(i, 1); }
const trimmed = a => { const b = a.slice(); while (b.length && !b[b.length - 1].trim()) b.pop(); while (b.length && !b[0].trim()) b.shift(); return b; };

const arenas = [], added = [];
const done = new Map();
for (const s of sections) {
  if (s.kind === "arena") arenas.push(...trimmed(s.body).map(expand));
  else if (s.kind === "add") {
    for (const l of trimmed(s.body).map(expand)) {
      const m = /^ \(fn ([a-z0-9_]+) /.exec(l);
      if (m) {
        if (byName.has(m[1])) fail("add: " + m[1] + " exists");
        byName.set(m[1], { name: m[1], text: [] });
        added.push(byName.get(m[1]));
      } else if (!added.length) added.push({ name: "", text: [] });
      added[added.length - 1].text.push(l);
    }
  }
  else if (s.kind === "replace") {
    const f = byName.get(s.name);
    if (!f) fail("replace: no function " + s.name + " in the base");
    if (done.get(s.name) === s.layer) fail("replace: " + s.name + " twice");
    done.set(s.name, s.layer);
    const body = trimmed(s.body).map(expand);
    if (!new RegExp("^ \\(fn " + s.name + " ").test(body[0])) fail("replace " + s.name + ": the section does not start with that function");
    f.text = body;
  } else if (s.kind === "patch") {
    const f = byName.get(s.name);
    if (!f) fail("patch: no function " + s.name + " in the base");
    if (done.get(s.name) === s.layer) fail("patch: " + s.name + " is replaced");
    const old = trimmed(s.old).map(l => l.trim()), neu = trimmed(s.neu).map(expand);
    if (!old.length) fail("patch " + s.name + ": nothing after ;;; old");
    const hits = [];
    for (let i = 0; i + old.length <= f.text.length; i++)
      if (old.every((l, j) => f.text[i + j].trim() === l)) hits.push(i);
    if (hits.length !== 1) fail("patch " + s.name + ": " + hits.length + " matches for: " + old[0]);
    f.text.splice(hits[0], old.length, ...neu);
  }
}
// new functions go before main, which stays last
const main = fns.findIndex(f => f.name === "main");
const note = "; GENERATED by tools/" + TOOL + ".mjs from " + BASE + " and " + BACKS.join(" and ") + (under.includes("softfloat") ? " and source/f64-library.hlir" : "") + ". Do not edit.";
const out = [header[0], note, ...header.slice(1), ...arenas,
  ...fns.slice(0, main).flatMap(f => f.text), ...added.flatMap(f => f.text), ...fns.slice(main).flatMap(f => f.text)].join("\n");
if (/[^\x09\x0a\x20-\x7e]/.test(out)) fail("non-ASCII in the output");
const file = path.resolve(root, OUT);
if (process.argv.includes("--check")) {
  const have = fs.existsSync(file) ? fs.readFileSync(file, "latin1") : "";
  if (have !== out) fail(OUT + " is not what the sources give; run node tools/" + TOOL + ".mjs");
  console.log(OUT + ": up to date");
} else {
  fs.writeFileSync(file, out, "latin1");
  console.log(OUT + ": " + out.length + " bytes, " + out.split("\n").length + " lines");
}
}
