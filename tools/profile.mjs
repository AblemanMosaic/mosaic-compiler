// Tessera conformance profiles over the existing (profile sh2) language.
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {readTree} from "./explain.mjs";

export const profiles = Object.freeze({
  core: {effects: "bounded_stream", floats: false},
  "core-f64": {effects: "bounded_stream", floats: true},
  platform: {effects: "platform", floats: true},
  system: {effects: "system", floats: true},
});
export const limits = Object.freeze({source_bytes: 32768, depth: 32,
  declared_cells: 131072, form_nesting: 128, locals_per_function: 128,
  call_stack_estimate_bytes: 524288, excluded_bindings: ["native_exec"]});

const floatForms = new Set(["f64", "f64bits", "fdiv", "fsqrt", "ffloor", "fceil",
  "ftrunc", "fround", "fabs", "fnegate", "itof", "utof", "ftoi", "fsin", "fcos", "ffma"]);
const head = node => node?.kind === "list" && node.children[0]?.kind === "word" ?
  node.children[0].text : null;
const arg = node => node?.children[1]?.kind === "word" ? node.children[1].text : null;
export function hasSh2Profile(source) {
  const module = readTree(Buffer.from(source)).root.children[0];
  return head(module) === "module" && module.children.some(form =>
    head(form) === "profile" && arg(form) === "sh2");
}
export function declaresNativeExec(source) {
  const parsed = readTree(Buffer.from(source));
  const module = parsed.root.children[0];
  return head(module) === "module" && module.children.some(form =>
    head(form) === "bind" && arg(form) === "native_exec");
}
const location = (source, offset) => {
  const before = source.subarray(0, offset).toString("ascii");
  return {line: before.split("\n").length, column: offset - before.lastIndexOf("\n")};
};

