// explain: say in plain words why the compiler refused a source.
//
//   node tools/explain.mjs [--compiler PATH] [--json] FILE.hlir
//   node tools/explain.mjs --code N [--json] FILE.hlir        explain an exit code obtained elsewhere
//
// The compiler reads the source on stdin and writes the program on stdout. A refusal is its exit
// code: category + 256 * byte offset (tools/refusals.json has the categories, the reserved words
// and the table of forms; this script holds no such list of its own). This tool runs the compiler,
// throws the output bytes away, and for a refusal prints the line and column of the offset, the
// source line with a caret, the enclosing form, what the category means and the likely causes
// for the form at that place. The causes are heuristics read from the text: "likely" means a
// guess. The offset is the compiler's last recorded position, which for some categories is the
// token before the fault (see offset_notes in refusals.json).
//
// Compiler: --compiler PATH, else build/mosaic-compiler.exe if it exists (relative to the
// repository, the folder above tools/), else the compiler run inside Node as a WebAssembly
// module, as tools/bootstrap.mjs builds it: the same program, so the same answer, on any system
// (it takes a source of up to 589,824 bytes).
// --compiler node asks for that one.
// N of --code: decimal or 0x hex, the unsigned 32-bit exit status.
// --json prints one object: {ok, exit, category, offset, line, column, form, message, hints}
// (plus kind, title, word, source_line, output_bytes, compiler).
//
// Exit code of this tool: 0 the source compiles, 1 it is refused (or the compiler halted),
// 2 usage, a missing file or a compiler that could not be run.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(HERE);
const FORM_LIMIT = 120;

export function loadTable(file = path.join(HERE, "refusals.json")) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

export function defaultCompiler(root = ROOT) {
  const built = path.join(root, "build", process.platform === "linux" ? "mosaic-compiler-linux" : "mosaic-compiler.exe");
  if (fs.existsSync(built)) return built;
  return null;
}

// The compiler inside Node: the same exit status the native compiler gives.
export async function runCompilerInNode(source, root = ROOT) {
  const boot = await import("./bootstrap.mjs");
  const done = boot.compileWith(boot.wasmCompiler(root), new Uint8Array(source));
  if (done.halt < 0) throw new Error("the source is longer than the compiler's input");
  return { exit: done.halt ? (done.halt + 256 * done.offset) >>> 0 : 0, outputBytes: done.output.length, stderr: 0 };
}

// Bytes in, bytes out, as qualify.py does: the source on stdin, the program on stdout.
export function runCompiler(exe, source) {
  const done = spawnSync(exe, [], { input: source, maxBuffer: 1 << 30, timeout: 600000, windowsHide: true });
  if (done.error && done.status === null) throw new Error(`compiler did not run: ${done.error.message}`);
  if (done.status === null) throw new Error(`compiler ended by signal ${done.signal}`);
  let exit = done.status >>> 0;
  if (process.platform === "linux" && exit && done.stderr?.length === 16 &&
      done.stderr.subarray(0, 8).toString("ascii") === "MCDIAG01")
    exit = (exit + 256 * Number(done.stderr.readBigUInt64LE(8))) >>> 0;
  return { exit, outputBytes: done.stdout ? done.stdout.length : 0, stderr: done.stderr ? done.stderr.length : 0 };
}

// ---------------------------------------------------------------------------------------------
// A forgiving reader of the text: words, quoted literals and lists, with byte offsets. It never
// refuses; a form left open ends at the end of the file.
const SPACE = new Set([9, 10, 13, 32]);

export function readTree(buf) {
  const root = { kind: "root", start: 0, end: buf.length, children: [], parent: null, closed: true };
  let cur = root;
  const stray = [];
  let i = 0;
  const n = buf.length;
  while (i < n) {
    const c = buf[i];
    if (SPACE.has(c)) { i++; continue; }
    if (c === 59) { while (i < n && buf[i] !== 10) i++; continue; }
    if (c === 40) {
      const node = { kind: "list", start: i, end: n, children: [], parent: cur, closed: false };
      cur.children.push(node);
      cur = node;
      i++;
      continue;
    }
    if (c === 41) {
      if (cur === root) stray.push(i);
      else { cur.end = i + 1; cur.closed = true; cur = cur.parent; }
      i++;
      continue;
    }
    const start = i;
    if (c === 34) {
      i++;
      while (i < n && buf[i] !== 34 && buf[i] !== 10) i += buf[i] === 92 ? 2 : 1;
      if (i < n && buf[i] === 34) i++;
      if (i > n) i = n;
      cur.children.push({ kind: "quote", start, end: i, parent: cur, text: buf.toString("latin1", start, i) });
      continue;
    }
    while (i < n && !SPACE.has(buf[i]) && buf[i] !== 40 && buf[i] !== 41 && buf[i] !== 59 && buf[i] !== 34) i++;
    cur.children.push({ kind: "word", start, end: i, parent: cur, text: buf.toString("latin1", start, i) });
  }
  let open = 0;
  for (let p = cur; p !== root; p = p.parent) open++;
  return { root, stray, open };
}

const head = (node) => (node && node.kind === "list" && node.children.length && node.children[0].kind === "word" ? node.children[0].text : null);
const word = (node) => (node && node.kind === "word" ? node.text : null);

// The deepest node that starts at or contains the offset.
function nodeAt(root, offset) {
  let cur = root;
  for (;;) {
    let next = null;
    if (cur.children) for (const child of cur.children) if (child.start <= offset && offset < child.end) { next = child; break; }
    if (!next) return cur;
    cur = next;
  }
}

function enclosing(node, name) {
  for (let p = node; p; p = p.parent) if (head(p) === name) return p;
  return null;
}

function squeeze(buf, node) {
  const text = buf.toString("latin1", node.start, node.end).replace(/;[^\n]*/g, " ").replace(/\s+/g, " ").replace(/[^\x20-\x7e]/g, "?").trim();
  return text.length > FORM_LIMIT ? text.slice(0, FORM_LIMIT - 4) + " ..." : text;
}

function lineColumn(buf, offset) {
  let line = 1, lineStart = 0;
  const stop = Math.min(offset, buf.length);
  for (let i = 0; i < stop; i++) if (buf[i] === 10) { line++; lineStart = i + 1; }
  let lineEnd = buf.indexOf(10, lineStart);
  if (lineEnd < 0) lineEnd = buf.length;
  let text = buf.toString("latin1", lineStart, lineEnd).replace(/\r$/, "");
  text = text.replace(/[^\x20-\x7e]/g, (ch) => (ch === "\t" ? " " : "?"));
  return { line, column: stop - lineStart + 1, text };
}

// r009: the shape of a region parameter or of an arena, read from the text: {kind, text, fields}.
// kind: "read" (bytes that are only read), "bytes", "record". null: not a shape.
const shapeText = (node) => (node.kind === "list" ? "(" + node.children.map(shapeText).join(" ") + ")" : node.text);
function shapeOf(node) {
  const h = head(node);
  if (h === "bytes") return { kind: node.children.length === 2 && word(node.children[1]) === "read" ? "read" : "bytes", text: shapeText(node), fields: ["byte"] };
  if (h === "record") return { kind: "record", text: shapeText(node), fields: node.children.slice(1).map((f) => word(f.children && f.children[0])).filter(Boolean),
    // r009: the count of each array field (FIELD TYPE COUNT), null for a plain field
    counts: Object.fromEntries(node.children.slice(1).filter((f) => f.kind === "list" && word(f.children[0]) !== null).map((f) => [word(f.children[0]), f.children.length === 3 ? shapeText(f.children[2]) : null])) };
  return null;
}
const fits = (want, have) => (want.kind === "read" ? have.kind !== "record" : want.kind === have.kind && (want.kind !== "record" || want.text === have.text));
const REGION_PLACE = ["get", "put", "getword", "putword", "get32", "put32", "cap", "len", "geta", "puta"];

