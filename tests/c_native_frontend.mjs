// Canonical restricted C view through Tessera-authored C and Calima stages.
import {booleanEquality, deepEquality} from "./fixtures/profile-conditions.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import * as Calima from "../calima/calima.mjs";
import {compilerEngine, nativeHostTarget} from "../tools/compiler-engine.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);
const P = require("../polyglot/profiles/core.cjs");
const W = require("../wasm/sh2-wasm-f64-strict.js");
const host = nativeHostTarget();
if (!host) throw new Error("Native C profile pilot needs Windows or Linux");
const build = (target, source) => {
  const engine = compilerEngine(root, target, "compare");
  try { return engine.run(Buffer.from(source)); }
  finally { engine.dispose(); }
};
const frontend = fs.readFileSync(path.join(root, "native/c_profile_frontend.hlir"));
const calimaFrontend = fs.readFileSync(path.join(root, "native/calima_pilot.hlir"));
const frontBuild = build(host, frontend);
const calimaBuild = build(host, calimaFrontend);
assert.equal(frontBuild.halt, 0);
assert.equal(calimaBuild.halt, 0);
const ext = process.platform === "win32" ? ".exe" : "";
const dir = path.join(root, "build/native-c-pilot", process.platform);
fs.mkdirSync(dir, {recursive: true});
const frontExe = path.join(dir, "frontend" + ext);
const calimaExe = path.join(dir, "calima" + ext);
fs.writeFileSync(frontExe, frontBuild.output);
fs.writeFileSync(calimaExe, calimaBuild.output);
if (process.platform !== "win32") {
  fs.chmodSync(frontExe, 0o755);
  fs.chmodSync(calimaExe, 0o755);
}
const webBuild = W.compile(frontend.toString("ascii"));
const wasmBuild = build("wasm", Buffer.concat([Buffer.from("(target wasm)\n"), frontend]));
assert.equal(wasmBuild.halt, 0);
assert.deepEqual(Buffer.from(wasmBuild.output), Buffer.from(webBuild.bytes));
let checks = 4;
const wideParams = Array.from({length: 12}, (_, i) => `a${i}`);
const wideSource = `function arity(${wideParams.map(n => `${n}: u64`).join(", ")}) -> u64:\n` +
  "    effects none\n    return a0\n";
