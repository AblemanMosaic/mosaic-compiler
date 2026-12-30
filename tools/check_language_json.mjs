// check_language_json: LANGUAGE.json and tools/refusals.json against the JS target.
//
//   node tools/check_language_json.mjs
//
// wasm/sh2-wasm-f64-strict.js is the executable reference of the language. This check reads its
// text (it does not run it) and fails when a list that is copied elsewhere has drifted:
//   - reserved_words of LANGUAGE.json and of tools/refusals.json  = STRICT_RESERVED
//   - the type names of both                                       = STRICT_TYPES
//   - the expression forms of LANGUAGE.json                        = the keys of STRICT_ARITY,
//     plus call and host, with the same part counts
//   - the statement forms of LANGUAGE.json and refusals.json       = the cases of the target's
//     statement compiler, with the statements it rewrites before them (r008: for, which it
//     compiles as an assign and a while)
//   - every such form of refusals.json has the same part count
// Prints RESULT PASS n checks and exits 0, or the differences and RESULT FAIL and exits 1.
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {profiles, limits} from "./profile.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

// The lists of the JS target, from its text.
export function targetLists(root = ROOT) {
  const js = fs.readFileSync(path.join(root, "wasm", "sh2-wasm-f64-strict.js"), "utf8");
  const part = (pattern, what) => {
    const m = pattern.exec(js);
    if (!m) throw new Error("the JS target has no " + what + " in the expected shape");
    return m[1];
  };
  const quoted = text => [...text.matchAll(/"([^"]*)"/g)].map(m => m[1]);
  const reserved = quoted(part(/const STRICT_RESERVED = new Set\(\(([\s\S]*?)\)\.split\(" "\)\)/, "STRICT_RESERVED")).join("").split(" ");
  const types = quoted(part(/const STRICT_TYPES = new Set\(\[([^\]]*)\]\)/, "STRICT_TYPES"));
  const arity = Object.fromEntries([...part(/const STRICT_ARITY = \{([\s\S]*?)\};/, "STRICT_ARITY").matchAll(/([a-z0-9]+): (\d+)/g)]
    .map(m => [m[1], Number(m[2])]));
  const from = js.indexOf("function* walkStatement(s) {", js.indexOf("function bodyFor"));
  const to = js.indexOf("function* walkStatements(list)");
  if (from < 0 || to < from) throw new Error("the JS target has no statement compiler in the expected shape");
  const statements = [...js.slice(from, to).matchAll(/case "([a-z0-9]+)":|^ +if \(op === "([a-z0-9]+)"\) \{$/gm)].map(m => m[1] || m[2]);
  return {reserved, types, arity, statements};
}

export function checkLanguageJson(root = ROOT) {
  const failures = [];
  let checks = 0;
  const same = (label, got, want) => {
    checks++;
    const a = [...got].sort(), b = [...want].sort();
    if (JSON.stringify(a) === JSON.stringify(b)) return;
    const extra = a.filter(x => !b.includes(x)), missing = b.filter(x => !a.includes(x));
    failures.push(label + ": " + (extra.length ? "not in the JS target: " + extra.join(" ") + ". " : "") +
      (missing.length ? "missing: " + missing.join(" ") + "." : "") + (!extra.length && !missing.length ? "a word is repeated." : ""));
  };
  const target = targetLists(root);
  const language = JSON.parse(fs.readFileSync(path.join(root, "LANGUAGE.json"), "utf8"));
  const refusals = JSON.parse(fs.readFileSync(path.join(root, "tools", "refusals.json"), "utf8"));
  checks++;
  if (language.schema !== "mosaic.tessera.language.v1") failures.push("LANGUAGE.json: schema " + language.schema);
  checks++;
  if (JSON.stringify(language.conformance_profiles) !== JSON.stringify(profiles))
    failures.push("LANGUAGE.json: conformance profiles differ from tools/profile.mjs");
  checks++;
  if (JSON.stringify(language.conformance_limits) !== JSON.stringify(limits))
    failures.push("LANGUAGE.json: conformance limits differ from tools/profile.mjs");
  same("LANGUAGE.json reserved_words", language.reserved_words, target.reserved);
  same("refusals.json reserved_words", refusals.reserved_words, target.reserved);
  same("LANGUAGE.json types", language.types.map(t => t.name), target.types);
  same("refusals.json types", refusals.types, target.types);
  const expressions = language.forms.filter(f => f.kind === "expression");
  const statements = language.forms.filter(f => f.kind === "statement");
  same("LANGUAGE.json expression forms", expressions.map(f => f.name), [...Object.keys(target.arity), "call", "host"]);
  same("LANGUAGE.json statement forms", statements.map(f => f.name), target.statements);
  same("refusals.json statements", refusals.statements, target.statements);
  for (const [name, parts] of Object.entries(target.arity)) {
    checks += 2;
    const form = expressions.find(f => f.name === name);
    if (form && form.parts !== parts) failures.push("LANGUAGE.json: " + name + " has parts " + form.parts + ", the JS target " + parts);
    const row = refusals.forms[name];
    if (!row) failures.push("refusals.json: no form " + name);
    else if (row.parts !== parts) failures.push("refusals.json: " + name + " has parts " + row.parts + ", the JS target " + parts);
  }
  for (const name of target.statements) {
    checks++;
    if (!refusals.forms[name]) failures.push("refusals.json: no form " + name);
  }
  // a reserved word is a type, a form, or one of the structure words
  checks++;
  const known = new Set([...language.forms.map(f => f.name), ...language.types.map(t => t.name), ...language.words.map(w => w.name), "bounded_stream"]);
  const unexplained = target.reserved.filter(w => !known.has(w));
  if (unexplained.length) failures.push("LANGUAGE.json: reserved words with no form, type or word entry: " + unexplained.join(" "));
  return {checks, failures};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const {checks, failures} = checkLanguageJson();
  for (const f of failures) console.log("FAIL " + f);
  console.log(failures.length ? `RESULT FAIL ${failures.length} of ${checks} checks` : `RESULT PASS ${checks} checks`);
  process.exit(failures.length ? 1 : 0);
}