// Names the module declares, read from the text (not from the compiler).
function declared(tree, at) {
  const out = { types: {}, arenas: ["input", "output"], data: [], defines: [], functions: [], binds: [], variables: [], params: {}, fields: {}, shapes: {}, shapesOf: {}, regions: {} };
  out.regions.input = { kind: "read", text: "the input, which is only read", fields: ["byte"] };
  out.regions.output = { kind: "bytes", text: "(bytes)", fields: ["byte"] };
  const module = tree.root.children.find((c) => head(c) === "module");
  if (!module) return out;
  for (const form of module.children) {
    const h = head(form);
    const name = form.kind === "list" ? word(form.children[1]) : null;
    if (!name) continue;
    if (h === "arena") {
      out.arenas.push(name);
      const rec = form.children[3];
      out.fields[name] = head(rec) === "record" ? rec.children.slice(1).map((f) => word(f.children && f.children[0])).filter(Boolean) : ["byte"];
      out.regions[name] = shapeOf(rec) || { kind: "bytes", text: "(bytes)", fields: ["byte"] };
    } else if (h === "data") { out.arenas.push(name); out.data.push(name); out.fields[name] = ["byte"]; out.regions[name] = { kind: "read", text: "a data form, which is only read", fields: ["byte"] }; }
    else if (h === "define") out.defines.push(name);
    else if (h === "bind") out.binds.push(name);
    else if (h === "fn") {
      out.functions.push(name);
      const params = form.children[2];
      if (head(params) === "params") {
        out.params[name] = params.children.length - 1;
        out.shapesOf[name] = params.children.slice(1).map((p) => (p.kind === "list" && p.children[1] ? shapeOf(p.children[1]) : null));
      }
    }
  }
  out.fields.input = ["byte"];
  out.fields.output = ["byte"];
  const fn = enclosing(at, "fn");
  if (fn) for (const part of fn.children.slice(2, 4)) {
    if (part.kind !== "list") continue;
    for (const pair of part.children.slice(1)) {
      const name = pair.kind === "list" ? word(pair.children[0]) : null;
      if (name) { out.variables.push(name); out.types[name] = word(pair.children[1]); }
      // r009: a region parameter hides a region of its name inside the function
      const shape = name && part === fn.children[2] && pair.children[1] ? shapeOf(pair.children[1]) : null;
      if (shape) { out.shapes[name] = shape; out.regions[name] = shape; out.fields[name] = shape.fields; }
    }
  }
  return out;
}

function distance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const keep = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = keep;
    }
  }
  return row[b.length];
}

function nearest(name, pool) {
  let best = null, bestD = 3;
  for (const other of pool) {
    if (other === name) continue;
    const d = distance(name, other);
    if (d < bestD) { best = other; bestD = d; }
  }
  return best;
}

const list = (names, none = "none") => (names.length ? names.slice(0, 24).join(", ") + (names.length > 24 ? ", ..." : "") : none);

