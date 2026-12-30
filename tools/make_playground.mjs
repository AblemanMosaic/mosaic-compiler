// make_playground: generate playground/index.html, one self-contained page.
//
//   node tools/make_playground.mjs            write playground/index.html
//   node tools/make_playground.mjs --check    exit 1 if playground/index.html is stale
//
// A page opened from file:// cannot load ES modules from other files, so everything is put into
// one file: the JS implementation of the language (wasm/sh2-wasm-f64-strict.js, as it is), the
// Calima front end (calima/calima.mjs without its command line), the pure part of
// tools/explain.mjs, of tools/bootstrap.mjs and of tools/sourcemap.mjs (cut out by their section
// comments, not edited), tools/refusals.json, the compiler's own source text and the examples. The page needs no
// network: no script, style, font or image comes from anywhere else.
//
// Inputs (a change in any of them makes the page stale; tests/playground_test.mjs checks):
//   playground/src/page.html, style.css, logic.js, ui.js
//   wasm/sh2-wasm-f64-strict.js, calima/calima.mjs, tools/explain.mjs, tools/bootstrap.mjs,
//   tools/sourcemap.mjs, tools/refusals.json, source/win64-growable-compiler-v1.hlir,
//   examples/*.hlir, examples/broken/*.hlir, examples/EXPECTED.json,
//   calima/examples/*.calima, calima/examples/EXPECTED.json
// If examples/ has no EXPECTED.json, tests/fixtures/accept/*.hlir are used without cases.
//
// The output is a function of the inputs alone (no date, no machine name). Node 22, no
// dependencies.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.dirname(HERE);
export const OUTPUT = "playground/index.html";

const sha256 = (text) => crypto.createHash("sha256").update(text).digest("hex");

function reader(root, inputs) {
  return (rel) => {
    const text = fs.readFileSync(path.join(root, rel), "latin1");
    inputs.push([rel, sha256(Buffer.from(text, "latin1"))]);
    return text.replace(/\r\n/g, "\n");
  };
}

// The text from the line that starts with `from` up to (not including) the line that starts
// with `to`. Each marker must be found exactly once, or the input is not the one expected.
function section(text, from, to, what) {
  const find = (marker) => {
    const at = text.startsWith(marker) ? 0 : text.indexOf("\n" + marker);
    if (at < 0 || text.indexOf("\n" + marker, at + 1) >= 0) throw new Error(what + ": expected exactly one line starting with " + JSON.stringify(marker));
    return at === 0 && text.startsWith(marker) ? 0 : at + 1;
  };
  const a = find(from), b = find(to);
  if (b <= a) throw new Error(what + ": markers out of order");
  return text.slice(a, b);
}

const noExports = (text) => text.replace(/^export (?=(const|function|class) )/gm, "");

// Inline script text must not end its own element, and the page is ASCII.
function scriptSafe(text, what) {
  if (/<\/script|<!--/i.test(text)) throw new Error(what + " holds text that would end an inline script");
  if (!/^[\t\n\x20-\x7e]*$/.test(text)) throw new Error(what + " is not ASCII");
  return text;
}

