// Tessera-authored bounded BASIC to Scheme stage against the retained adapter.
import {compareFrontend} from "./fixtures/native_frontend_reuse.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {compileBasic, parseBasic, Refusal} from "../polyglot/basic/compile.mjs";
import {compileScheme} from "../polyglot/scheme/compile.mjs";
import {compilerEngine, nativeHostTarget} from "../tools/compiler-engine.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const host = nativeHostTarget();
if (!host) throw new Error("Native BASIC stage needs Windows or Linux");
const W = createRequire(import.meta.url)(path.join(root, "wasm/sh2-wasm-f64-strict.js"));
const engine = compilerEngine(root, host, "compare");
const frontendSource = fs.readFileSync(path.join(root, "native/basic_frontend.hlir"));
let frontendBytes;
try {
  const built = engine.run(frontendSource);
  assert.equal(built.halt, 0);
  frontendBytes = Buffer.from(built.output);
} finally { engine.dispose(); }
const frontend = path.join(root, "build", process.platform === "win32" ? "basic-native-frontend.exe" : "basic-native-frontend");
fs.mkdirSync(path.dirname(frontend), {recursive: true});
fs.writeFileSync(frontend, frontendBytes);
if (process.platform !== "win32") fs.chmodSync(frontend, 0o755);
const request = compareFrontend("basic_frontend", frontend);
const webFrontend = W.compile(frontendSource.toString("ascii"));
const fixture = fs.readFileSync(path.join(root, "polyglot/basic/examples/r025.bas"), "ascii");
const admitted = [fixture, "10 RESULT 2 + 3 * 4\n", "10 RESULT (2 + 3) * 4\n",
  "10 rem ignored\n20 let X = 6\n30 ReSuLt x * 7\n",
  "10 LET A = 7\n20 LET B = A + 2\n30 RESULT B * 5\n",
  "10 LET X = 18446744073709551615\n20 RESULT X + 1\n",
  "10 RESULT 0 - 1\n", "10 RESULT 18446744073709551616\n",
  "10 RESULT 2 - 3 - 4\n", "10 RESULT 2 * 3 + 4 * 5\n",
  "10 RESULT 1 + 2 * 3 - 4\n", "10 RESULT (1 + 2) * (3 + 4)\n",
  "10 LET X = 5\n20 RESULT (x * 2 + 7) - x\n",
  "0001 LeT A_B = 2\r\n0002 ReSuLt (a_b + 4) * 3\r\n",
  "10 RESULT 7\n" + " ".repeat((1 << 20) - "10 RESULT 7\n".length),
  "10 RESULT " + "(".repeat(64) + "1" + ")".repeat(64) + "\n"];
let seed = 20261229;
const pick = size => ((seed = (1664525 * seed + 1013904223) >>> 0) % size);
const expression = depth => depth === 0 || pick(4) === 0 ? ["x", "0", "7", "18446744073709551616"][pick(4)] :
  `(${expression(depth - 1)} ${["+", "-", "*"][pick(3)]} ${expression(depth - 1)})`;