// ---------------------------------------------------------------------------------------------
// Likely causes, by category, from the node at the offset.
function hintsFor(category, ctx) {
  const { table, tree, node, form, buf, offset } = ctx;
  const hints = [];
  const w = word(node);
  const parent = node.kind === "list" ? node.parent : form;
  const h = head(form);
  const index = form && form.children ? form.children.indexOf(node) : -1;
  const reserved = new Set(table.reserved_words);
  const later = new Set((table.reserved_words_later && table.reserved_words_later.words) || []);
  const types = new Set(table.types);
  const forms = table.forms;
  const known = (name) => (name && name !== "note" && Object.prototype.hasOwnProperty.call(forms, name) ? forms[name] : null);
  const names = declared(tree, node);
  // r008: a require code may be a define's name; the define's form, read from the text
  const defineOf = (name) => {
    const module = tree.root.children.find((c) => head(c) === "module");
    return (module && module.children.find((c) => head(c) === "define" && word(c.children[1]) === name)) || null;
  };
  const held = (name) => { const d = defineOf(name); return d && d.children[2] ? squeeze(buf, d.children[2]) : null; };
  const codeName = w !== null && h === "require" && index === 2 && form.children.length === 3;

  if (category === 10) {
    if (node.parent === tree.root && tree.root.children.indexOf(node) > 0 && !(tree.root.children.indexOf(node) === 1 && head(tree.root.children[0]) === "target")) {
      hints.push("This text stands after the module's closing parenthesis: a file holds one module. Likely a parenthesis closes the module too early, or two modules are in one file.");
    }
    const at = node.kind === "list" ? node : form;
    if (head(at) === "len") hints.push(`(len ${word(at.children[1]) || "A"}) is refused for an ordinary arena: len is for input and data arenas. Use (cap ${word(at.children[1]) || "A"}).`);
    if (head(at) === "record" && at.children.length === 1) hints.push("(record) has no field: a record needs at least one (FIELD TYPE).");
    if (at && at.kind === "list" && at.children.length > 1 && at.children[1].kind === "list" && ["assign", "get", "put", "getword", "putword", "get32", "put32", "call", "len", "cap", "geta", "puta", "copy"].includes(head(at))) {
      hints.push(`The second part of (${head(at)} ...) must be a plain name word, and here it is a parenthesised form.`);
    }
    if (head(at) === "for" && at.children.length > 2 && at.children[2].kind === "list") hints.push("The loop variable of (for LIMIT VAR FROM TO (block ...)) must be a plain name, a parameter or local of an integer type, and here it is a parenthesised form.");
  }

  if (category === 12) {
    const c = offset < buf.length ? buf[offset] : -1;
    let bad = -1;
    for (let i = 0; i < buf.length; i++) if (!(SPACE.has(buf[i]) || (buf[i] >= 32 && buf[i] < 127))) { bad = i; break; }
    let level = 0;
    for (let p = node; p && p.kind === "list"; p = p.parent) level++;
    if (c === 40 && level > 4095) hints.push(`Forms are nested ${level} deep here and the limit is 4095: this parenthesis opens level ${level}. Put the inner part in a function of its own, or compute it in steps with a variable.`);
    else if (buf.length === 0 || tree.root.children.length === 0) hints.push("The source is empty: it must hold one (module ...).");
    else if (bad === offset) hints.push(`Byte 0x${c.toString(16).padStart(2, "0")} is not printable ASCII. Only ASCII is read, in comments too.`);
    else if (c === 41 && tree.stray.includes(offset)) hints.push("This closing parenthesis has no opening one: there is one ) too many, likely just before it.");
    else if (c === 34) hints.push("A quote is read only inside the content of (data NAME (bytes \"...\")) and must close on its own line.");
    else if (tree.open > 0 && offset >= buf.length - 2) hints.push(`${tree.open} form(s) are still open at the end of the file: likely ${tree.open} closing parenthes${tree.open === 1 ? "is is" : "es are"} missing. The offset is the end of the file, not the place.`);
    else if (w !== null) {
      const m = /[^a-z0-9_]/.exec(w);
      if (node.parent === tree.root) hints.push("This word stands outside any parentheses: the source must be one (module ...).");
      else if (/^\.[0-9]/.test(w)) hints.push(`"${w.slice(0, 40)}" starts with a point: a number starts with a digit or -. Write 0${w.slice(0, 40)}.`);
      else if (m) hints.push(`The word "${w.slice(0, 40)}" holds the character "${m[0]}": words are a-z, 0-9 and _ only (no upper case, no dash), and names start with a letter.`);
    } else if (node.parent === tree.root && h === null && node.kind !== "list") hints.push("The source must be one parenthesised (module ...).");
  }

  if (category === 13 && w !== null) {
    if (reserved.has(w)) hints.push(`"${w}" is a reserved word and cannot be declared as a name. Choose another, for example ${w}_v.`);
    else if (!/^[a-z]/.test(w)) hints.push(`"${w}" does not start with a letter a-z: a name is expected here, not a number.`);
    else if (later.has(w)) hints.push(`"${w}" is reserved in a later revision of the compiler; this compiler seems to be that revision.`);
    else hints.push(`"${w}" is not in this tool's reserved-word list: likely the compiler is newer than tools/refusals.json.`);
  }

  if (category === 14 && w !== null) {
    let kind = "name";
    if (h === "entry") {
      kind = "entry";
      hints.push(`(entry ${w}) names a function that the module does not define. Functions defined: ${list(names.functions)}.`);
    } else if (["get", "put", "getword", "putword", "get32", "put32", "geta", "puta"].includes(h) && index === 2) {
      kind = "field";
      const arena = word(form.children[1]);
      const fields = names.fields[arena];
      hints.push(`"${w}" is not a field of ${arena || "that arena"}.${fields ? ` Its fields: ${list(fields)}.` : ""} input, output, data and (bytes) arenas have the one field byte.`);
    } else if (h === "call" && index >= 2 && (names.shapesOf[word(form.children[1])] || [])[index - 2]) {
      kind = "arena";
      const fn = word(form.children[1]);
      hints.push(`Parameter ${index - 1} of ${fn} is a region, ${names.shapesOf[fn][index - 2].text}: the argument must be the name of a region, or a region parameter of this function. "${w}" is neither${names.variables.includes(w) ? " (it is a value here)" : ""}. Regions: ${list([...Object.keys(names.shapes), ...names.arenas])}.`);
    } else if ((h === "reads" || h === "writes") && index >= 1) {
      kind = "arena";
      hints.push(`"${w}" is not a region a bind can name: (${h} ...) takes the names of ${h === "reads" ? "arenas and data forms" : "arenas"} declared in the module${names.shapes[w] ? `, and "${w}" is a region parameter of a function` : ""}. Arenas in this module: ${list(names.arenas.filter((a) => a !== "input" && a !== "output"))}.`);
    } else if ((["get", "put", "getword", "putword", "get32", "put32", "len", "cap", "geta", "puta", "copy"].includes(h) && index === 1) || (h === "copy" && index === 3)) {
      kind = "arena";
      hints.push(`"${w}" is not an arena. Arenas in this module: ${list(names.arenas)}.`);
    } else if (h === "call" && index === 1) {
      kind = "function";
      hints.push(`"${w}" is not a function of this module. Functions defined: ${list(names.functions)}.`);
    } else if (h === "host" && index === 1) {
      kind = "bind";
      hints.push(`"${w}" has no (bind ${w} ...) form. Binds declared: ${list(names.binds)}.`);
    } else if (codeName) {
      kind = "define";
      hints.push(`"${w}" stands as the code of (require CONDITION CODE): a code is a number 12..31 or the name of a define that holds (u64 N), N 12..31. ${names.variables.includes(w) ? `"${w}" is a parameter or local here: only defines are looked up.` : "No define has this name."} Defines in this module: ${list(names.defines)}.`);
    } else if (h === "for" && index === 2) {
      kind = "loop";
      if (names.defines.includes(w)) hints.push(`"${w}" is a define: the loop variable of (for ...) is assigned on every pass, so it must be a parameter or local of an integer type.`);
      else hints.push(`"${w}" is the loop variable of (for LIMIT VAR FROM TO (block ...)) and is not a parameter or local of this function: declare it, (locals (${w} u64)). Variables here: ${list(names.variables)}.`);
    } else {
      kind = "variable";
      hints.push(`"${w}" is used as a value or assigned, and is not a parameter or local of this function, nor a define. In scope here: variables ${list(names.variables)}; defines ${list(names.defines)}.`);
      if (index === 0 && form && form.parent !== tree.root) hints.push("Likely a missing head word: a form starts with its operator, for example (add a b).");
    }
    const pool = { field: names.fields[word(form && form.children[1])] || [], arena: names.arenas, function: names.functions, entry: names.functions, bind: names.binds, variable: names.variables.concat(names.defines), define: names.defines, loop: names.variables }[kind] || [];
    const guess = nearest(w, pool);
    if (guess) hints.push(`Likely a misspelling of "${guess}".`);
    if (kind === "variable" && names.functions.includes(w)) hints.push(`"${w}" is a function: call it with (call ${w} ...).`);
    if (kind === "variable" && names.arenas.includes(w)) hints.push(`"${w}" is an arena: read it with (get ${w} FIELD INDEX).${h === "call" ? " To pass it to a function, give that function's parameter a shape: (NAME (bytes read)), (NAME (bytes)) or (NAME (record (FIELD TYPE) ...))." : ""}`);
    if ((reserved.has(w) || later.has(w)) && kind !== "define") hints.push(`"${w}" is an operator word: likely its parentheses are missing.`);
  }

  if (category === 15) {
    const pair = form && form.children && form.children.length === 2 && index === 0 && form.children[1].kind === "word" ? form.children[1].text : null;
    const where = form ? head(form.parent) : null;
    if (pair !== null && !types.has(pair) && ["params", "locals", "record"].includes(where)) {
      hints.push(`"${pair}" is not a type. Types: ${list(table.types)}.${later.has(pair) ? ` "${pair}" exists only in a later revision of the compiler.` : ""}`);
    } else if (h === "returns" || h === "cast") {
      const t = word(form.children[1]);
      if (t !== null && !types.has(t)) hints.push(`"${t}" is not a type. Types: ${list(table.types)}.`);
    }
    const at = node.kind === "list" ? node : form;
    const ha = head(at);
    // r009: the regions of a bind
    if ((h === "reads" || h === "writes") && w !== null && index >= 1) {
      if (w === "input" || w === "output") hints.push(`(${h} ...) cannot name ${w}: a bind reads or writes arenas declared with (arena ...)${h === "reads" ? " or (data ...)" : ""}. Copy the bytes to an arena of your own.`);
      else if (h === "writes" && names.data.includes(w)) hints.push(`"${w}" is a data form, which is read-only: a bind may name it in (reads ...), not in (writes ...).`);
    }
    if (ha === "bind") {
      const partOf = (word_) => at.children.find((c) => head(c) === word_);
      const cls = word((partOf("class") || { children: [] }).children[1]), ret = partOf("returns"), wr = partOf("writes");
      if (cls === "sink" && (ret || wr)) hints.push(`A sink takes values and gives nothing back: it has no (returns ...) and no (writes ...). A bind that fills a region is (class source) with (returns u64).`);
      else if (cls === "source" && !ret) hints.push("A source must say what it returns: (returns u64) or (returns f64).");
      else if (wr && ret && word(ret.children[1]) !== "u64") hints.push("A bind with (writes ...) returns u64: with one region the count of bytes written, with two or more a plain number.");
    }
    // r009: region parameters
    const shapeWords = "(bytes read), (bytes) or (record (FIELD TYPE) ...)";
    if (at && head(at.parent) === "locals" && at.children[1] && shapeOf(at.children[1])) hints.push(`A shape, ${shapeText(at.children[1])}, stands only as the type of a parameter: a local is a value, and a region is not a value.`);
    if (h === "returns" && form.children[1] && form.children[1].kind === "list") hints.push("A function returns a value of one of the types: a region cannot be returned.");
    if (form && head(form.parent) === "record" && form.children.length === 2 && form.children[1].kind === "list") hints.push(`The type of a field is one of the types (${list(table.types)}), not a form.`);
    let stated = node;
    while (stated && head(stated.parent) !== "block") stated = stated.parent;
    const places = [];
    for (let up = node; up && stated && places.length < 64; up = up.parent) { places.push(up); if (up === stated) break; }
    for (const place of places) {
      if (place.kind !== "list") continue;
      const hp = head(place);
      const callee = hp === "call" ? word(place.children[1]) : null;
      if ((hp === "len" || hp === "cap") && names.shapes[word(place.children[1])]) {
        const p = word(place.children[1]), s = names.shapes[p];
        if (hp === "len") hints.push(`(len ${p}) is refused: ${p} is a region parameter, and len is for input and data forms named directly. Pass the count as a u64 parameter beside ${p}${s.kind === "read" ? "" : `, or use (cap ${p})`}.`);
        else if (s.kind === "read") hints.push(`(cap ${p}) is refused: ${p} is a (bytes read) parameter, and what is passed may be the input, of which a run reads (len input) and not its cap. Pass the count as a u64 parameter beside ${p}.`);
      }
      if (["put", "putword", "put32"].includes(hp) && (names.shapes[word(place.children[1])] || {}).kind === "read") {
        const p = word(place.children[1]);
        hints.push(`${p} is a (bytes read) parameter: nothing is written through it. If the function is to write, declare it (${p} (bytes)); then input and data forms cannot be passed.`);
      }
      if (callee && names.shapesOf[callee]) place.children.slice(2).forEach((arg, k) => {
        const want = names.shapesOf[callee][k], a = word(arg);
        if (want && arg.kind === "list") hints.push(`Parameter ${k + 1} of ${callee} is a region, ${want.text}: the argument must be a region's name, and here it is a form.`);
        else if (want && a !== null && names.regions[a] && !fits(want, names.regions[a])) {
          const have = names.regions[a];
          hints.push(`Parameter ${k + 1} of ${callee} is ${want.text} and "${a}" is ${have.text}: ${want.kind === "bytes" && have.kind === "read" ? "what is only read cannot be passed where the function may write"
            : want.kind === "record" && have.kind === "record" ? "a record shape must have the same fields, names and types, in the same order"
            : want.kind === "record" ? "a record shape takes a record arena" : "a record arena is not a byte region, whatever its fields"}.`);
        } else if (!want && a !== null && names.shapes[a] && k < names.shapesOf[callee].length) hints.push(`"${a}" is a region parameter and parameter ${k + 1} of ${callee} is a value: a region is passed only where the parameter has a shape, ${shapeWords}.`);
      });
      place.children.forEach((c, k) => {
        const p = word(c);
        if (k === 0 || p === null || !names.shapes[p]) return;
        if ((REGION_PLACE.includes(hp) && k === 1) || (hp === "copy" && (k === 1 || k === 3)) || callee || hp === "host") return;
        hints.push(`"${p}" is a region parameter, ${names.shapes[p].text}, not a value: it stands only as the region of get, put, getword, putword, get32, put32, geta, puta, copy and cap, and as an argument of a call whose parameter has that shape. It cannot be assigned, compared, returned, cast or computed with.`);
      });
      if (hp === "host") place.children.slice(2).forEach((c) => { if (names.shapes[word(c)]) hints.push(`"${word(c)}" is a region parameter: a platform binding takes values, and the region it reads or writes is named in its (bind ...) form.`); });
    }
    // r009: array fields, geta, puta and copy
    let told = false;
    for (const place of places) {
      if (place.kind !== "list" || told) continue;
      const hp = head(place), r = word(place.children[1]), f = word(place.children[2]);
      const reg = r !== null ? names.regions[r] : null;
      const count = reg && reg.counts && f !== null ? reg.counts[f] : undefined;
      if (["get", "put", "getword", "putword", "get32", "put32"].includes(hp) && count) {
        told = true;
        hints.push(`${f} is an array field of ${r}, ${count} cells in each record: ${hp.startsWith("get") ? `read one cell with (geta ${r} ${f} INDEX SUB)` : `write one cell with (puta ${r} ${f} INDEX SUB VALUE)`}, SUB below ${count}. ${hp} takes a plain field, (FIELD TYPE).`);
      }
      if ((hp === "geta" || hp === "puta") && reg) {
        told = true;
        const plainForm = hp === "geta" ? "get" : "put";
        if (reg.kind !== "record") hints.push(`${hp} is for an array field of a record region, and ${r} is a byte region: use ${plainForm} with the field byte.`);
        else if (count === null) hints.push(`${f} is a plain field of ${r}: use (${plainForm} ...). ${hp} takes a field declared with a count, (FIELD TYPE COUNT).`);
        else hints.push(hp === "geta" ? "In (geta R FIELD INDEX SUB) INDEX and SUB are u64 and the result has the field's type." : "In (puta R FIELD INDEX SUB VALUE) INDEX and SUB are u64 and VALUE has the field's type.");
      }
      if (hp === "copy") {
        told = true;
        const dn = word(place.children[1]), sn = place.children[3] ? word(place.children[3]) : null;
        const d = dn !== null ? names.regions[dn] : null, s = sn !== null ? names.regions[sn] : null;
        const records = place.children.length === 5;
        if (dn === null || sn === null) hints.push("DST and SRC of a copy are names of regions, not forms: (copy DST DI SRC SI) for a record, (copy DST DI SRC SI COUNT) for bytes.");
        else if (!d || !s) hints.push("DST and SRC of a copy are regions: arenas, input, output, data forms or region parameters.");
        else if (records && (d.kind !== "record" || s.kind !== "record")) hints.push("(copy DST DI SRC SI) copies one whole record: DST and SRC must be record regions. For bytes give the count: (copy DST DI SRC SI COUNT).");
        else if (records && d.text !== s.text) hints.push(`The two regions of a record copy must have exactly the same fields: the same names, types and counts in the same order. ${dn} is ${d.text} and ${sn} is ${s.text}.`);
        else if (!records && (d.kind === "record" || s.kind === "record")) hints.push("(copy DST DI SRC SI COUNT) copies bytes: DST and SRC must be byte regions. A whole record is copied without a count: (copy DST DI SRC SI).");
        else if (!records && d.kind === "read") hints.push(`${dn} is only read: the destination of a copy is output, a byte arena or a (bytes) parameter.`);
        else hints.push(`In a copy the indexes${records ? "" : " and the count"} are u64.`);
      }
    }
    if (["put", "putword", "put32"].includes(ha) && at === node) {
      const arena = word(at.children[1]);
      if (names.shapes[arena]) { if (names.shapes[arena].kind !== "read" && ha !== "put") hints.push(`${ha} needs a field of type u8${ha === "put32" ? " and a value of type u32" : ""}.`); }
      else if (arena === "input") hints.push("input cannot be written: put, putword and put32 to input are refused.");
      else if (names.data.includes(arena)) hints.push(`${arena} is a data arena and is read-only.`);
      else if (ha === "putword") hints.push("putword needs a field of type u8.");
      else if (ha === "put32") hints.push("put32 needs a field of type u8 and a value of type u32.");
    }
    if (at === node && known(ha) && known(ha).where === "expression" && known(ha).parts === 3 && ha !== "cast") {
      hints.push(`Likely the two operands of (${ha} ...) differ in type, or are of a type ${ha} does not take. Nothing is widened: use (cast TYPE x), itof, utof or ftoi.`);
    }
    if (ha === "for" && at === node) {
      const v = word(at.children[2]);
      const t = v !== null ? names.types[v] : undefined;
      if (t === "bool" || t === "f64") hints.push(`The loop variable ${v} of this (for ...) is ${t}: it must be a parameter or local of an integer type (u8, u32, u64, i32, i64). Count with an integer variable and convert it inside the body, or write the loop with assign and while.`);
      else hints.push("The loop variable of (for LIMIT VAR FROM TO (block ...)) must be a parameter or local of an integer type (u8, u32, u64, i32, i64), and FROM and TO are expressions of that same type.");
    }
    if (codeName) {
      const value = held(w);
      hints.push(`"${w}" is used as a require code${value ? ` and its define holds ${value}` : ""}: a code name must be a define that holds (u64 N), N 12..31, not a literal of another type and not an expression.`);
    }
    let statement = node;
    while (statement && head(statement.parent) !== "block") statement = statement.parent;
    const hs = head(statement);
    if (statement && statement !== node) {
      if (hs === "for") {
        const k = statement.children.findIndex((c) => c.start <= offset && offset < c.end);
        const lv = word(statement.children[2]), lt = (lv !== null && names.types[lv]) || "u64";
        hints.push(`The statement here is (for LIMIT VAR FROM TO (block ...)) and its variable is ${lt}: ${k === 3 ? "likely FROM is not of type " + lt : k === 4 ? "likely TO is not of type " + lt : "VAR, FROM and TO must all have one integer type"}. The variable is assigned FROM and compared with (lt VAR TO), so FROM and TO have the variable's type: cast the bound, for example (cast ${lt} x).`);
      }
      if (["if", "while", "require"].includes(hs) && !codeName) hints.push(`The statement here is (${hs} ...): likely its condition is not of type bool. Compare with eq or lt.`);
      if (hs === "assign" && names.types[word(statement.children[1])]) hints.push(`The statement here assigns to ${word(statement.children[1])}, which is ${names.types[word(statement.children[1])]}: likely the value is of another type.`);
      if (hs === "return") { const fn = enclosing(statement, "fn"); const r = fn && fn.children.find((c) => head(c) === "returns"); if (r) hints.push(`The statement here is a return, and the function returns ${word(r.children[1])}: likely the value is of another type.`); }
    }
    hints.push("For a type error the offset is the last thing compiled. Check the statement around it: the value's type against the variable, field, parameter or return type, and that conditions are bool.");
  }

  if (category === 16) {
    const at = node.kind === "list" ? node : null;
    const ha = head(at);
    const spec = known(ha);
    if (at && spec) {
      const got = at.children.length;
      const min = spec.parts !== null ? spec.parts : spec.min || 1;
      const max = spec.parts !== null ? spec.parts : spec.max || Infinity;
      if (got < min || got > max) {
        const want = min === max ? `${min}` : max === Infinity ? `at least ${min}` : `${min} to ${max}`;
        hints.push(`(${ha} ...) takes ${want} parts, the head word included, and this one has ${got}. Shape: ${spec.shape}`);
      } else hints.push(`The part count of (${ha} ...) is right (${got}). Shape: ${spec.shape}`);
    }
    if (at && ha === "bind") {
      const order = ["class", "params", "returns", "reads", "writes"];
      const heads = at.children.slice(2).map((c) => head(c));
      const empty = at.children.find((c) => (head(c) === "reads" || head(c) === "writes") && c.children.length === 1);
      if (empty) hints.push(`(${head(empty)}) names no region: write 1 to 4 region names, or leave the part out.`);
      else if (heads.some((x, k) => order.indexOf(x) < 0 || (k > 0 && order.indexOf(x) <= order.indexOf(heads[k - 1]))) || heads[0] !== "class" || heads[1] !== "params")
        hints.push("The parts of a bind come in this order, each at most once: (class ...), (params ...), then optionally (returns T), (reads A ...), (writes A ...). A list of regions is one part: (reads a b), not (reads a) (reads b).");
    }
    const listed = at && ["reads", "writes"].includes(head(at.parent)) ? head(at.parent) : at && (ha === "reads" || ha === "writes") && at.children.slice(1).some((c) => c.kind === "list") ? ha : null;
    if (listed) hints.push(`(${listed} ...) takes region names, 1 to 4 of them: a form stands where a name is needed.`);
    // r009: the shape of a region parameter
    const pairOf = at && head(at.parent && at.parent.parent) === "params" && at.parent.children[1] === at ? at.parent : null;
    if (pairOf && !(ha === "bytes" && (at.children.length === 1 || (at.children.length === 2 && word(at.children[1]) === "read"))) && !(ha === "record" && at.children.length > 1 && at.children.slice(1).every((f) => f.kind === "list" && (f.children.length === 2 || f.children.length === 3))))
      hints.push(`A parameter is (NAME TYPE) or, for a region, (NAME SHAPE) with SHAPE one of (bytes read), (bytes) and (record (FIELD TYPE) ...). ${shapeText(at).slice(0, 60)} here is none of them.`);
    if (pairOf && ha === "record") hints.push("In a record shape every field is (FIELD TYPE) or, for a fixed array, (FIELD TYPE COUNT), and there is at least one.");
    if (ha === "record" && at.children.slice(1).some((f) => f.kind === "list" && f.children.length > 3)) hints.push("A field of a record is (FIELD TYPE) or, for a fixed array, (FIELD TYPE COUNT): one here has more parts.");
    if (at && ha === "params" && at.children.slice(1).some((p) => p.kind === "list" && p.children.length !== 2)) hints.push("Every parameter is a pair: (NAME TYPE) or (NAME SHAPE).");
    if (at && ha === "call") {
      const fn = word(at.children[1]);
      if (fn !== null && names.params[fn] !== undefined && names.params[fn] !== at.children.length - 2) {
        hints.push(`${fn} has ${names.params[fn]} parameter(s) and this call passes ${at.children.length - 2}.`);
      }
    }
    if (at && ha !== "block" && ["for", "while", "if"].includes(head(at.parent))) {
      const p = head(at.parent);
      const k = at.parent.children.indexOf(at);
      if ((p === "for" && k === 5) || (p === "while" && k === 3)) hints.push(`The body of (${p} ...) must be a (block ...), and here it is (${ha === null ? "?" : ha} ...): write (block (${ha === null ? "?" : ha} ...)).`);
      if (p === "if" && k >= 2) hints.push(`A branch of (if ...) must be a (block ...), and here it is (${ha === null ? "?" : ha} ...): write (block (${ha === null ? "?" : ha} ...)).`);
    }
    if (at && ha === "effects" && !["bounded_stream", "platform"].includes(word(at.children[1]))) hints.push("(effects X): X must be bounded_stream or platform.");
    if (at && ha === "profile" && word(at.children[1]) !== "sh2") hints.push("(profile X): the only profile is sh2.");
    if (at && ha === "define" && at.children.length === 3) hints.push("A define holds one literal form: (define NAME (u64 5)), (define NAME (f64 1.5)). An expression or another define's name is refused.");
    if (at && head(at.parent) === "module") {
      const kids = at.parent.children.slice(2).filter((c) => !["data", "bind"].includes(head(c)));
      const k = kids.indexOf(at);
      const order = table.module_header_order;
      const optional = new Set(table.module_header_optional);
      let step = 0, expected = null, firstFn = -1, inHeader = false;
      for (let j = 0; j < kids.length && expected === null; j++) {
        const hj = head(kids[j]);
        while (step < order.length && optional.has(order[step]) && hj !== order[step]) step++;
        if (step < order.length) {
          if (hj !== order[step]) { if (j === k) expected = order[step]; else break; }
          else if (j === k) { inHeader = true; break; }
          step++;
        } else {
          if (hj === "fn" && firstFn < 0) firstFn = j;
          if (j === k) break;
        }
      }
      if (expected && ha === "depth") hints.push("The optional (depth N) stands directly after (output N): it cannot come earlier in the header.");
      if (expected) hints.push(`The module header is read in order: [(profile sh2)] (entry F) (fuel N) (effects E) (input N) (output N) [(depth N)]. Here (${expected} ...) was expected and (${ha === null ? "?" : ha} ...) was found: likely (${expected} ...) is missing or out of order.`);
      else if (inHeader) { /* a header form in its place: the fault is inside it */ }
      else if (ha === "depth" && k > 0 && head(kids[k - 1]) === "output") { /* in its place: the fault is its part count */ }
      else if (ha === "depth") hints.push(`The optional (depth N) stands directly after (output N), and only once. ${kids.slice(0, k).some((c) => head(c) === "depth") ? "This is a second one: take it out." : "Move this one there: before the arena, define and fn forms."}`);
      else if (step >= order.length && firstFn >= 0 && firstFn < k && ha !== "fn") hints.push(`After the first function only functions may follow: move this (${ha === null ? "?" : ha} ...) above the first (fn ...).`);
      else if (step >= order.length && !["arena", "define", "fn", "data", "bind"].includes(ha)) hints.push(`(${ha === null ? "?" : ha} ...) is not a module-level form. After the header come arena, define, data and bind forms, then fn forms.`);
    }
    if (!at && w !== null) {
      if (h === "block" || (form && form.parent === tree.root)) hints.push(`The bare word "${w}" stands where a parenthesised form is needed (a statement such as (assign ...)).`);
      else hints.push(`The word "${w}" stands where a parenthesised form or a (NAME TYPE) pair is needed, or the form around it is short of parts.`);
    }
    if (at && !spec && hints.length === 0) hints.push(`"${ha === null ? "?" : ha}" is not a form this tool knows at this place. Likely a different form was expected here.`);
  }

  if (category === 17) {
    const ph = h;
    // r009: the count of an array field
    for (let up = node; up; up = up.parent) if (up.kind === "list" && head(up.parent) === "record" && up.children.length === 3) {
      const t = shapeText(up.children[2]);
      hints.push(`The third part of a field is the count of a fixed array, (FIELD TYPE COUNT): a plain number 1..65536, not a name and not a form. "${t.slice(0, 40)}" is not one${t === "0" ? ": an array has at least one cell" : /^[0-9]+$/.test(t) && !t.startsWith("0") ? ": 65536 is the most" : ""}. A field has one type.`);
      break;
    }
    if (w !== null) {
      if (/^[0-9]+$/.test(w)) {
        if (w.length > 1 && w[0] === "0") hints.push(`"${w}" has a leading zero: write ${w.replace(/^0+(?=.)/, "")}.`);
        if (w.length > 20 && ph !== "f64") hints.push("An integer has at most 20 digits.");
        if (ph === "f64" && w.replace(/^0+/, "").length > 40) hints.push("An f64 literal has at most 40 digits, counted from the first that is not 0 (trailing zeros count). Use an exponent: 1e45.");
        let v = null;
        try { v = BigInt(w); } catch { v = null; }
        const max = { u8: 255n, u32: 4294967295n, u64: 18446744073709551615n, f64bits: 18446744073709551615n, i32: 2147483647n, i64: 9223372036854775807n }[ph];
        if (v !== null && max !== undefined && v > max) hints.push(`${w} is above the maximum of ${ph} (${max}).`);
        if (v !== null && (ph === "fuel" || ph === "while" || (ph === "for" && index === 1))) {
          if (v === 0n) hints.push(`(${ph} 0 ...) is refused: the limit must be at least 1.`);
          if (v > 150000000n) hints.push(`A ${ph === "fuel" ? "fuel" : "loop"} limit is at most 150,000,000.`);
        }
        if (v !== null && ph === "depth") {
          if (v === 0n) hints.push("(depth 0) is refused: N is at least 1. A module that needs no bound on its calls has no (depth N) form.");
          if (v > 500n) hints.push("(depth N): N is at most 500, the most calls that may be active at once. Deeper recursion is written as a loop with an arena as its stack.");
        }
        if (v !== null && ["input", "output"].includes(ph) && v > 2097168n) hints.push(`A size in (${ph} ...) is at most 2,097,168.`);
        if (v !== null && ph === "arena" && v > 3600000n) hints.push("A record arena has at most 3,600,000 rows; a byte arena has at most 16,777,216 bytes.");
        if (v !== null && ph === "require" && (v < 12n || v > 31n)) hints.push("A require code must be 12..31 (smaller codes are the language's own halts).");
      } else if (/^-[0-9]+$/.test(w) && (ph === "i32" || ph === "i64")) {
        const min = { i32: -2147483648n, i64: -9223372036854775808n }[ph];
        let v = null;
        try { v = BigInt(w); } catch { v = null; }
        if (w === "-0") hints.push("-0 is refused: write 0.");
        else if (w[1] === "0") hints.push(`"${w}" has a leading zero.`);
        if (w.length > 21) hints.push("An integer has at most 20 digits.");
        if (v !== null && v < min) hints.push(`${w} is below the minimum of ${ph} (${min}).`);
      } else if (/^-/.test(w) && codeName) hints.push(`"${w}" stands as a require code: a code is a plain number 12..31 with no sign, or the name of a define that holds (u64 N).`);
      else if (/^-/.test(w) && ph === "depth") hints.push(`"${w}": N of (depth N) is a plain number 1..500 with no sign.`);
      else if (/^-/.test(w) && ph !== "f64") hints.push(`"${w}": integers of an unsigned type have no sign. Use (i32 N) or (i64 N) for a signed value, or subtract.`);
      else if (/^[0-9-]/.test(w) && ph !== "f64") {
        if (["u8", "u32", "u64", "i32", "i64", "f64bits", "fuel", "while", "input", "output", "require", "depth"].includes(ph) || (ph === "for" && index === 1) || (ph === "arena" && index === 2)) hints.push(`"${w}" is not a plain decimal integer (digits only; no hex, no underscores, no decimal point).`);
        else hints.push(`"${w}" starts with a digit or - and so is read as a number: a name must start with a letter a-z.`);
      } else if (ph === "f64") hints.push(`"${w}" is not an f64 literal: [-]digits with at most one point among them (1.5, 1., -.5), then an optional e[+-]digits; at least one digit, at most 40 digits counted from the first that is not 0, and a value within range.`);
      else if (codeName && reserved.has(w)) hints.push(`"${w}" stands as a require code and is a word of the language, not a define: a code is a number 12..31 or the name of a define that holds (u64 N), N 12..31.`);
      else if (codeName) {
        const value = held(w);
        hints.push(`"${w}" is used as a require code${value ? ` and its define holds ${value}` : ""}: a require code must be 12..31 (smaller codes are the language's own halts).`);
      } else if (ph === "depth") hints.push(`N of (depth N) is a plain number 1..500 written in the source, and "${w.slice(0, 40)}" is a name: a define cannot be the bound.`);
      else if ((ph === "while" || ph === "for") && index === 1) hints.push(`The limit of (${ph} ...) is a plain number 1..150,000,000 written in the source, and "${w.slice(0, 40)}" is a name: a define, a variable or an expression cannot be the limit.`);
      else hints.push(`A number was expected here and "${w.slice(0, 40)}" was found.`);
    } else if (node.kind === "quote" || enclosing(node, "data")) hints.push("Data content: escapes are \\0 \\n \\\" \\\\ \\xHH; hex items need an even count of hex digits; a data arena cannot be empty.");
    else if (node.kind === "list" && (head(node) === "depth" || head(node.parent) === "depth")) hints.push("N of (depth N) is a plain number 1..500, not a form: write (depth 100).");
    else if (node.kind === "list") hints.push("A plain number word was expected and a parenthesised form was found: limits and sizes are literals, not expressions.");
    {
      // a require code that is a form: the offset is stale (inside the condition), so read the statement
      let req = node;
      while (req && !(head(req) === "require" && head(req.parent) === "block")) req = req.parent;
      if (req && req.children.length === 3 && req.children[2].kind === "list") hints.push(`The code of (require CONDITION CODE) is a plain number 12..31 or the name of a define that holds (u64 N), not a form: write 12, not ${squeeze(buf, req.children[2])}.`);
    }
    if (hints.length === 0) {
      let loop = node;
      while (loop && !(["while", "for"].includes(head(loop)) && head(loop.parent) === "block")) loop = loop.parent;
      if (loop && loop.children[1] && loop.children[1].kind === "list") hints.push(`The limit of this (${head(loop)} ...) is a parenthesised form: it must be a plain number 1..150,000,000, not an expression.`);
    }
  }

  if (category === 18) {
    const noProfile = !tree.root.children.some((m) => head(m) === "module" && m.children.some((c) => head(c) === "profile"));
    const at = node.kind === "list" ? node : form;
    const ha = head(at);
    if ((ha === "reads" || ha === "writes") && at.children.length > 5) hints.push(`(${ha} ...) names ${at.children.length - 1} regions: a bind takes at most 4 in (reads ...) and 4 in (writes ...). Join regions into one record arena, or use a second bind.`);
    if (ha === "params" && at.children.length > 13) hints.push(`This function has ${at.children.length - 1} parameters: the limit is 12. Pass the rest through an arena.`);
    if (ha === "define" || (ha === null && head(form) === "define")) hints.push("Likely more than 256 defines.");
    if (w !== null && /^[0-9]+$/.test(w)) {
      if (w === "0") hints.push("A size of 0 is refused: input, output and arenas need at least 1.");
      else if (noProfile) hints.push(`Without (profile sh2) the limits are small: fuel and loop limits up to 5,000,000, arenas up to 65,536 rows. Likely ${w} is above one of them: add (profile sh2) after the module name.`);
    }
    if (ha === "fn" && noProfile) hints.push("Without (profile sh2) a module has at most 48 functions.");
    if (enclosing(node, "arena")) hints.push(`All arenas together may hold 4,000,000 cells (rows times fields)${noProfile ? ", and 131,072 without (profile sh2)" : ""}. The offset is in the arena that crossed the limit.`);
    if (hints.length === 0 && noProfile) hints.push("This module has no (profile sh2): the smaller limits of the base profile apply.");
  }

  if (category === 19 && (h === "reads" || h === "writes") && w !== null) {
    hints.push(`"${w}" stands twice in (${h} ...): a region is named once in a list. It may stand in (reads ...) and in (writes ...) both, when the host reads it and writes it.`);
  } else if (category === 19) {
    let name = w;
    let note = "";
    if (w !== null && /^[0-9]/.test(w) && h === "arena") { name = word(form.children[1]); note = " (for an arena the offset is the size after the name)"; }
    if (name !== null) {
      const module = tree.root.children.find((c) => head(c) === "module");
      let first = null;
      const scope = enclosing(node, "fn") && !["fn"].includes(h) ? enclosing(node, "fn") : module;
      const walk = (n) => {
        if (first || !n || n.kind !== "list") return;
        for (const c of n.children) {
          if (first) return;
          const k = n.children.indexOf(c);
          const declares = (k === 1 && ["arena", "data", "define", "fn", "bind"].includes(head(n))) || (k === 0 && ["params", "locals", "record"].includes(head(n.parent)));
          if (c.kind === "word" && c.text === name && declares && c.start < (name === w ? node.start : form.children[1].start)) first = c;
          else walk(c);
        }
      };
      walk(scope);
      if (name === "input" || name === "output") hints.push(`"${name}" is taken: input and output are arenas already.`);
      else if (first) hints.push(`"${name}" is declared twice${note}: likely first at line ${lineColumn(buf, first.start).line}, column ${lineColumn(buf, first.start).column}.`);
      else hints.push(`"${name}" is likely declared twice in one namespace${note}, or it is a define that expands into itself.`);
    }
    if (enclosing(node, "params") || enclosing(node, "locals")) hints.push("Parameters and locals of a function share one namespace.");
  }

  if (category === 20) {
    const at = node.kind === "list" ? node : form;
    const ha = head(at);
    const platform = tree.root.children.some((m) => head(m) === "module" && m.children.some((c) => head(c) === "effects" && word(c.children[1]) === "platform"));
    const asStatement = at && head(at.parent) === "block";
    if (ha !== null) {
      if (later.has(ha)) hints.push(`"${ha}" exists only in a later revision of the compiler; this compiler does not have it.`);
      else if ((ha === "host" || ha === "bind") && !platform) hints.push(`(${ha} ...) needs a platform module: (effects platform) and a (bind ...) form.`);
      else if (ha === "depth") hints.push("(depth N) is a form of the module header, directly after (output N): it bounds the calls of the whole module and cannot stand inside a function.");
      else if (asStatement && ha === "block") hints.push("A (block ...) cannot stand alone as a statement: it is only the body of a function, a branch of if or the body of while or for.");
      else if (asStatement && known(ha) && !table.statements.includes(ha)) hints.push(`(${ha} ...) is an expression, and a statement is needed here. Statements: ${list(table.statements)}. A call for its effect alone needs a variable: (assign discard (call f ...)).`);
      else if (asStatement) hints.push(`"${ha}" is not a statement. Statements: ${list(table.statements)}.`);
      else if (table.statements.includes(ha) && ha !== "host") hints.push(`(${ha} ...) is a statement and cannot be used as a value.`);
      else {
        const guess = nearest(ha, Object.keys(forms).filter((k) => k !== "note"));
        hints.push(`"${ha}" is not an operator of this compiler.${guess ? ` Likely "${guess}" was meant.` : ""}${names.functions.includes(ha) ? ` "${ha}" is a function: write (call ${ha} ...).` : ""}`);
      }
    } else hints.push("This form does not start with an operator word.");
  }

  if (category === 21) {
    const at = node.kind === "list" ? node : form;
    if (head(at) === "block" && head(at.parent) === "fn") {
      const last = at.children[at.children.length - 1];
      const fn = word(at.parent.children[1]) || "?";
      if (at.children.length < 2) hints.push(`The body of ${fn} is empty: it must end with (return EXPR).`);
      else if (head(last) !== "return") hints.push(`The last statement of ${fn} is (${head(last) === null ? "?" : head(last)} ...), not (return ...). A return inside an if, while or for does not count: add a final return.`);
    } else if (head(tree.root.children[0]) === "target" && offset === (tree.root.children[1] ? tree.root.children[1].start : -1) && !tree.root.children[1].children.some((c) => head(c) === "profile")) {
      hints.push("(target wasm) needs (profile sh2) right after the module name.");
    } else if (offset === 0) hints.push("Likely a module with (effects platform) and no (bind ...) form: a platform module needs at least one.");
    else {
      hints.push("The offset is likely stale here (the last token compiled), so look at the module as a whole.");
      const entry = (() => { const m = tree.root.children.find((c) => head(c) === "module"); const e = m && m.children.find((c) => head(c) === "entry"); return e ? word(e.children[1]) : null; })();
      if (names.functions.length === 0) hints.push("The module has no (fn ...) form: it needs at least the entry function.");
      else if (entry !== null && names.params[entry] !== undefined) hints.push(`The entry function ${entry} must have no parameters and (returns u64)${names.params[entry] > 0 ? `: it has ${names.params[entry]}` : ""}.`);
    }
  }
  return hints;
}

