// Tessera-authored COMP20C frontend against the existing bounded Node adapter.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {compileCobol, Refusal} from "../polyglot/cobol/compile.mjs";
import {compilerEngine, nativeHostTarget} from "../tools/compiler-engine.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const host = nativeHostTarget();
if (!host) throw new Error("Native COBOL frontend needs Windows or Linux");
const W = createRequire(import.meta.url)(path.join(root, "wasm/sh2-wasm-f64-strict.js"));
const sourceBytes = fs.readFileSync(path.join(root, "native/cobol_frontend.hlir"));
const engine = compilerEngine(root, host, "compare");
let frontendBytes;
try {
  const compiled = engine.run(sourceBytes);
  assert.equal(compiled.halt, 0);
  frontendBytes = Buffer.from(compiled.output);
} finally { engine.dispose(); }
const frontend = path.join(root, "build", process.platform === "win32" ? "cobol-native-frontend.exe" : "cobol-native-frontend");
fs.mkdirSync(path.dirname(frontend), {recursive: true});
fs.writeFileSync(frontend, frontendBytes);
if (process.platform !== "win32") fs.chmodSync(frontend, 0o755);
const webFrontend = W.compile(sourceBytes.toString("ascii"));
const fixture = fs.readFileSync(path.join(root, "polyglot/cobol/examples/r025.cob"), "ascii");
const variant = (x, y, adds = "ADD Y TO X.", display = "X") =>
  fixture.replace("VALUE 40.", `VALUE ${x}.`).replace("VALUE 6.", `VALUE ${y}.`)
    .replace("ADD Y TO X.", adds).replace("DISPLAY X.", `DISPLAY ${display}.`);
const admitted = [fixture, variant(0, 0), variant(18446744073709551615n, 1),
  variant(3, 4, "ADD Y TO X.\nADD X TO Y.", "Y"),
  variant(1, 2, "ADD X TO X.\nADD Y TO X."),
  fixture.replaceAll("\n", "\r\n").replaceAll("ADD", "add").replaceAll("TO", "to"),
  fixture.replace("01 X", "01 Z-7").replace("TO X.", "TO Z-7.").replace("DISPLAY X.", "DISPLAY Z-7."),
  fixture.replace("VALUE 40.", "VALUE " + "9".repeat(256) + "."),
  fixture.replace("9(4)", "9(0004)")];
let checks = 1;
for (const source of admitted) {
  const reference = compileCobol(source);
  const native = spawnSync(frontend, [], {input: source});
  assert.equal(native.status, 0, native.stderr.toString());
  assert.equal(native.stdout.toString(), reference.tessera);
  const web = W.instantiate(webFrontend).run(Buffer.from(source));
  assert.equal(web.halt, 0);
  assert.equal(Buffer.from(web.output).toString(), reference.tessera);
  const entries = reference.lineMap.map(e => [e.generatedLine, e.sourceLine, e.sourceColumn]);
  const mapped = Buffer.concat([Buffer.from([1]), Buffer.from(source)]);
  const nativeMap = spawnSync(frontend, [], {input: mapped});
  assert.equal(nativeMap.status, 0);
  assert.deepEqual(JSON.parse(nativeMap.stdout.toString()).entries, entries);
  const webMap = W.instantiate(webFrontend).run(mapped);
  assert.equal(webMap.halt, 0);
  assert.deepEqual(JSON.parse(Buffer.from(webMap.output).toString()).entries, entries);
  checks += 8;
}
const largeCases = [
  fixture.replace("01 Y PIC 9(4) VALUE 6.",
    "01 Y PIC 9(4) VALUE 6.\n" +
    Array.from({length: 118}, (_, i) => `01 EXTRA-${i} PIC 9(18) VALUE ${i}.`).join("\n")),
  fixture.replace("ADD Y TO X.", "ADD Y TO X.\n".repeat(8192).trimEnd()),
  fixture + " ".repeat((1 << 20) - Buffer.byteLength(fixture)),
];
for (const source of largeCases) {
  const reference = compileCobol(source);
  const native = spawnSync(frontend, [], {input: source, maxBuffer: 1 << 22});
  assert.equal(native.status, 0, native.stderr.toString());
  assert.equal(native.stdout.toString(), reference.tessera);
  checks += 2;
}
const refused = ["", fixture.replace("STOP RUN.", ""), fixture.replace("ADD Y TO X.", "SUBTRACT Y FROM X."),
  fixture.replace("ADD Y TO X.", "ADD Z TO X."), fixture.replace("01 Y", "01 X"),
  fixture.replace("9(4)", "9(0)"), fixture + "DISPLAY X.\n", fixture.replace("DISPLAY X.", "DISPLAY Z."),
  fixture.replace(/PROGRAM-ID\.\s+\S+/, "PROGRAM-ID. 7SAMPLE."),
  fixture.replace("VALUE 40.", "VALUE " + "9".repeat(257) + "."), "é" + fixture,
  fixture + " ".repeat((1 << 20) + 1 - Buffer.byteLength(fixture)),
  largeCases[0].replace("01 EXTRA-117", "01 EXTRA-118\n01 EXTRA-117"),
  largeCases[1].replace("STOP RUN.", "ADD Y TO X.\nSTOP RUN.")];
