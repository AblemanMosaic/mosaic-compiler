// Rebuild the five Node-free scalar refusal companions from their primary grammars.
// Usage: node tools/make_profile_diagnostic.mjs [--check]
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const check = process.argv.includes("--check");
for (const language of ["C", "Rust", "Go", "Python", "Haskell"]) {
const name = language.toLowerCase();
const frontendPath = language === "Go" ? "native/go_expr_frontend.hlir" :
  `native/${name}_profile_frontend.hlir`;
const input = fs.readFileSync(path.join(root, frontendPath), "ascii");
function tokens(source) {
  const out = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === ";") { while (i < source.length && source[i] !== "\n") i++; continue; }
    if (ch === "(" || ch === ")") { out.push(ch); i++; continue; }
    if (ch === '"') {
      const first = i++;
      while (i < source.length) {
        if (source[i++] === "\\") { i++; continue; }
        if (source[i - 1] === '"') break;
      }
      out.push(source.slice(first, i));
      continue;
    }
    const first = i;
    while (i < source.length && !/[\s();]/.test(source[i])) i++;
    out.push(source.slice(first, i));
  }
  return out;
}
function parse(source) {
  const t = tokens(source);
  let at = 0;
  const read = () => {
    const token = t[at++];
    if (token !== "(") return token;
    const list = [];
    while (t[at] !== ")") {
      if (at >= t.length) throw Error("unclosed form");
      list.push(read());
    }
    at++;
    return list;
  };
  const form = read();
  if (at !== t.length) throw Error("trailing forms");
  return form;
}
const inline = form => Array.isArray(form) ? `(${form.map(inline).join(" ")})` : form;
const pad = depth => " ".repeat(depth);
function render(node, depth = 0) {
  if (!Array.isArray(node)) return node;
  if (node[0] === "module") return `(module ${node[1]}\n` +
    node.slice(2).map(item => `${pad(depth + 1)}${render(item, depth + 1)}`).join("\n") + ")";
  if (node[0] === "fn") return `(fn ${node[1]} ${inline(node[2])} ${inline(node[3])} ${inline(node[4])}\n` +
    `${pad(depth + 1)}${render(node[5], depth + 1)})`;
  if (node[0] === "block") return "(block\n" +
    node.slice(1).map(item => `${pad(depth + 1)}${render(item, depth + 1)}`).join("\n") + ")";
  if (node[0] === "if") return `(if ${inline(node[1])}\n` +
    `${pad(depth + 1)}${render(node[2], depth + 1)}\n` +
    `${pad(depth + 1)}${render(node[3], depth + 1)})`;
  if (node[0] === "while") return `(while ${inline(node[1])} ${inline(node[2])}\n` +
    `${pad(depth + 1)}${render(node[3], depth + 1)})`;
  return inline(node);
}
const form = parse(input);
const functions = form.filter(item => Array.isArray(item) && item[0] === "fn");
const fallible = new Set();
const includes = (node, predicate) => Array.isArray(node) &&
  (predicate(node) || node.some(item => includes(item, predicate)));
for (const fn of functions) if (includes(fn, item => item[0] === "require" && item[2] === "13"))
  fallible.add(fn[1]);
let changed;
do {
  changed = false;
  for (const fn of functions) if (!fallible.has(fn[1]) &&
      includes(fn, item => item[0] === "call" && fallible.has(item[1]))) {
    fallible.add(fn[1]);
    changed = true;
  }
} while (changed);
const u64 = n => ["u64", String(n)];
// Share failure handling to keep guarded recursive frames within the
// strict stack bound at the frontend's declared depth.
const guard = () => ["if", ["call", "has_failed"],
  ["block", ["return", u64(0)]], ["block"]];