// ---------------------------------------------------------------------------------------------
export function explain(buf, exit, table = loadTable()) {
  exit = exit >>> 0;
  const result = { ok: exit === 0, exit, category: null, offset: null, line: null, column: null, form: null, message: "ok", hints: [], kind: "ok", title: null, word: null, source_line: null };
  if (exit === 0) return result;
  const category = exit % 256;
  const offset = Math.floor(exit / 256);
  result.category = category;
  result.offset = offset;
  const entry = table.categories[String(category)];
  const halt = table.compiler_halts[String(category)];
  if (!entry) {
    if (halt && offset <= buf.length) {
      // A halt of the compiler program carries the last recorded position too (seen: out of fuel).
      result.kind = "compiler_halt";
      result.title = "the compiler itself halted";
      result.message = `Code ${category} is not a refusal category: the compiler program itself halted (${halt}).`;
      const where = lineColumn(buf, offset);
      result.line = where.line;
      result.column = where.column;
      result.source_line = where.text;
      result.hints.push(`Likely the source is too large or too deeply nested for this compiler (${buf.length} bytes here). The position is how far the compiler had read, not a fault in that line. Splitting the module, or shortening comments and literals, may help.`);
    } else {
      result.kind = "unknown";
      result.title = "not a refusal code";
      result.message = `Exit ${exit} (0x${exit.toString(16)}) is not a refusal of this compiler: ${category} is not one of its categories (${Object.keys(table.categories).join(", ")}).`;
      result.hints.push(exit >= 0x80000000 ? "Likely a Windows status: the compiler process crashed or was stopped." : "Likely this exit code comes from another program, or from the shell that ran the compiler.");
      result.offset = null;
    }
    return result;
  }
  result.kind = "refusal";
  result.title = entry.title;
  result.message = `Category ${category} (${entry.title}): ${entry.message}`;
  if (offset > buf.length) {
    result.hints.push(`The offset ${offset} is beyond the end of this file (${buf.length} bytes): likely the exit code belongs to another source, or to this source with a (target wasm) line or other line ends. Offsets above 16,777,215 do not fit in an exit code and wrap.`);
    return result;
  }
  const where = lineColumn(buf, offset);
  result.line = where.line;
  result.column = where.column;
  result.source_line = where.text;
  const tree = readTree(buf);
  const node = nodeAt(tree.root, offset);
  const form = node.kind === "list" ? node : node.kind === "root" ? null : node.parent;
  const shown = node.kind === "list" ? node : form && form.kind === "list" ? form : null;
  result.form = shown ? squeeze(buf, shown) : null;
  result.word = word(node);
  let hints = [];
  try {
    hints = hintsFor(category, { table, tree, node, form: form && form.kind === "list" ? form : null, buf, offset });
  } catch (error) {
    hints = [`(no specific hint: ${error.message})`];
  }
  if (hints.length === 0) hints = entry.causes.map((c) => `One of: ${c}`);
  result.hints = hints;
  return result;
}