for (const source of refused) {
  let reference;
  try { compileCobol(source); } catch (error) { reference = error; }
  assert.ok(reference instanceof Refusal, source);
  const native = spawnSync(frontend, [], {input: source});
  assert.equal(native.status, 13, native.stderr.toString());
  assert.equal(native.stdout.length, 0);
  const web = W.instantiate(webFrontend).run(Buffer.from(source));
  assert.equal(web.halt, 13);
  const diagnostic = Buffer.concat([Buffer.from([2]), Buffer.from(source)]);
  const nativeDiagnostic = spawnSync(frontend, [], {input: diagnostic});
  assert.equal(nativeDiagnostic.status, 0);
  const parsed = JSON.parse(nativeDiagnostic.stdout.toString());
  assert.deepEqual([parsed.line, parsed.column], [reference.line, reference.column]);
  const webDiagnostic = W.instantiate(webFrontend).run(diagnostic);
  assert.equal(webDiagnostic.halt, 0);
  assert.deepEqual(JSON.parse(Buffer.from(webDiagnostic.output).toString()), parsed);
  checks += 8;
}
for (const source of [fixture, variant(5, 13, "ADD X TO Y.", "Y")]) {
  const lowered = spawnSync(frontend, [], {input: source});
  assert.equal(lowered.status, 0);
  const compiler = compilerEngine(root, host, "compare");
  let built;
  try { built = compiler.run(lowered.stdout); } finally { compiler.dispose(); }
  assert.equal(built.halt, 0);
  const program = path.join(root, "build", process.platform === "win32" ? "cobol-native-witness.exe" : "cobol-native-witness");
  fs.writeFileSync(program, built.output);
  if (process.platform !== "win32") fs.chmodSync(program, 0o755);
  const reference = spawnSync(process.platform === "win32" ? "python" : "python3",
    [path.join(root, "polyglot/cobol/reference.py")], {input: source, encoding: "utf8"});
  assert.equal(reference.status, 0, reference.stderr);
  const native = spawnSync(program, [], {input: Buffer.alloc(0)});
  assert.equal(native.status, 0);
  assert.equal(native.stdout.readBigUInt64LE(0), BigInt(reference.stdout.trim()));
  const web = W.instantiate(W.compile(lowered.stdout.toString())).run(Buffer.alloc(0));
  assert.equal(web.halt, 0);
  assert.equal(Buffer.from(web.output).readBigUInt64LE(0), BigInt(reference.stdout.trim()));
  checks += 7;
}
console.log(`RESULT PASS ${checks} Native COBOL frontend checks on ${process.platform}`);