for (let i = 0; i < 20; i++) admitted.push(`10 LET X = ${i}\n20 RESULT ${expression(3)}\n`);
const basicAtom = names => ["0", "1", "18446744073709551616", ...names][pick(3 + names.length)];
const basicExpr = (depth, names) => {
  if (depth === 0 || pick(4) === 0) return basicAtom(names);
  const operator = ["+", "-", "*"][pick(3)];
  return `(${basicExpr(depth - 1, names)} ${operator} ${basicExpr(depth - 1, names)})`;
};
for (let i = 0; i < 64; i++) {
  const names = [];
  const rows = ["", "10 rEm generated"];
  const bindingCount = 1 + pick(4);
  for (let j = 0; j < bindingCount; j++) {
    const name = String.fromCharCode(65 + j);
    rows.push(`${(j + 2) * 10} ${j % 2 ? "let" : "LET"}\t${name} = ${basicExpr(2, names)}`);
    names.push(name.toLowerCase());
  }
  rows.push(`${(bindingCount + 2) * 10} ReSuLt ${basicExpr(3, names)}`);
  rows.push(`${(bindingCount + 3) * 10} REM trailing comment`, "");
  admitted.push(rows.join(i % 2 ? "\n" : "\r\n"));
}
let checks = 1;
for (const source of admitted) {
  const reference = parseBasic(source);
  const native = request(source);
  assert.equal(native.status, 0, native.stderr.toString());
  assert.equal(native.stdout.toString(), reference.scheme);
  const web = W.instantiate(webFrontend).run(Buffer.from(source));
  assert.equal(web.halt, 0);
  assert.equal(Buffer.from(web.output).toString(), reference.scheme);
  const mapped = Buffer.concat([Buffer.from([1]), Buffer.from(source)]);
  const mapRun = request(mapped);
  assert.equal(mapRun.status, 0);
  const mapRecord = JSON.parse(mapRun.stdout.toString());
  const origins = new Map(mapRecord.entries
    .map(([column, line, sourceColumn]) => [column, [line, sourceColumn]]));
  for (const [schemeColumn, sourceOffset] of mapRecord.expressions) {
    assert.ok(sourceOffset > 0 && sourceOffset <= source.length);
    const generated = reference.scheme[schemeColumn - 1];
    if (["+", "-", "*"].includes(generated)) assert.equal(source[sourceOffset - 1], generated);
  }
  const lowered = compileScheme(reference.scheme);
  const expectedLocations = compileBasic(source).lineMap.map(e => [e.sourceLine, e.sourceColumn]);
  assert.deepEqual(lowered.lineMap.map(e => origins.get(e.sourceColumn)), expectedLocations);
  checks += 6;
}
// The BASIC parser groups left-to-right without using a parser frame per
// addition. Emit the entire expression so Scheme can report its own limit.
for (const n of [127, 128, 2045, 2046, 4095]) {
  const source = "10 RESULT " + "1 + ".repeat(n) + "1\n";
  const expected = parseBasic(source).scheme;
  const input = Buffer.from(source);
  for (const bytes of [input, Buffer.concat([Buffer.from([1]), input])]) {
    const native = request(bytes);
    assert.equal(native.status, 0, "BASIC chain " + n);
    const web = W.instantiate(webFrontend).run(bytes);
    assert.equal(web.halt, 0);
    assert.deepEqual(native.stdout, Buffer.from(web.output));
    if (bytes === input) assert.equal(native.stdout.toString(), expected);
    else {
      const {expressions} = JSON.parse(native.stdout);
      // For each operator the Scheme pair and "+" point to the same BASIC "+".
      const offsets = [];
      for (let i = n - 1; i >= 0; i--) offsets.push(13 + 4 * i, 13 + 4 * i);
      offsets.push(11);
      for (let i = 0; i < n; i++) offsets.push(15 + 4 * i, 13 + 4 * i);
      const start = expected.indexOf("(+");
      const tokens = [...expected.slice(start, -2).matchAll(/\S/g)];
      assert.deepEqual(expressions, tokens.map((m, i) => [start + m.index + 1, offsets[i]]));
    }
    checks += 4;
  }
}
const refused = ["RESULT 1\n", "10 RESULT 1\n20 RESULT 2\n",
  "20 RESULT 1\n10 REM old\n", "10 LET X = 1\n20 LET x = 2\n30 RESULT X\n",
  "10 RESULT Y\n", "10 LET X = Y\n20 LET Y = 1\n30 RESULT X\n",
  "10 RESULT 6 / 2\n", "10 RESULT 1 REM ignored\n", "10 RESULT -1\n",
  "10 RESULT café\n", "10 REM only comment\n", "10 RESULT (1 + 2\n",
  "10 RESULT " + "(".repeat(65) + "1" + ")".repeat(65) + "\n"];
const locations = [[5, 1, 1], [5, 2, 4], [8, 2, 1], [6, 2, 8],
  [7, 1, 11], [7, 1, 12], [4, 1, 13], [5, 1, 13], [5, 1, 11],
  [2, 1, 14], [9, 2, 1], [5, 1, 17], [10, 1, 76]];
for (const [index, source] of refused.entries()) {
  assert.throws(() => compileBasic(source), Refusal);
  const native = request(source);
  assert.equal(native.status, 13, native.stderr.toString());
  assert.equal(native.stdout.length, 0);
  const diag = request(Buffer.concat([Buffer.from([2]), Buffer.from(source)]));
  assert.equal(diag.status, 0, diag.stderr.toString());
  const detail = JSON.parse(diag.stdout.toString());
  assert.equal(detail.schema, "mosaic.basic-native-diagnostic.v1");
  assert.deepEqual([detail.code, detail.line, detail.column], locations[index]);
  checks += 6;
}
for (let i = 0; i < 32; i++) {
  const source = [
    `10 LET A = ${i}\n20 LET a = ${i + 1}\n30 RESULT A\n`,
    `10 RESULT ${i} / 2\n`,
    `20 RESULT ${i}\n10 REM out of order\n`,
    `10 RESULT MISSING${i}\n`
  ][i % 4];
  assert.throws(() => compileBasic(source), Refusal);
  const native = request(source);
  assert.equal(native.status, 13, `generated refusal ${i}: ${native.stderr.toString()}`);
  assert.equal(native.stdout.length, 0);
  const diag = request(Buffer.concat([Buffer.from([2]), Buffer.from(source)]));
  assert.equal(diag.status, 0, `generated diagnostic ${i}: ${diag.stderr.toString()}`);
  const record = JSON.parse(diag.stdout.toString());
  assert.equal(record.schema, "mosaic.basic-native-diagnostic.v1");
  assert.ok(record.code > 0 && record.line > 0 && record.column > 0);
  checks += 6;
}
const oversized = "10 RESULT 7\n" + " ".repeat(1 << 20);
assert.throws(() => compileBasic(oversized), Refusal);
const oversizedNative = request(oversized);
assert.equal(oversizedNative.status, 2);
assert.equal(oversizedNative.stdout.length, 0);
checks += 3;
// A final valid request must recover from the preceding refusals.
assert.equal(request(admitted[0]).status, 0);
console.log(`RESULT PASS ${checks} Native BASIC stage checks on ${process.platform}, ${request.requests} reused requests`);