function render(file, result) {
  const out = [];
  if (result.ok) return `ok`;
  if (result.kind !== "refusal") {
    out.push(`${file}: exit ${result.exit}${result.line !== null ? ` = code ${result.category} at byte offset ${result.offset}, line ${result.line}, column ${result.column}` : ""}`, `  ${result.message}`);
    for (const hint of result.hints) out.push(`  - ${hint}`);
    return out.join("\n");
  }
  out.push(`${file}: refused, exit ${result.exit} = category ${result.category} (${result.title}) at byte offset ${result.offset}${result.line !== null ? `, line ${result.line}, column ${result.column}` : ""}`);
  if (result.line !== null) {
    const label = `  ${result.line}:${result.column} | `;
    let text = result.source_line;
    let caret = result.column - 1;
    if (text.length > 160) {
      const from = Math.max(0, Math.min(caret - 60, text.length - 160));
      text = text.slice(from, from + 160);
      caret -= from;
    }
    out.push(label + text, " ".repeat(label.length + caret) + "^");
  }
  if (result.form !== null) out.push(`  form: ${result.form}`);
  out.push(`  ${result.message}`);
  if (result.hints.length) {
    out.push("  Likely causes:");
    for (const hint of result.hints) out.push(`  - ${hint}`);
  }
  return out.join("\n");
}

