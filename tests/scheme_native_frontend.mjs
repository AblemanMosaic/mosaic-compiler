// Compare the developing Tessera-authored Scheme frontend with the retained adapter.
import {compareFrontend} from "./fixtures/native_frontend_reuse.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {compileScheme, Refusal} from "../polyglot/scheme/compile.mjs";
import {compilerEngine, nativeHostTarget} from "../tools/compiler-engine.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const host = nativeHostTarget();
if (!host) throw new Error("Native Scheme frontend needs Windows or Linux");
const W = createRequire(import.meta.url)(path.join(root, "wasm/sh2-wasm-f64-strict.js"));
const sourceBytes = fs.readFileSync(path.join(root, "native/scheme_frontend.hlir"));
const engine = compilerEngine(root, host, "compare");
let frontendBytes;
try {
  const compiled = engine.run(sourceBytes);
  assert.equal(compiled.halt, 0);
  frontendBytes = Buffer.from(compiled.output);
} finally { engine.dispose(); }
const frontend = path.join(root, "build", process.platform === "win32" ? "scheme-native-frontend.exe" : "scheme-native-frontend");
fs.mkdirSync(path.dirname(frontend), {recursive: true});
fs.writeFileSync(frontend, frontendBytes);
if (process.platform !== "win32") fs.chmodSync(frontend, 0o755);
const request = compareFrontend("scheme_frontend", frontend);
const webFrontend = W.compile(sourceBytes.toString("ascii"));
const admitted = [fs.readFileSync(path.join(root, "polyglot/scheme/examples/r025.scm"), "ascii"),
  "(define (mosaic-main) (let () 42))",
  "(define (mosaic-main) (let ((x 6) (y (+ x 7))) (* y x)))",
  "(define (mosaic-main) (let ((x 18446744073709551615)) (+ x 1)))",
  "(define (mosaic-main) (let ((x 7) (y 9)) (if (> x y) 0 (if (= y 9) (+ x y) 1))))",
  "(define (mosaic-main) (let ((x 0)) (if (< x 1) 123 456)))",
  "(define (mosaic-main) (let ((a 2) (b 3)) (- (* b b) a)))"];
let checks = 1;
for (const source of admitted) {
  const reference = compileScheme(source);
  const native = request(source);
  assert.equal(native.status, 0, native.stderr.toString());
  assert.equal(native.stdout.toString(), reference.tessera);
  const web = W.instantiate(webFrontend).run(Buffer.from(source));
  assert.equal(web.halt, 0);
  assert.equal(Buffer.from(web.output).toString(), reference.tessera);
  const entries = reference.lineMap.map(e => [e.generatedLine, e.sourceLine, e.sourceColumn]);
  const mapped = Buffer.concat([Buffer.from([1]), Buffer.from(source)]);
  const nativeMap = request(mapped);
  assert.equal(nativeMap.status, 0);
  assert.deepEqual(JSON.parse(nativeMap.stdout.toString()).entries, entries);
  checks += 6;
}
let seed = 20261229;
const pick = limit => ((seed = (1664525 * seed + 1013904223) >>> 0) % limit);
const expression = depth => {
  if (depth === 0 || pick(4) === 0) return ["x", "y", "0", "18446744073709551616"][pick(4)];
  if (pick(4) === 0) return `(if (< ${expression(depth - 1)} ${expression(depth - 1)}) ${expression(depth - 1)} ${expression(depth - 1)})`;
  return `(${["+", "-", "*"][pick(3)]} ${expression(depth - 1)} ${expression(depth - 1)})`;
};
for (let i = 0; i < 48; i++) {
  const source = `(define (mosaic-main) (let ((x ${pick(100)}) (y (+ x ${pick(100)}))) ${expression(3)}))`;
  const reference = compileScheme(source);
  const native = request(source);
  assert.equal(native.status, 0, native.stderr.toString());
  assert.equal(native.stdout.toString(), reference.tessera);
  checks += 2;
}
const spaces = [" ", "  ", "\n", " \n  ", "\r\n", "\t", "\v", "\f"];
const variedSpacing = source => "\n" +
  source.match(/[()]|[^\s()]+/g).map(token => token + spaces[pick(spaces.length)]).join("");