const zeroSource = "function arity() -> u64:\n    effects none\n    return 0\n";
const cases = [
  [-4, ["2", "3"]], [-4, ["2", "-3"]],
  [0, ["10"]], [1, ["9007199254740993"]], [2, ["-17"]], [3, ["2"]],
  [4, ["21"]], [5, ["42", "7"]], [6, ["5", "3"]], [7, ["2"]],
  [8, ["-1"]], [8, ["0"]], [4, ["21"], 48],
  [-1, Array.from({length: 12}, (_, i) => String(i))], [-2, []],
  [-3, ["2", "3"]], [-3, ["2", "-3"]],
];
const cReference = (source, profile, count) => {
  const type = profile.type === "i32" ? "int32_t" : "uint64_t";
  const checked = (name) =>
    `static ${type} mosaic_${name}(${type} a, ${type} b) { ${type} r; ` +
    `if (__builtin_${name}_overflow(a, b, &r)) abort(); return r; }`;
  const helpers = [checked("add"), checked("sub"), checked("mul"),
    `static ${type} mosaic_div(${type} a, ${type} b) { ` +
    `if (b == 0${profile.type === "i32" ? " || (a == INT32_MIN && b == -1)" : ""}) abort(); return a / b; }`,
    "static void mosaic_require(int ok) { if (!ok) abort(); }"];
  if (profile.type === "i32") helpers.push(
    "static int32_t mosaic_neg(int32_t a) { int32_t r; if (__builtin_sub_overflow(0, a, &r)) abort(); return r; }");
  const parser = profile.type === "i32" ? "strtoll" : "strtoull";
  const argumentsSource = Array.from({length: count}, (_, i) =>
    `(${type})${parser}(argv[${i + 1}], NULL, 10)`).join(", ");
  const format = profile.type === "i32" ? "PRId32" : "PRIu64";
  return `#include <stdint.h>\n#include <inttypes.h>\n#include <stdlib.h>\n#include <stdio.h>\n` +
    `${helpers.join("\n")}\n${source}\nint main(int argc, char **argv) {\n` +
    ` if (argc != ${count + 1}) return 2;\n` +
    ` printf("%" ${format} "\\n", ${profile.name}(${argumentsSource}));\n return 0;\n}\n`;
};
for (const [index, args, depth = 0] of cases) {
  const base = P.parse(index === -1 ? wideSource : index === -2 ? zeroSource :
    index === -3 ? booleanEquality : index === -4 ? deepEquality :
    P.SAMPLES[index].src, "Calima");
  const projected = P.project(base, "C");
  const source = depth ? projected.replace("mosaic_mul(x, 2)",
    "mosaic_neg(".repeat(depth) + "x" + ")".repeat(depth)) : projected;
  const parsed = P.parse(source, "C");
  const canonical = P.project(parsed, "Calima");
  if (!depth) assert.equal(P.canonical(parsed), P.canonical(base));
  const calima = P.project(parsed, "Calima");
  const ast = Calima.check(Calima.parse(calima));
  const retained = {program: parsed, calima, ast,
    tessera: Calima.toTesseraWithMap(ast).tessera};
  assert.equal(retained.calima, canonical);
  const native = spawnSync(frontExe, [], {input: source});
  assert.equal(native.status, 0);
  assert.equal(native.stdout.toString(), canonical);
  const web = W.instantiate(webBuild).run(Buffer.from(source));
  assert.equal(web.halt, 0);
  assert.equal(Buffer.from(web.output).toString(), canonical);
  const lowered = spawnSync(calimaExe, [], {input: native.stdout});
  assert.equal(lowered.status, 0);
  assert.equal(lowered.stdout.toString(), retained.tessera);
  const product = build(host, lowered.stdout);
  assert.equal(product.halt, 0);
  const file = path.join(dir, "product" + ext);
  fs.writeFileSync(file, product.output);
  if (process.platform !== "win32") fs.chmodSync(file, 0o755);
  const input = Buffer.from(Calima.inputOf(retained.ast, args).input);
  const executed = spawnSync(file, [], {input});
  assert.equal(executed.status, 0);
  assert.equal(executed.stdout.length, 8);
  const actual = retained.program.type === "i32" ?
    executed.stdout.readBigInt64LE(0) : executed.stdout.readBigUInt64LE(0);
  assert.equal(actual.toString(), P.execute(retained.program, args).value);
  const referenceSource = path.join(dir, `reference-${index}.c`);
  const referenceFile = path.join(dir, `reference-${index}${ext}`);
  fs.writeFileSync(referenceSource, cReference(source, parsed, args.length));
  const compiledReference = spawnSync("gcc", ["-std=c11", "-O2", referenceSource,
    "-o", referenceFile], {cwd: root, maxBuffer: 1 << 20});
  assert.equal(compiledReference.status, 0, compiledReference.stderr.toString());
  const outside = spawnSync(referenceFile, args);
  assert.equal(outside.status, 0, outside.stderr.toString());
  assert.equal(outside.stdout.toString().trim(), actual.toString());
  checks += 13;
}
const source = P.project(P.parse(P.SAMPLES[4].src, "Calima"), "C");
for (const changed of [source.replace("// @mosaic checked-integer.v0.1\n", ""),
  source.replace("mosaic_mul", "unadmitted"),
  source.replace("return mosaic_mul(x, 2);", "return mosaic_mul(x, 2)"),
  source.replace("int32_t", "int16_t")]) {
  const native = spawnSync(frontExe, [], {input: changed});
  const web = W.instantiate(webBuild).run(Buffer.from(changed));
  assert.equal(native.status, 13);
  assert.equal(native.stdout.length, 0);
  assert.equal(web.halt, 13);
  assert.equal(Buffer.from(web.output).length, 0);
  checks += 4;
}
const edge = P.project(P.parse(P.SAMPLES[8].src, "Calima"), "C");
const wide = P.project(P.parse(P.SAMPLES[1].src, "Calima"), "C");
for (const changed of [edge.replace("y == 0", "y == -0"),
  edge.replace("mosaic_add(x, 1)", "mosaic_add(-x, 1)"),
  wide.replace("18446744073709551615", "18446744-73709551615")]) {
  const native = spawnSync(frontExe, [], {input: changed});
  const web = W.instantiate(webBuild).run(Buffer.from(changed));
  assert.equal(native.status, 13);
  assert.equal(native.stdout.length, 0);
  assert.equal(web.halt, 13);
  assert.equal(Buffer.from(web.output).length, 0);
  checks += 4;
}
console.log(`RESULT PASS ${checks} Native C profile pilot checks on ${process.platform}`);