function usage(text) {
  if (text) console.error(`explain: ${text}`);
  console.error("usage: node tools/explain.mjs [--compiler PATH] [--json] [--code N] FILE.hlir");
  process.exit(2);
}

async function main(argv) {
  let compiler = null, json = false, code = null, file = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") json = true;
    else if (a === "--compiler") { compiler = argv[++i]; if (!compiler) usage("--compiler needs a path"); }
    else if (a === "--code") {
      const text = argv[++i];
      if (text === undefined || !/^(0x[0-9a-fA-F]+|[0-9]+)$/.test(text)) usage("--code needs a number");
      code = Number(text);
      if (!(code >= 0 && code <= 0xffffffff)) usage("--code must be an unsigned 32-bit number");
    } else if (a === "--help" || a === "-h") usage();
    else if (a.startsWith("--")) usage(`unknown option ${a}`);
    else if (file === null) file = a;
    else usage("one FILE only");
  }
  if (file === null) usage("no FILE");
  let buf;
  try { buf = fs.readFileSync(file); } catch (error) { console.error(`explain: cannot read ${file}: ${error.code || error.message}`); process.exit(2); }
  const table = loadTable();
  let exit = code, outputBytes = null, used = null;
  if (exit === null) {
    used = compiler || defaultCompiler() || "node";
    if (used !== "node" && !fs.existsSync(used)) { console.error(`explain: no compiler at ${used}`); process.exit(2); }
    try {
      const ran = used === "node" ? await runCompilerInNode(buf) : runCompiler(used, buf);
      exit = ran.exit;
      outputBytes = ran.outputBytes;
    } catch (error) { console.error(`explain: ${error.message}`); process.exit(2); }
  }
  const result = explain(buf, exit, table);
  result.output_bytes = outputBytes;
  result.compiler = used === null ? null : path.basename(used);
  const target = /^\s*\(\s*target\s+wasm\s*\)/.test(buf.toString("latin1", 0, 200)) ? "wasm" :
    process.platform === "linux" ? "linux" : "win64";
  if (json) console.log(JSON.stringify(result));
  else if (result.ok) console.log(outputBytes === null ? `ok (exit code 0, ${buf.length} source bytes)` : `ok: ${buf.length} source bytes, ${outputBytes} output bytes (${target})`);
  else console.log(render(file, result));
  process.exit(result.ok ? 0 : 1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
