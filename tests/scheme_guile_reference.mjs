// Independent Guile comparison for defined R025-style Scheme source cases.
// Run on Linux with Guile 3.0.9: node tests/scheme_guile_reference.mjs
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {runScheme} from "../polyglot/scheme/compile.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const guileExecutable = process.env.MOSAIC_GUILE || "guile";
const buildScript = path.join(root, "native/build-scheme.sh");
const work = path.join(root, "build/scheme-guile-reference");
fs.mkdirSync(work, {recursive: true});
const version = spawnSync(guileExecutable, ["--version"], {encoding: "utf8"});
if (version.error || version.status !== 0 || !version.stdout.includes("3.0.9"))
  throw new Error("Guile 3.0.9 is required for this reference comparison");
const fixture = fs.readFileSync(path.join(root, "polyglot/scheme/examples/r025.scm"), "utf8");
const sources = [
  fixture,
  "(define (mosaic-main) (let ((x 18446744073709551615)) (+ x 1)))",
  "(define (mosaic-main) (let ((x 0)) (- x 1)))",
  "(define (mosaic-main) (let ((x 18446744073709551615)) (* x 2)))",
  "(define (mosaic-main) (let ((x 7) (y (+ x 2))) (* y 5)))",
  "(define (mosaic-main) (let ((x 6)) (if (> x 4) (+ x 3) (- x 2))))",
  "(define (mosaic-main) (let ((x 6)) (if (< x 4) (+ x 3) (- x 2))))",
];
const prelude = `
(define original-add +)
(define original-sub -)
(define original-mul *)
(define u64-modulus 18446744073709551616)
(define (+ a b) (modulo (original-add a b) u64-modulus))
(define (- a b) (modulo (original-sub a b) u64-modulus))
(define (* a b) (modulo (original-mul a b) u64-modulus))
`;
for (const [index, source] of sources.entries()) {
  // R025 let bindings are sequential; Guile's let* expresses that declared profile rule.
  const adapted = source.replace(/\(let\s+\(/, "(let* (");
  assert.notEqual(adapted, source, `case ${index} has a let form`);
  const guile = spawnSync(guileExecutable, ["--no-auto-compile", "-c", prelude + adapted + "\n(display (mosaic-main))\n"],
    {encoding: "utf8", maxBuffer: 1 << 20});
  if (guile.error) throw guile.error;
  assert.equal(guile.status, 0, `Guile case ${index}: ${guile.stderr}`);
  assert.equal(runScheme(source).value, guile.stdout.trim(), `Scheme case ${index}`);
  const sourceFile = path.join(work, `case-${index}.scm`);
  const program = path.join(work, `case-${index}.elf`);
  fs.writeFileSync(sourceFile, source);
  const built = spawnSync("bash", [buildScript, sourceFile, program],
    {cwd: root, encoding: "utf8", maxBuffer: 1 << 20});
  if (built.error) throw built.error;
  assert.equal(built.status, 0, `Native Scheme build ${index}: ${built.stderr}`);
  const native = spawnSync(program, [], {input: Buffer.alloc(0), maxBuffer: 1 << 20});
  if (native.error) throw native.error;
  assert.equal(native.status, 0, `Native Scheme run ${index}: ${native.stderr}`);
  assert.equal(native.stdout.length, 8, `Native Scheme output ${index}`);
  assert.equal(native.stdout.readBigUInt64LE(0).toString(), guile.stdout.trim(),
    `Native Scheme versus Guile case ${index}`);
}
console.log(`RESULT PASS ${sources.length} Guile 3.0.9 comparisons with Hosted and Native Scheme results`);