export function checkProfile(source, profile) {
  if (!profiles[profile]) throw new Error(`unknown profile ${profile}`);
  const buf = Buffer.from(source);
  if (buf.length > limits.source_bytes)
    return {line: 1, column: 1, message: `${profile} source exceeds ${limits.source_bytes} bytes`};
  const parsed = readTree(buf);
  const module = parsed.root.children[0];
  const problem = (node, message) => ({...location(buf, node?.start ?? 0), message});
  if (parsed.stray.length || parsed.open || parsed.root.children.length !== 1 || head(module) !== "module")
    return problem(module, "expected one complete Tessera module");
  const forms = module.children.slice(2);
  const trusted = forms.find(form => head(form) === "bind" && limits.excluded_bindings.includes(arg(form)));
  if (trusted) return problem(trusted, `${profile} excludes trusted ${arg(trusted)}`);
  if (head(forms[0]) !== "profile" || arg(forms[0]) !== "sh2")
    return problem(forms[0] || module, "conformance profiles require (profile sh2)");
  const expected = ["profile", "entry", "fuel", "effects", "input", "output", "depth"];
  for (let i = 0; i < expected.length; i++)
    if (head(forms[i]) !== expected[i])
      return problem(forms[i] || module, `expected (${expected[i]} ...) in the module header`);
  if (arg(forms[3]) !== profiles[profile].effects)
    return problem(forms[3], `${profile} requires (effects ${profiles[profile].effects})`);
  const bound = arg(forms[6]);
  if (!/^[0-9]+$/.test(bound || "") || Number(bound) < 1 || Number(bound) > limits.depth)
    return problem(forms[6], `${profile} requires (depth N) with N in 1..${limits.depth}`);
  const count = node => /^[0-9]+$/.test(arg(node) || "") ? Number(arg(node)) : NaN;
  let cells = count(forms[4]) + count(forms[5]);
  if (!Number.isFinite(cells)) return problem(forms[4], "invalid stream extent");
  for (const form of forms.slice(7)) {
    if (head(form) !== "arena") continue;
    const records = Number(form.children[2]?.text);
    const shape = form.children[3];
    if (!Number.isSafeInteger(records) || records < 1 || !shape)
      return problem(form, "invalid arena extent");
    if (head(shape) === "bytes") cells += Math.ceil(records / 8);
    else if (head(shape) === "record") {
      let stride = 0;
      for (const field of shape.children.slice(1)) {
        const width = field.children[3] ? Number(field.children[3].text) : 1;
        if (!Number.isSafeInteger(width) || width < 1) return problem(field, "invalid field extent");
        stride += width;
      }
      cells += records * stride;
    } else return problem(shape, "invalid arena shape");
  }
  if (cells > limits.declared_cells)
    return problem(module, `${profile} body exceeds ${limits.declared_cells} cells`);
  const pending = [[module, 1]];
  while (pending.length) {
    const [node, depth] = pending.pop();
    if (depth > limits.form_nesting)
      return problem(node, `${profile} form nesting exceeds ${limits.form_nesting}`);
    if (node.kind === "word" && !profiles[profile].floats && floatForms.has(node.text))
      return problem(node, `f64 form ${node.text} is outside Tessera Core`);
    if (head(node) === "locals" && node.children.length > limits.locals_per_function + 1)
      return problem(node, `${profile} function exceeds ${limits.locals_per_function} locals`);
    for (const child of node.children || []) pending.push([child, child.kind === "list" ? depth + 1 : depth]);
  }
  // Resource certificate for the tested native and WebAssembly hosts. Include
  // define values because a reference may inline one into a function body.
  const nodeCount = root => {
    let total = 0, todo = [root];
    while (todo.length) {
      const node = todo.pop();
      if (!node) continue;
      total++;
      todo.push(...node.children || []);
    }
    return total;
  };
  const definitions = new Map(forms.filter(form => head(form) === "define")
    .map(form => [arg(form), form.children[2]]));
  const extraNodes = [...definitions.values()].reduce((sum, node) => sum + nodeCount(node), 0);
  const functions = forms.filter(form => head(form) === "fn");
  const names = new Map(functions.map((form, index) => [arg(form), index]));
  const weights = functions.map(form => 256 + 12 * (nodeCount(form) + extraNodes));
  const edges = functions.map(form => {
    const callees = new Set(), seen = new Set(), todo = [form.children[5]];
    while (todo.length) {
      const node = todo.pop();
      if (!node) continue;
      if (head(node) === "call") {
        const id = names.get(arg(node));
        if (id !== undefined) callees.add(id);
      }
      if (node.kind === "word" && definitions.has(node.text) && !seen.has(node.text)) {
        seen.add(node.text);
        todo.push(definitions.get(node.text));
      }
      todo.push(...node.children || []);
    }
    return callees;
  });
  const distance = weights.slice();
  let changed = false;
  for (let pass = 0; pass < Number(bound); pass++) {
    changed = false;
    const next = distance.slice();
    for (let caller = 0; caller < functions.length; caller++)
      for (const callee of edges[caller]) {
        const candidate = weights[caller] + distance[callee];
        if (candidate > next[caller]) next[caller] = candidate;
      }
    for (let caller = 0; caller < functions.length; caller++) {
      if (next[caller] > distance[caller]) changed = true;
      distance[caller] = next[caller];
    }
    if (!changed) break;
  }
  const estimate = Math.max(0, ...distance);
  if (estimate > limits.call_stack_estimate_bytes)
    return problem(module, `${profile} call stack estimate ${estimate} exceeds ${limits.call_stack_estimate_bytes} bytes`);
  return null;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [profile, file] = process.argv.slice(2);
  if (!profile || !file) {
    console.error("usage: node tools/profile.mjs core|core-f64|platform|system FILE.hlir");
    process.exitCode = 2;
  } else {
    try {
      const error = checkProfile(fs.readFileSync(file), profile);
      if (error) {
        console.error(`${file}:${error.line}:${error.column}: ${error.message}`);
        process.exitCode = 1;
      } else console.log(`ok: ${file} conforms to ${profile}`);
    } catch (error) {
      console.error(`profile: ${error.message}`);
      process.exitCode = 2;
    }
  }
}