const atom = names => ["0", "1", "18446744073709551616", ...names][pick(3 + names.length)];
const u64Expr = (depth, names) => {
  if (depth === 0 || pick(4) === 0) return atom(names);
  if (pick(4) === 0) {
    const comparison = ["<", "=", ">"][pick(3)];
    const condition = `(${comparison} ${u64Expr(depth - 1, names)} ${u64Expr(depth - 1, names)})`;
    return `(if ${condition} ${u64Expr(depth - 1, names)} ${u64Expr(depth - 1, names)})`;
  }
  const operator = ["+", "-", "*"][pick(3)];
  return `(${operator} ${u64Expr(depth - 1, names)} ${u64Expr(depth - 1, names)})`;
};
for (let i = 0; i < 96; i++) {
  const names = [];
  const bindings = [];
  const bindingCount = 1 + pick(4);
  for (let j = 0; j < bindingCount; j++) {
    const name = `b${j}`;
    bindings.push(`(${name} ${u64Expr(2, names)})`);
    names.push(name);
  }
  const canonical = `(define (mosaic-main) (let (${bindings.join(" ")}) ${u64Expr(3, names)}))`;
  const source = variedSpacing(canonical);
  const reference = compileScheme(source);
  const native = request(source);
  assert.equal(native.status, 0, `generated case ${i}: ${native.stderr.toString()}`);
  assert.equal(native.stdout.toString(), reference.tessera, `generated lowering ${i}`);
  const mapped = request(Buffer.concat([Buffer.from([1]), Buffer.from(source)]));
  assert.equal(mapped.status, 0, `generated map ${i}: ${mapped.stderr.toString()}`);
  assert.deepEqual(JSON.parse(mapped.stdout.toString()).entries,
    reference.lineMap.map(e => [e.generatedLine, e.sourceLine, e.sourceColumn]),
    `generated map ${i}`);
  checks += 4;
  const malformed = [canonical.slice(0, -1), canonical.replace("mosaic-main", "mosaic-other"),
    canonical + " (+ 1 2)", canonical.replace("(let ", "(letx ")][i % 4];
  assert.throws(() => compileScheme(malformed), Refusal);
  const refused = request(malformed);
  assert.equal(refused.status, 13, `generated refusal ${i}: ${refused.stderr.toString()}`);
  assert.equal(refused.stdout.length, 0);
  checks += 3;
}
for (const depth of [20, 32, 40, 48, 52, 56, 58, 59]) {
  const source = `(define (mosaic-main) (let () ${"(+ 1 ".repeat(depth)}1${")".repeat(depth)}))`;
  const reference = compileScheme(source);
  const native = request(source);
  assert.equal(native.status, 0, `depth ${depth}: ${native.stderr.toString()}`);
  assert.equal(native.stdout.toString(), reference.tessera);
  checks += 2;
}
const nestedIf = `(define (mosaic-main) (let () ${"(if (< 0 1) ".repeat(38)}1${" 0)".repeat(38)}))`;
const nestedReference = compileScheme(nestedIf);
const nestedNative = request(nestedIf);
assert.equal(nestedNative.status, 0, nestedNative.stderr.toString());
assert.equal(nestedNative.stdout.toString(), nestedReference.tessera);
checks += 2;
for (let depth = 60; depth <= 66; depth++) {
  const source = `(define (mosaic-main) (let () ${"(+ 1 ".repeat(depth)}1${")".repeat(depth)}))`;
  let reference;
  try { reference = compileScheme(source); } catch (error) {
    if (!(error instanceof Refusal)) throw error;
  }
  const native = request(source);
  if (reference) {
    assert.equal(native.status, 0, `depth ${depth}: ${native.stderr.toString()}`);
    assert.equal(native.stdout.toString(), reference.tessera);
  } else {
    assert.equal(native.status, 13, `depth ${depth}: ${native.stderr.toString()}`);
    assert.equal(native.stdout.length, 0);
  }
  checks += 2;
}
for (const length of [48, 49]) {
  const name = "a".repeat(length);
  const source = `(define (mosaic-main) (let ((${name} 7)) ${name}))`;
  let reference;
  try { reference = compileScheme(source); } catch (error) {
    if (!(error instanceof Refusal)) throw error;
  }
  const native = request(source);
  if (reference) {
    assert.equal(native.status, 0, native.stderr.toString());
    assert.equal(native.stdout.toString(), reference.tessera);
  } else {
    assert.equal(native.status, 13);
    assert.equal(native.stdout.length, 0);
  }
  checks += 2;
}
for (const source of [admitted[0], admitted[4],
  "(define (mosaic-main) (let () 18446744073709551616))"]) {
  const lowered = request(source);
  assert.equal(lowered.status, 0);
  const compiler = compilerEngine(root, host, "compare");
  let built;
  try { built = compiler.run(lowered.stdout); } finally { compiler.dispose(); }
  assert.equal(built.halt, 0);
  const program = path.join(root, "build", process.platform === "win32" ? "scheme-native-witness.exe" : "scheme-native-witness");
  fs.writeFileSync(program, built.output);
  if (process.platform !== "win32") fs.chmodSync(program, 0o755);
  const native = spawnSync(program, [], {input: Buffer.alloc(0)});
  assert.equal(native.status, 0);
  const web = W.instantiate(W.compile(lowered.stdout.toString())).run(Buffer.alloc(0));
  assert.equal(web.halt, 0);
  assert.equal(native.stdout.readBigUInt64LE(0), Buffer.from(web.output).readBigUInt64LE(0));
  checks += 5;
}
const nearLimit = " ".repeat((2 << 20) - Buffer.byteLength(admitted[1])) + admitted[1];
const nearReference = compileScheme(nearLimit);
const nearNative = request(nearLimit);
assert.equal(nearNative.status, 0, nearNative.stderr.toString());
assert.equal(nearNative.stdout.toString(), nearReference.tessera);
const overNative = request(" " + nearLimit);
assert.equal(overNative.status, 13);
assert.throws(() => compileScheme(" " + nearLimit), Refusal);
checks += 4;
const manyBindings = `(define (mosaic-main) (let (${Array.from({length: 119}, (_, i) => `(v${i} ${i})`).join(" ")}) v118))`;
const paddedBindings = " ".repeat((2 << 20) - Buffer.byteLength(manyBindings)) + manyBindings;
const manyReference = compileScheme(paddedBindings);
const manyNative = request(paddedBindings);
assert.equal(manyNative.status, 0, manyNative.stderr.toString());
assert.equal(manyNative.stdout.toString(), manyReference.tessera);
const manyMap = request(Buffer.concat([Buffer.from([1]), Buffer.from(paddedBindings)]));
assert.equal(manyMap.status, 0, manyMap.stderr.toString());
assert.deepEqual(JSON.parse(manyMap.stdout.toString()).entries,
  manyReference.lineMap.map(e => [e.generatedLine, e.sourceLine, e.sourceColumn]));
