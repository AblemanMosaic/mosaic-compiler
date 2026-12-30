// Compare the Tessera-authored Forth frontend with the bounded Node adapter.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {compileForth, Refusal} from "../polyglot/forth/compile.mjs";
import {compilerEngine, nativeHostTarget} from "../tools/compiler-engine.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const host = nativeHostTarget();
if (!host) throw new Error("Native Forth frontend needs Windows or Linux");
const W = createRequire(import.meta.url)(path.join(root, "wasm/sh2-wasm-f64-strict.js"));
const frontendSource = fs.readFileSync(path.join(root, "native/forth_frontend.hlir"));
const engine = compilerEngine(root, host, "compare");
let frontendBytes;
try {
  const compiled = engine.run(frontendSource);
  assert.equal(compiled.halt, 0);
  frontendBytes = Buffer.from(compiled.output);
} finally { engine.dispose(); }
const frontend = path.join(root, "build", process.platform === "win32" ? "forth-native-frontend.exe" : "forth-native-frontend");
fs.mkdirSync(path.dirname(frontend), {recursive: true});
fs.writeFileSync(frontend, frontendBytes);
if (process.platform !== "win32") fs.chmodSync(frontend, 0o755);
const wasmFrontend = W.compile(frontendSource.toString("ascii"));