// JSON as a JavaScript literal: ASCII only, and no "<" (so no "</script>").
function literal(value) {
  return JSON.stringify(value).replace(/[<\u007f-\uffff]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
}

function firstComment(text, mark) {
  const line = text.split("\n")[0];
  return line.startsWith(mark) ? line.slice(mark.length).trim().replace(/[.:]$/, "") : "";
}

function examples(root, read) {
  const out = { tessera: [], calima: [], tesseraSource: "examples" };
  const dir = path.join(root, "examples");
  if (fs.existsSync(path.join(dir, "EXPECTED.json"))) {
    const table = JSON.parse(read("examples/EXPECTED.json"));
    for (const e of table.examples) {
      const source = read("examples/" + e.file);
      out.tessera.push({
        name: e.file, title: firstComment(source, ";") || e.file, source, platform: Boolean(e.host),
        cases: e.cases.map((c) => ({ what: c.what, input: c.input, ...(c.halt ? { halt: c.halt } : { output: c.output }), fuel: c.fuel })),
      });
    }
    for (const b of table.broken || []) {
      const source = read("examples/" + b.file);
      out.tessera.push({ name: b.file, title: firstComment(source, ";") || b.file, source, platform: false, cases: [],
                         broken: { category: b.category, line: b.line, column: b.column } });
    }
  } else {
    out.tesseraSource = "tests/fixtures/accept";
    for (const name of fs.readdirSync(path.join(root, "tests", "fixtures", "accept")).filter((n) => n.endsWith(".hlir")).sort()) {
      const source = read("tests/fixtures/accept/" + name);
      out.tessera.push({ name, title: name, source, platform: /\(effects platform\)/.test(source), cases: [] });
    }
  }
  const table = JSON.parse(read("calima/examples/EXPECTED.json"));
  for (const name of Object.keys(table)) {
    const source = read("calima/examples/" + name);
    out.calima.push({ name, title: firstComment(source, "#") || name, source, cases: table[name] });
  }
  return out;
}

// Returns {html, inputs}: the page and the list of [input file, sha256].
export function build(root = ROOT) {
  const inputs = [];
  const read = reader(root, inputs);
  const page = read("playground/src/page.html");
  const style = read("playground/src/style.css");
  const logic = read("playground/src/logic.js");
  const ui = read("playground/src/ui.js");

  const target = read("wasm/sh2-wasm-f64-strict.js");
  if (!/^const Sh2WasmF64 = /m.test(target)) throw new Error("the JS target does not define Sh2WasmF64");

  const calimaText = read("calima/calima.mjs");
  const calima = "const Calima = (() => {\n" +
    noExports(section(calimaText, "// ---- the language's fixed tables", "// ---- compiled runs", "calima.mjs")) +
    "return { TYPES, LIMITS, DEFAULT_FUEL, HALTS, CalimaError, parse, entryOf, check, print, toTessera, evaluate };\n})();\n";

  const explainText = read("tools/explain.mjs");
  const formLimit = /^const FORM_LIMIT = [0-9]+;$/m.exec(explainText);
  if (!formLimit) throw new Error("explain.mjs: FORM_LIMIT not found");
  const explain = "const Explain = (() => {\n" + formLimit[0] + "\n" +
    "const loadTable = () => PG_DATA.refusals;\n" +
    noExports(section(explainText, "const SPACE = new Set(", "function usage(", "explain.mjs")) +
    "return { explain, render, readTree };\n})();\n";

  const bootText = read("tools/bootstrap.mjs");
  const bootstrap = "const Bootstrap = (() => {\n" +
    noExports(section(bootText, "export const INPUT_BYTES", "// Step 1: the compiler as a wasm program", "bootstrap.mjs")) +
    noExports(section(bootText, "// Step 2 (and any other compilation)", "function main(argv)", "bootstrap.mjs")) +
    "return { INPUT_BYTES, OUTPUT_BYTES, raisedHeader, compileWith };\n})();\n";

  // The Inspect view reads source maps with the functions of tools/sourcemap.mjs themselves.
  const mapText = read("tools/sourcemap.mjs");
  const sourcemap = "const Sourcemap = (() => {\n" +
    noExports(section(mapText, "// ---- pure part:", "// ---- end of the pure part", "sourcemap.mjs")) +
    "return { MAP_LINE, MAP_MAGIC, MAP2_LINE, readNativeMap, readNativeMap2, formAt, describe, faults, faultsFine };\n})();\n";

  const refusals = JSON.parse(read("tools/refusals.json"));
  const compilerSource = read("source/win64-growable-compiler-v1.hlir");
  const data = { compilerSource, compilerSourceFile: "source/win64-growable-compiler-v1.hlir", refusals, examples: examples(root, read) };

  const logicScript = [
    "// ---- wasm/sh2-wasm-f64-strict.js (as it is) ----\n" + scriptSafe(target, "the JS target"),
    "// ---- data: compiler source, refusal table, examples ----\nconst PG_DATA = " + literal(data) + ";\n",
    "// ---- calima/calima.mjs (without its command line) ----\n" + scriptSafe(calima, "calima.mjs"),
    "// ---- tools/explain.mjs (the pure part) ----\n" + scriptSafe(explain, "explain.mjs"),
    "// ---- tools/bootstrap.mjs (the pure part) ----\n" + scriptSafe(bootstrap, "bootstrap.mjs"),
    "// ---- tools/sourcemap.mjs (the pure part) ----\n" + scriptSafe(sourcemap, "sourcemap.mjs"),
    "// ---- playground/src/logic.js ----\n" + scriptSafe(logic, "logic.js"),
  ].join("\n");

  const manifest = inputs.map(([rel, hash]) => "  " + hash + "  " + rel).join("\n");
  const fill = { STYLE: scriptSafe(style, "style.css"), LOGIC: logicScript, UI: scriptSafe(ui, "ui.js"),
                 MANIFEST: "GENERATED by tools/make_playground.mjs. Do not edit: edit playground/src and run it again.\nInputs (sha256):\n" + manifest + "\n" };
  if (/<\/style/i.test(style)) throw new Error("style.css would end its own element");
  let html = page;
  for (const key of Object.keys(fill)) {
    const mark = "/*{{" + key + "}}*/";
    if (html.split(mark).length !== 2) throw new Error("page.html: expected exactly one " + mark);
    html = html.replace(mark, () => fill[key]);
  }
  if (!/^[\t\n\x20-\x7e]*$/.test(html)) throw new Error("the page is not ASCII");
  return { html, inputs };
}

// The inline script that holds the logic (everything but the page's own UI code), cut from a
// page's text. tests/playground_test.mjs evaluates it in Node.
export function logicOf(html) {
  const m = /<script id="pg-logic">\n([\s\S]*?)<\/script>/.exec(html);
  if (!m) throw new Error("no pg-logic script in the page");
  return m[1];
}

function main(argv) {
  const check = argv.includes("--check");
  if (argv.some((a) => a !== "--check")) { console.error("usage: node tools/make_playground.mjs [--check]"); return 2; }
  const { html, inputs } = build(ROOT);
  const file = path.join(ROOT, OUTPUT);
  if (check) {
    const now = fs.existsSync(file) ? fs.readFileSync(file, "latin1") : null;
    const same = now === html;
    console.log(same ? OUTPUT + " is up to date (" + html.length + " bytes, " + inputs.length + " inputs)" : OUTPUT + " is STALE: run node tools/make_playground.mjs");
    return same ? 0 : 1;
  }
  fs.writeFileSync(file, html, "latin1");
  console.log("wrote " + OUTPUT + ": " + html.length + " bytes from " + inputs.length + " inputs, sha256 " + sha256(Buffer.from(html, "latin1")));
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