checks += 4;
const overLocalSource = `(define (mosaic-main) (let (${Array.from({length: 120}, (_, i) => `(v${i} ${i})`).join(" ")}) v119))`;
assert.throws(() => compileScheme(overLocalSource), Refusal);
const overLocalNative = request(overLocalSource);
assert.equal(overLocalNative.status, 13);
assert.equal(overLocalNative.stdout.length, 0);
checks += 3;
const refused = ["", "(define (mosaic-main) (let () (+ 1)))",
  "(define (mosaic-main) (let ((x 1) (x 2)) x))",
  "(define (mosaic-main) (let ((x y) (y 1)) x))",
  "(define (mosaic-main) (let () (if 1 2 3)))",
  "(define (mosaic-main) (let () (if (< 1 2) 3 (< 4 5))))",
  "(define (mosaic-main) (let () (/ 1 2)))",
  "(define (mosaic-main) (let () 42)) (define (other) 2)",
  "(define (mosaic-main) (let () café))",
  "(define (mosaic-main) (let () 42)) ; tail"];
for (const [index, source] of refused.entries()) {
  assert.throws(() => compileScheme(source), Refusal);
  const native = request(source);
  assert.equal(native.status, 13, native.stderr.toString());
  assert.equal(native.stdout.length, 0);
  const web = W.instantiate(webFrontend).run(Buffer.from(source));
  assert.equal(web.halt, 13);
  const diag = request(Buffer.concat([Buffer.from([2]), Buffer.from(source)]));
  assert.equal(diag.status, 0, diag.stderr.toString());
  const detail = JSON.parse(diag.stdout.toString());
  assert.equal(detail.schema, "mosaic.scheme-native-diagnostic.v1");
  assert.ok(detail.code > 0 && detail.line > 0 && detail.column > 0);
  if (index === 0) assert.deepEqual([detail.code, detail.line, detail.column], [4, 1, 1]);
  if (index === 2) assert.deepEqual([detail.code, detail.line, detail.column],
    [5, 1, source.indexOf("(x 2)") + 2]);
  if (index === 3) assert.deepEqual([detail.code, detail.line, detail.column],
    [6, 1, source.indexOf("(x y)") + 4]);
  if (index === 8) assert.deepEqual([detail.code, detail.line, detail.column],
    [2, 1, source.indexOf("é") + 1]);
  checks += 7;
}
const tooManyLocals = `(define (mosaic-main) (let () ${"(+ 1 ".repeat(60)}1${")".repeat(60)}))`;
assert.throws(() => compileScheme(tooManyLocals), Refusal);
const limited = request(tooManyLocals);
assert.equal(limited.status, 13);
const limitedDiag = request(Buffer.concat([Buffer.from([2]), Buffer.from(tooManyLocals)]));
assert.equal(limitedDiag.status, 0);
const limitedLocation = JSON.parse(limitedDiag.stdout.toString());
assert.equal(limitedLocation.code, 8);
assert.equal(tooManyLocals[limitedLocation.column - 1], "+");
checks += 5;
// A final valid request must recover from the preceding refusals.
assert.equal(request(admitted[0]).status, 0);
console.log(`RESULT PASS ${checks} Native Scheme frontend checks on ${process.platform}, ${request.requests} reused requests`);
