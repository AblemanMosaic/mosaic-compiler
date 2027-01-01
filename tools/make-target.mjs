// Join a backend with the base compiler: makeTarget("armv7") and the like, called by
// tools/make-armv7.mjs, make-riscv32.mjs, make-xtensa.mjs, make-esp32.mjs and make-arm64.mjs, writes source/TARGET-growable-compiler-v1.hlir.
//
// The base is source/growable-compiler-v1.hlir (the Linux x86-64 compiler). source/TARGET-backend.hlir
// names the functions that write machine code and gives their versions for the target; everything else
// (the reader, the type rules, the refusals, the WebAssembly target) is the base source unchanged.
// --check only compares the file on disk with what would be written.
//
// Sections of the backend file (see its header): ";;; arena", ";;; add", ";;; replace NAME",
// ";;; patch NAME" with ";;; old" / ";;; new" / ";;; end". A patch matches whole lines, ignoring
// indentation, and must match exactly once inside the named function.
// Shorthand in the backend file: #N -> (u64 N); $HEX -> (u64 that number); [f a b] -> (assign discard (call f a b)).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// makeTarget("esp32", ["xtensa"]) puts esp32-backend.hlir on top of xtensa-backend.hlir: a later
// backend may replace a function that an earlier one replaced or added.
export function makeTarget(name, under = []) {
const TOOL = name.startsWith("arm64") ? "make-arm64" : "make-" + name;
const BASE = "source/growable-compiler-v1.hlir", BACKS = [...under, name].map(t => "source/" + t + "-backend.hlir"), OUT = "source/" + name + "-growable-compiler-v1.hlir";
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
const note = "; GENERATED by tools/" + TOOL + ".mjs from " + BASE + " and " + BACKS.join(" and ") + ". Do not edit.";
const out = [header[0], note, ...header.slice(1), ...arenas,
  ...fns.slice(0, main).flatMap(f => f.text), ...added.flatMap(f => f.text), ...fns.slice(main).flatMap(f => f.text)].join("\n");
if (/[^\x09\x0a\x20-\x7e]/.test(out)) fail("non-ASCII in the output");
const file = path.join(root, OUT);
if (process.argv.includes("--check")) {
  const have = fs.existsSync(file) ? fs.readFileSync(file, "latin1") : "";
  if (have !== out) fail(OUT + " is not what the sources give; run node tools/" + TOOL + ".mjs");
  console.log(OUT + ": up to date");
} else {
  fs.writeFileSync(file, out, "latin1");
  console.log(OUT + ": " + out.length + " bytes, " + out.split("\n").length + " lines");
}
}