const admitted = [
  "5 DUP * 17 +", "0", "18446744073709551615 1 +", "0 1 -",
  "2 3 SWAP -", "7 9 * 5 +", "2 3 4 + *", "99 DUP SWAP -",
  "18446744073709551616", "1 2 SWAP 3 * +", "2 3 OVER * +",
  "4 5 6 ROT - +", "18446744073709551615 2 3 ROT OVER + * +",
  "\t5\r\ndup\t* 17 +\n", "0".repeat(255) + "7",
  "1 " + "DUP ".repeat(119) + "+ ".repeat(119),
  "1 1 SWAP + " + "DUP + ".repeat(4094),
];
let checks = 1;
for (const source of admitted) {
  const expectedCase = compileForth(source);
  const expected = expectedCase.tessera;
  const native = spawnSync(frontend, [], {input: source});
  if (native.error) throw native.error;
  assert.equal(native.status, 0, native.stderr.toString());
  assert.equal(native.stdout.toString(), expected);
  const web = W.instantiate(wasmFrontend).run(Buffer.from(source));
  assert.equal(web.halt, 0);
  assert.equal(Buffer.from(web.output).toString(), expected);
  checks += 4;
  const mappedInput = Buffer.concat([Buffer.from([1]), Buffer.from(source)]);
  const expectedEntries = expectedCase.lineMap.map(e => [e.generatedLine, e.sourceLine, e.sourceColumn]);
  const nativeMap = spawnSync(frontend, [], {input: mappedInput});
  assert.equal(nativeMap.status, 0);
  assert.deepEqual(JSON.parse(nativeMap.stdout.toString()).entries, expectedEntries);
  const webMap = W.instantiate(wasmFrontend).run(mappedInput);
  assert.equal(webMap.halt, 0);
  assert.deepEqual(JSON.parse(Buffer.from(webMap.output).toString()).entries, expectedEntries);
  checks += 4;
}
let seed = 20261229;
const pick = limit => ((seed = (1664525 * seed + 1013904223) >>> 0) % limit);
for (let caseIndex = 0; caseIndex < 64; caseIndex++) {
  const tokens = [String(pick(100))];
  let depth = 1;
  for (let step = 0; step < 15; step++) {
    const options = ["7", "18446744073709551615", "DUP"];
    if (depth >= 2) options.push("OVER", "SWAP", "+", "-", "*");
    if (depth >= 3) options.push("ROT");
    const token = options[pick(options.length)];
    tokens.push(pick(2) && /^[A-Z]+$/.test(token) ? token.toLowerCase() : token);
    if (/^(7|18446744073709551615|DUP|dup|OVER|over)$/.test(token)) depth++;
    if (["+", "-", "*"].includes(token)) depth--;
  }
  while (depth > 1) { tokens.push("+"); depth--; }
  const source = tokens.join(caseIndex % 2 ? "\n " : "\t");
  const expected = compileForth(source).tessera;
  const native = spawnSync(frontend, [], {input: source});
  assert.equal(native.status, 0, native.stderr.toString());
  assert.equal(native.stdout.toString(), expected);
  checks += 2;
}
const mixedWords = ["0", "0001", "18446744073709551615", "DUP", "swap", "OVER", "rot", "+", "-", "*", "BAD", "1x"];
const gaps = [" ", "\t", "\n", "\r\n", "\v", "\f"];
for (let caseIndex = 0; caseIndex < 64; caseIndex++) {
  const source = Array.from({length: 1 + pick(20)}, () => mixedWords[pick(mixedWords.length)])
    .join(gaps[pick(gaps.length)]);
  let reference;
  try { reference = compileForth(source); } catch (error) { reference = error; }
  const native = spawnSync(frontend, [], {input: source});
  if (reference instanceof Refusal) {
    assert.equal(native.status, 13);
    const diagnostic = spawnSync(frontend, [],
      {input: Buffer.concat([Buffer.from([2]), Buffer.from(source)])});
    assert.equal(diagnostic.status, 0);
    const parsed = JSON.parse(diagnostic.stdout.toString());
    assert.deepEqual([parsed.line, parsed.column], [reference.line, reference.column]);
    checks += 3;
  } else {
    assert.equal(native.status, 0);
    assert.equal(native.stdout.toString(), reference.tessera);
    checks += 2;
  }
}
for (const source of ["2 3 SWAP -", "4 5 6 ROT - +", "18446744073709551615 1 +"]) {
  const lowered = spawnSync(frontend, [], {input: source});
  assert.equal(lowered.status, 0);
  const compiler = compilerEngine(root, host, "compare");
  let built;
  try { built = compiler.run(lowered.stdout); } finally { compiler.dispose(); }
  assert.equal(built.halt, 0);
  const program = path.join(root, "build", process.platform === "win32" ? "forth-native-witness.exe" : "forth-native-witness");
  fs.writeFileSync(program, built.output);
  if (process.platform !== "win32") fs.chmodSync(program, 0o755);
  const reference = spawnSync(process.platform === "win32" ? "python" : "python3",
    [path.join(root, "polyglot/forth/reference.py")], {input: source, encoding: "utf8"});
  assert.equal(reference.status, 0, reference.stderr);
  const native = spawnSync(program, [], {input: Buffer.alloc(0)});
  assert.equal(native.status, 0);
  assert.equal(native.stdout.readBigUInt64LE(0), BigInt(reference.stdout.trim()));
  const web = W.instantiate(W.compile(lowered.stdout.toString())).run(Buffer.alloc(0));
  assert.equal(web.halt, 0);
  assert.equal(Buffer.from(web.output).readBigUInt64LE(0), BigInt(reference.stdout.trim()));
  checks += 7;
}
const nearSourceLimit = " ".repeat((1 << 20) - 1) + "7";
const nearExpected = compileForth(nearSourceLimit);
const nearNative = spawnSync(frontend, [], {input: nearSourceLimit});
assert.equal(nearNative.status, 0);
assert.equal(nearNative.stdout.toString(), nearExpected.tessera);
const nearWeb = W.instantiate(wasmFrontend).run(Buffer.from(nearSourceLimit));
assert.equal(nearWeb.halt, 0);
assert.equal(Buffer.from(nearWeb.output).toString(), nearExpected.tessera);
checks += 4;
for (const source of ["", "1 2", "DUP", "1 +", "1 2 ROT", "1 OVER", "1 2 3 ROT",
  "1 2 + +", "1 2 3 SWAP", "5 UNKNOWN", "1 ".repeat(121), "1".repeat(257), "é",
  "1 1 SWAP + " + "DUP + ".repeat(4094) + "SWAP", nearSourceLimit + " "]) {
  let reference;
  try { compileForth(source); } catch (error) { reference = error; }
  assert.ok(reference instanceof Refusal);
  const native = spawnSync(frontend, [], {input: source});
  assert.equal(native.status, 13);
  assert.equal(native.stdout.length, 0);
  const web = W.instantiate(wasmFrontend).run(Buffer.from(source));
  assert.equal(web.halt, 13);
  assert.equal(Buffer.from(web.output).length, 0);
  checks += 5;
  const diagnosticInput = Buffer.concat([Buffer.from([2]), Buffer.from(source)]);
  const nativeDiagnostic = spawnSync(frontend, [], {input: diagnosticInput});
  assert.equal(nativeDiagnostic.status, 0);
  const parsed = JSON.parse(nativeDiagnostic.stdout.toString());
  assert.deepEqual([parsed.line, parsed.column], [reference.line, reference.column]);
  const webDiagnostic = W.instantiate(wasmFrontend).run(diagnosticInput);
  assert.equal(webDiagnostic.halt, 0);
  assert.deepEqual(JSON.parse(Buffer.from(webDiagnostic.output).toString()), parsed);
  checks += 4;
}
console.log(`RESULT PASS ${checks} Native Forth frontend checks on ${process.platform}`);