const position = {
  // read_name checks the initial letter after scanning the whole identifier.
  take: "at", emit_source: "first", read_name: "first", read_type: "at",
  signature_type: "at", skip_line: "at",
  atom_end: "at", read_atom: "first", condition_end: "at",
  condition_group_middle: "at",
  condition_emit: "first", requirement_end: "at", expression: ["get", "state", "cursor", u64(0)],
  comparison_emit: "at", take_indent: "at", parse_block: ["get", "state", "cursor", u64(0)],
  main: ["get", "state", "cursor", u64(0)],
  emit: ["get", "state", "cursor", u64(0)],
};
function transform(node, fn) {
  if (!Array.isArray(node)) return node;
  if (node[0] === "require" && node[2] === "13") {
    const at = position[fn] || ["get", "state", "cursor", u64(0)];
    return ["if", ["not", transform(node[1], fn)], ["block",
      ["return", ["call", "record_failure", at]]], ["block"]];
  }
  if (node[0] === "block") {
    const rest = node.slice(1).flatMap(item => {
      const transformed = transform(item, fn);
      const evaluated = item[0] === "if" ? item[1] : item[0] === "while" ? item[2] : item;
      const mayFail = includes(evaluated, part => part[0] === "call" && fallible.has(part[1]));
      // A failed nested block returns zero, already refused by the
      // positive-count requirement. Keep its first recorded location.
      const nonempty = fn === "parse_block" && item[0] === "require" &&
        item[1][0] === "lt" && item[1][2]?.[1] === "parse_block";
      return item[0] === "return" || !mayFail || nonempty ?
        [transformed] : [transformed, guard()];
    });
    return ["block", ...rest];
  }
  return node.map(item => transform(item, fn));
}
for (const entry of form) {
  if (Array.isArray(entry) && entry[0] === "arena" && entry[1] === "state") {
    entry[3].push(["bad", "u64"], ["failed", "u64"]);
  }
  if (Array.isArray(entry) && entry[0] === "fn" &&
      entry.some(part => Array.isArray(part) && part[0] === "returns" && part[1] === "u64")) {
    const originalName = entry[1];
    const changed = transform(entry, originalName);
    if (originalName === "main") changed[1] = "parse";
    form[form.indexOf(entry)] = changed;
  }
}
for (const entry of form) {
  if (Array.isArray(entry) && entry[0] === "depth" && language === "Python") entry[1] = "20";
  if (Array.isArray(entry) && entry[0] === "fuel") entry[1] = "5000000";
}
const extra = parse(`(module extras
 (arena digits 20 (record (byte u8)))
 (data prefix (bytes "{\\"schema\\":\\"mosaic.profile-native-diagnostic.v1\\",\\"language\\":\\"${language}\\",\\"code\\":13,\\"line\\":"))
 (data column_key (bytes ",\\"column\\":"))
 (data suffix (bytes ",\\"stage\\":\\"${language}\\"}\\n"))
 (fn has_failed (params) (locals) (returns bool)
  (block (return (eq (get state failed (u64 0)) (u64 1)))))
 (fn record_failure (params (at u64)) (locals) (returns u64)
  (block
   (if (not (call has_failed)) (block
    (put state bad (u64 0) at)
    (put state failed (u64 0) (u64 1))) (block))
   (return (u64 0))))
 (fn part (params (piece (bytes read)) (count u64) (at u64))
  (locals) (returns u64)
  (block (copy output at piece (u64 0) count) (return (add at count))))
 (fn decimal (params (value u64) (at u64))
  (locals (n u64) (i u64) (v u64)) (returns u64)
  (block
   (assign n (u64 0)) (assign v value)
   (while 20 (or (eq n (u64 0)) (lt (u64 0) v)) (block
    (put digits byte n (cast u8 (add (u64 48) (urem v (u64 10)))))
    (assign v (udiv v (u64 10))) (assign n (add n (u64 1)))))
   (assign i n)
   (while 20 (lt (u64 0) i) (block
    (assign i (sub i (u64 1)))
    (put output byte at (get digits byte i))
    (assign at (add at (u64 1)))))
   (return at)))
 (fn diagnostic (params) (locals (i u64) (line u64) (column u64) (at u64))
  (returns u64)
  (block
   (assign line (u64 0)) (assign column (u64 0))
   (if (eq (get state failed (u64 0)) (u64 1)) (block
    ${language === "Python" ? `(assign at (get state bad (u64 0)))
    (while 4096 (andthen (lt at (len input)) (eq (get input byte at) (u8 32)))
     (block (assign at (add at (u64 1)))))
    (put state bad (u64 0) at)` : ""}
    (assign line (u64 1)) (assign column (u64 1)) (assign i (u64 0))
    (while 4096 (and (lt i (get state bad (u64 0))) (lt i (len input))) (block
     (if (eq (get input byte i) (u8 10))
      (block (assign line (add line (u64 1))) (assign column (u64 1)))
      (block (assign column (add column (u64 1)))))
     (assign i (add i (u64 1)))))) (block))
   (assign at (call part prefix (len prefix) (u64 0)))
   (assign at (call decimal line at))
   (assign at (call part column_key (len column_key) at))
   (assign at (call decimal column at))
   (assign at (call part suffix (len suffix) at))
   (return at)))
 (fn main (params) (locals (discard u64)) (returns u64)
  (block
   (put state failed (u64 0) (u64 0))
   (assign discard (call parse))
   (return (call diagnostic)))))`);
const additions = extra.slice(2);
const firstFunction = form.findIndex(item => Array.isArray(item) && item[0] === "fn");
form.splice(firstFunction, 0, ...additions.filter(item => item[0] !== "fn"));
form.push(...additions.filter(item => item[0] === "fn"));
const output = render(form) + "\n";
const outputPath = path.join(root, `native/${name}_profile_diagnostic.hlir`);
if (check) assert.equal(fs.readFileSync(outputPath, "ascii"), output,
  `${language} diagnostic source is out of date`);
else fs.writeFileSync(outputPath, output, "ascii");
console.log(`${language} diagnostic source ${output.length} bytes${check ? " verified" : " written"}`);
}
