// The release scripts use native compiler and frontend executables without Node.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import * as Calima from "../calima/calima.mjs";
import {compilerEngine, nativeHostTarget} from "../tools/compiler-engine.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const work = path.join(root, "build/native-calima-pipeline", process.platform);
fs.mkdirSync(work, {recursive: true});
const W = createRequire(import.meta.url)("../wasm/sh2-wasm-f64-strict.js");
const host = nativeHostTarget();
if (!host) throw new Error("native pipeline needs Windows or Linux");
const invoke = (source, output, mode = "native") => {
  const command = process.platform === "win32" ? "powershell.exe" : "bash";
  const args = process.platform === "win32" ?
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(root, "native/build-calima.ps1"),
      "-Source", source, "-Output", output, "-Mode", mode] :
    [path.join(root, "native/build-calima.sh"), source, output,
      ...(mode === "native" ? [] : ["--" + mode])];
  const result = spawnSync(command, args, {cwd: root, windowsHide: true, maxBuffer: 1 << 22});
  if (result.error) throw result.error;
  return result;
};
const input = Buffer.alloc(16);
input.writeBigUInt64LE(7n, 0);
input.writeBigUInt64LE(9n, 8);
let checks = 0;
const layoutText = "# leading\r\n\r\nfunction pilot_layout ( a :u64 ) -> u64 : # header\r\n" +
  "    effects   none # contract\r\n    var x: u64 = a + 1 # initializer\r\n" +
  "    return x # no final line ending";
const layoutSource = path.join(work, "layout.calima");
fs.writeFileSync(layoutSource, layoutText);
const layoutAst = Calima.parse(layoutText);
const layoutLowered = Calima.toTessera(layoutAst);
const layoutMap = {schema: "mosaic.calima-native-map.v1",
  lineMap: Calima.toTesseraWithMap(layoutAst).lineMap};
const layoutOutput = path.join(work, "layout" + (process.platform === "win32" ? ".exe" : ""));
const layoutMade = invoke(layoutSource, layoutOutput);
assert.equal(layoutMade.status, 0, layoutMade.stderr.toString());
const layoutEngine = compilerEngine(root, host, "hosted");
try { assert.deepEqual(fs.readFileSync(layoutOutput), Buffer.from(layoutEngine.run(Buffer.from(layoutLowered)).output)); }
finally { layoutEngine.dispose(); }
assert.deepEqual(JSON.parse(fs.readFileSync(layoutOutput + ".map.json", "utf8")), layoutMap);
const layoutInput = Buffer.alloc(8);
layoutInput.writeBigUInt64LE(7n);
const layoutRan = spawnSync(layoutOutput, [], {input: layoutInput});
assert.equal(layoutRan.status, 0);
assert.equal(layoutRan.stdout.readBigUInt64LE(0), 8n);
const layoutWasm = path.join(work, "layout.wasm");
const layoutWebMade = invoke(layoutSource, layoutWasm, "wasm");
assert.equal(layoutWebMade.status, 0, layoutWebMade.stderr.toString());
assert.deepEqual(fs.readFileSync(layoutWasm), Buffer.from(W.compile(layoutLowered).bytes));
assert.deepEqual(JSON.parse(fs.readFileSync(layoutWasm + ".map.json", "utf8")), layoutMap);
checks += 8;
const elseSpacingText = "function pilot_else_spacing() -> u64:\n    effects none\n" +
  "    if 1 > 0:\n        return 7\n    else  :\n        return 9\n";
const elseSpacingSource = path.join(work, "else-spacing.calima");
fs.writeFileSync(elseSpacingSource, elseSpacingText);
const elseSpacingLowered = Calima.toTessera(Calima.parse(elseSpacingText));
const elseSpacingOutput = path.join(work, "else-spacing" + (process.platform === "win32" ? ".exe" : ""));
const elseSpacingMade = invoke(elseSpacingSource, elseSpacingOutput);
assert.equal(elseSpacingMade.status, 0, elseSpacingMade.stderr.toString());
const elseSpacingEngine = compilerEngine(root, host, "hosted");
try { assert.deepEqual(fs.readFileSync(elseSpacingOutput), Buffer.from(elseSpacingEngine.run(Buffer.from(elseSpacingLowered)).output)); }
finally { elseSpacingEngine.dispose(); }
const elseSpacingRan = spawnSync(elseSpacingOutput);
assert.equal(elseSpacingRan.status, 0);
assert.equal(elseSpacingRan.stdout.readBigUInt64LE(0), 7n);
checks += 4;
const compactBooleanText = "function pilot_compact_boolean() -> u64:\n    effects none\n" +
  "    if true and(1 < 2):\n        if not-1.0 < 0.0:\n            return 9\n" +
  "        if false or-1.0 < 0.0:\n            return 7\n    return 0\n";
const compactBooleanSource = path.join(work, "compact-boolean.calima");
fs.writeFileSync(compactBooleanSource, compactBooleanText);
const compactBooleanLowered = Calima.toTessera(Calima.parse(compactBooleanText));
const compactBooleanOutput = path.join(work, "compact-boolean" +
  (process.platform === "win32" ? ".exe" : ""));
const compactBooleanMade = invoke(compactBooleanSource, compactBooleanOutput);
assert.equal(compactBooleanMade.status, 0, compactBooleanMade.stderr.toString());
const compactBooleanEngine = compilerEngine(root, host, "hosted");
try { assert.deepEqual(fs.readFileSync(compactBooleanOutput),
  Buffer.from(compactBooleanEngine.run(Buffer.from(compactBooleanLowered)).output)); }
finally { compactBooleanEngine.dispose(); }
const compactBooleanRan = spawnSync(compactBooleanOutput);
assert.equal(compactBooleanRan.status, 0);
assert.equal(compactBooleanRan.stdout.readBigUInt64LE(0), 7n);
const compactBooleanWasm = path.join(work, "compact-boolean.wasm");
const compactBooleanWebMade = invoke(compactBooleanSource, compactBooleanWasm, "wasm");
assert.equal(compactBooleanWebMade.status, 0, compactBooleanWebMade.stderr.toString());
assert.deepEqual(fs.readFileSync(compactBooleanWasm), Buffer.from(W.compile(compactBooleanLowered).bytes));
assert.equal(Buffer.from(W.instantiate(W.compile(compactBooleanLowered)).run(Buffer.alloc(0)).output)
  .readBigUInt64LE(0), 7n);
checks += 6;
const arrayListText = "function pilot_array_values() -> u64:\n    effects none\n" +
  "    var seed: u64 = 3\n    var buf: u64[3] = [seed, seed + 2, seed * 3]\n" +
  "    buf[1] = buf[2] - buf[0]\n    return buf[1]\n";
const arrayListSource = path.join(work, "array-list.calima");
fs.writeFileSync(arrayListSource, arrayListText);
const arrayListAst = Calima.parse(arrayListText);
const arrayListLowered = Calima.toTessera(arrayListAst);
const arrayListMap = {schema: "mosaic.calima-native-map.v1",
  lineMap: Calima.toTesseraWithMap(arrayListAst).lineMap};
const arrayListProduct = path.join(work, "array-list" + (process.platform === "win32" ? ".exe" : ""));
const arrayListMade = invoke(arrayListSource, arrayListProduct);
assert.equal(arrayListMade.status, 0, arrayListMade.stderr.toString());
const arrayListEngine = compilerEngine(root, host, "hosted");
try { assert.deepEqual(fs.readFileSync(arrayListProduct), Buffer.from(arrayListEngine.run(Buffer.from(arrayListLowered)).output)); }
finally { arrayListEngine.dispose(); }
assert.deepEqual(JSON.parse(fs.readFileSync(arrayListProduct + ".map.json", "utf8")), arrayListMap);
const arrayListRan = spawnSync(arrayListProduct, [], {input: Buffer.alloc(0)});
assert.equal(arrayListRan.status, 0);
assert.equal(arrayListRan.stdout.readBigUInt64LE(0), 6n);
const arrayListWasm = path.join(work, "array-list.wasm");
const arrayListWebMade = invoke(arrayListSource, arrayListWasm, "wasm");
assert.equal(arrayListWebMade.status, 0, arrayListWebMade.stderr.toString());
assert.deepEqual(fs.readFileSync(arrayListWasm), Buffer.from(W.compile(arrayListLowered).bytes));
assert.deepEqual(JSON.parse(fs.readFileSync(arrayListWasm + ".map.json", "utf8")), arrayListMap);
assert.equal(Buffer.from(W.instantiate(W.compile(arrayListLowered)).run(Buffer.alloc(0)).output).readBigUInt64LE(0), 6n);
checks += 8;
const inputText = "function pilot_input() -> u64:\n    effects input 8\n" +
  "    return input[0] + length(input)\n";
const inputSource = path.join(work, "input.calima");
fs.writeFileSync(inputSource, inputText);
const inputAst = Calima.parse(inputText);
const inputLowered = Calima.toTessera(inputAst);
const inputMap = {schema: "mosaic.calima-native-map.v1",
  lineMap: Calima.toTesseraWithMap(inputAst).lineMap};
const inputOutput = path.join(work, "input" + (process.platform === "win32" ? ".exe" : ""));
const inputMade = invoke(inputSource, inputOutput);
assert.equal(inputMade.status, 0, inputMade.stderr.toString());
const inputEngine = compilerEngine(root, host, "hosted");
try { assert.deepEqual(fs.readFileSync(inputOutput), Buffer.from(inputEngine.run(Buffer.from(inputLowered)).output)); }
finally { inputEngine.dispose(); }
assert.deepEqual(JSON.parse(fs.readFileSync(inputOutput + ".map.json", "utf8")), inputMap);
const inputRan = spawnSync(inputOutput, [], {input: Buffer.from([7, 8])});
assert.equal(inputRan.status, 0);
assert.equal(inputRan.stdout.readBigUInt64LE(0), 9n);
assert.equal(Calima.evaluate(inputAst, [7n, 8n]).value, 9n);
const inputEmpty = spawnSync(inputOutput, [], {input: Buffer.alloc(0)});
assert.equal(inputEmpty.status, 4);
const inputWasm = path.join(work, "input.wasm");
const inputWebMade = invoke(inputSource, inputWasm, "wasm");
assert.equal(inputWebMade.status, 0, inputWebMade.stderr.toString());
assert.deepEqual(fs.readFileSync(inputWasm), Buffer.from(W.compile(inputLowered).bytes));
assert.deepEqual(JSON.parse(fs.readFileSync(inputWasm + ".map.json", "utf8")), inputMap);
assert.equal(Buffer.from(W.instantiate(W.compile(inputLowered)).run(Buffer.from([7, 8])).output).readBigUInt64LE(0), 9n);
checks += 11;
const outputText = "function pilot_output(n: u64) -> u64:\n    effects output 4\n" +
  "    output[0] = n\n    return 1\n";
const outputSource = path.join(work, "output.calima");
fs.writeFileSync(outputSource, outputText);
const outputAst = Calima.parse(outputText);
const outputLowered = Calima.toTessera(outputAst);
const outputMap = {schema: "mosaic.calima-native-map.v1",
  lineMap: Calima.toTesseraWithMap(outputAst).lineMap};
const outputProduct = path.join(work, "output" + (process.platform === "win32" ? ".exe" : ""));
const outputMade = invoke(outputSource, outputProduct);
assert.equal(outputMade.status, 0, outputMade.stderr.toString());
const outputEngine = compilerEngine(root, host, "hosted");
try { assert.deepEqual(fs.readFileSync(outputProduct), Buffer.from(outputEngine.run(Buffer.from(outputLowered)).output)); }
finally { outputEngine.dispose(); }
assert.deepEqual(JSON.parse(fs.readFileSync(outputProduct + ".map.json", "utf8")), outputMap);
const outputInput = Buffer.alloc(8);
outputInput.writeBigUInt64LE(65n);
const outputRan = spawnSync(outputProduct, [], {input: outputInput});
assert.equal(outputRan.status, 0);
assert.deepEqual(outputRan.stdout, Buffer.from([65]));
outputInput.writeBigUInt64LE(256n);
assert.equal(spawnSync(outputProduct, [], {input: outputInput}).status, 5);
outputInput.writeBigUInt64LE(65n);
const outputWasm = path.join(work, "output.wasm");
const outputWebMade = invoke(outputSource, outputWasm, "wasm");
assert.equal(outputWebMade.status, 0, outputWebMade.stderr.toString());
assert.deepEqual(fs.readFileSync(outputWasm), Buffer.from(W.compile(outputLowered).bytes));
assert.deepEqual(JSON.parse(fs.readFileSync(outputWasm + ".map.json", "utf8")), outputMap);
assert.deepEqual(Buffer.from(W.instantiate(W.compile(outputLowered)).run(outputInput).output), Buffer.from([65]));
checks += 9;
const arrayText = "function pilot_array(n: u64) -> u64:\n    effects none\n" +
  "    var buf: u64[4] = 7\n    buf[2] = n\n" +
  "    return buf[2] + length(buf)\n";
const arraySource = path.join(work, "array.calima");
fs.writeFileSync(arraySource, arrayText);
const arrayAst = Calima.parse(arrayText);
const arrayLowered = Calima.toTessera(arrayAst);
const arrayMap = {schema: "mosaic.calima-native-map.v1",
  lineMap: Calima.toTesseraWithMap(arrayAst).lineMap};
const arrayProduct = path.join(work, "array" + (process.platform === "win32" ? ".exe" : ""));
const arrayMade = invoke(arraySource, arrayProduct);
assert.equal(arrayMade.status, 0, arrayMade.stderr.toString());
const arrayEngine = compilerEngine(root, host, "hosted");
try { assert.deepEqual(fs.readFileSync(arrayProduct), Buffer.from(arrayEngine.run(Buffer.from(arrayLowered)).output)); }
finally { arrayEngine.dispose(); }
assert.deepEqual(JSON.parse(fs.readFileSync(arrayProduct + ".map.json", "utf8")), arrayMap);
const arrayInput = Buffer.alloc(8);
arrayInput.writeBigUInt64LE(9n);
const arrayRan = spawnSync(arrayProduct, [], {input: arrayInput});
assert.equal(arrayRan.status, 0);
assert.equal(arrayRan.stdout.readBigUInt64LE(0), 13n);
const arrayWasm = path.join(work, "array.wasm");
const arrayWebMade = invoke(arraySource, arrayWasm, "wasm");
assert.equal(arrayWebMade.status, 0, arrayWebMade.stderr.toString());
assert.deepEqual(fs.readFileSync(arrayWasm), Buffer.from(W.compile(arrayLowered).bytes));
assert.deepEqual(JSON.parse(fs.readFileSync(arrayWasm + ".map.json", "utf8")), arrayMap);
assert.equal(Buffer.from(W.instantiate(W.compile(arrayLowered)).run(arrayInput).output).readBigUInt64LE(0), 13n);
checks += 8;
const choiceText = "function pilot_choice(a: u64, b: u64) -> u64:\n" +
  "    effects none\n    var result: u64 = a\n" +
  "    if ((a < b) and b > 0):\n        result = b + 1\n" +
  "    else:\n        result = a + 1\n    return result\n";
const choiceSource = path.join(work, "choice.calima");
fs.writeFileSync(choiceSource, choiceText);
const choiceAst = Calima.parse(choiceText);
const choiceLowered = Calima.toTessera(choiceAst);
const choiceMap = {schema: "mosaic.calima-native-map.v1",
  lineMap: Calima.toTesseraWithMap(choiceAst).lineMap};
for (const [name, words, answer] of [
  ["true", [7n, 9n], 10n], ["false", [9n, 7n], 10n],
]) {
  const runInput = Buffer.alloc(16);
  words.forEach((word, index) => runInput.writeBigUInt64LE(word, index * 8));
  const output = path.join(work, `choice-${name}` + (process.platform === "win32" ? ".exe" : ""));
  const made = invoke(choiceSource, output);
  assert.equal(made.status, 0, made.stderr.toString());
  const engine = compilerEngine(root, host, "hosted");
  try { assert.deepEqual(fs.readFileSync(output), Buffer.from(engine.run(Buffer.from(choiceLowered)).output)); }
  finally { engine.dispose(); }
  assert.deepEqual(JSON.parse(fs.readFileSync(output + ".map.json", "utf8")), choiceMap);
  const ran = spawnSync(output, [], {input: runInput});
  assert.equal(ran.status, 0);
  assert.equal(ran.stdout.readBigUInt64LE(0), answer);
  checks += 4;
  const wasmOutput = path.join(work, `choice-${name}.wasm`);
  const webMade = invoke(choiceSource, wasmOutput, "wasm");
  assert.equal(webMade.status, 0, webMade.stderr.toString());
  assert.deepEqual(fs.readFileSync(wasmOutput), Buffer.from(W.compile(choiceLowered).bytes));
  assert.deepEqual(JSON.parse(fs.readFileSync(wasmOutput + ".map.json", "utf8")), choiceMap);
  assert.equal(Buffer.from(W.instantiate(W.compile(choiceLowered)).run(runInput).output).readBigUInt64LE(0), answer);
  checks += 4;
}
const loopText = "function pilot_loop(a: u64, b: u64) -> u64:\n" +
  "    effects none\n    var result: u64 = a\n" +
  "    while  result<b  limit 10 :\n        result = result + 1\n    return result\n";
const loopSource = path.join(work, "loop.calima");
fs.writeFileSync(loopSource, loopText);
const loopAst = Calima.parse(loopText);
const loopLowered = Calima.toTessera(loopAst);
const loopMap = {schema: "mosaic.calima-native-map.v1",
  lineMap: Calima.toTesseraWithMap(loopAst).lineMap};
const loopOutput = path.join(work, "loop" + (process.platform === "win32" ? ".exe" : ""));
const loopMade = invoke(loopSource, loopOutput);
assert.equal(loopMade.status, 0, loopMade.stderr.toString());
const loopEngine = compilerEngine(root, host, "hosted");
try { assert.deepEqual(fs.readFileSync(loopOutput), Buffer.from(loopEngine.run(Buffer.from(loopLowered)).output)); }
finally { loopEngine.dispose(); }
assert.deepEqual(JSON.parse(fs.readFileSync(loopOutput + ".map.json", "utf8")), loopMap);
checks += 3;
const loopWasm = path.join(work, "loop.wasm");
const loopWebMade = invoke(loopSource, loopWasm, "wasm");
assert.equal(loopWebMade.status, 0, loopWebMade.stderr.toString());
assert.deepEqual(fs.readFileSync(loopWasm), Buffer.from(W.compile(loopLowered).bytes));
assert.deepEqual(JSON.parse(fs.readFileSync(loopWasm + ".map.json", "utf8")), loopMap);
checks += 3;
for (const [words, answer] of [[[7n, 9n], 9n], [[9n, 7n], 9n]]) {
  const runInput = Buffer.alloc(16);
  words.forEach((word, index) => runInput.writeBigUInt64LE(word, index * 8));
  const ran = spawnSync(loopOutput, [], {input: runInput});
  assert.equal(ran.status, 0);
  assert.equal(ran.stdout.readBigUInt64LE(0), answer);
  assert.equal(Buffer.from(W.instantiate(W.compile(loopLowered)).run(runInput).output).readBigUInt64LE(0), answer);
  checks += 3;
}
const literalText = "function pilot_literal(a: u64) -> u64:\n" +
  "    require true\n    effects none\n    var result: u64 = a\n" +
  "    if true:\n        result = result + 1\n" +
  "    while false limit 2:\n        result = result + 1\n    return result\n";
const literalSource = path.join(work, "literal.calima");
fs.writeFileSync(literalSource, literalText);
const literalAst = Calima.parse(literalText);
const literalLowered = Calima.toTessera(literalAst);
const literalMap = {schema: "mosaic.calima-native-map.v1",
  lineMap: Calima.toTesseraWithMap(literalAst).lineMap};
const literalOutput = path.join(work, "literal" + (process.platform === "win32" ? ".exe" : ""));
const literalMade = invoke(literalSource, literalOutput);
assert.equal(literalMade.status, 0, literalMade.stderr.toString());
const literalEngine = compilerEngine(root, host, "hosted");
try { assert.deepEqual(fs.readFileSync(literalOutput), Buffer.from(literalEngine.run(Buffer.from(literalLowered)).output)); }
finally { literalEngine.dispose(); }
assert.deepEqual(JSON.parse(fs.readFileSync(literalOutput + ".map.json", "utf8")), literalMap);
const literalInput = Buffer.alloc(8);
literalInput.writeBigUInt64LE(7n);
const literalRan = spawnSync(literalOutput, [], {input: literalInput});
assert.equal(literalRan.status, 0);
assert.equal(literalRan.stdout.readBigUInt64LE(0), 8n);
checks += 5;
const literalWasm = path.join(work, "literal.wasm");
const literalWebMade = invoke(literalSource, literalWasm, "wasm");
assert.equal(literalWebMade.status, 0, literalWebMade.stderr.toString());
assert.deepEqual(fs.readFileSync(literalWasm), Buffer.from(W.compile(literalLowered).bytes));
assert.deepEqual(JSON.parse(fs.readFileSync(literalWasm + ".map.json", "utf8")), literalMap);
assert.equal(Buffer.from(W.instantiate(W.compile(literalLowered)).run(literalInput).output).readBigUInt64LE(0), 8n);
checks += 4;
const returnText = "function pilot_return(a: u64, b: u64) -> u64:\n    effects none\n" +
  "    if a < b:\n        return a + 1\n" +
  "    else:\n        return b + 1\n";
const returnSource = path.join(work, "return.calima");
fs.writeFileSync(returnSource, returnText);
const returnAst = Calima.parse(returnText);
const returnLowered = Calima.toTessera(returnAst);
const returnMap = {schema: "mosaic.calima-native-map.v1",
  lineMap: Calima.toTesseraWithMap(returnAst).lineMap};
const returnOutput = path.join(work, "return" + (process.platform === "win32" ? ".exe" : ""));
const returnMade = invoke(returnSource, returnOutput);
assert.equal(returnMade.status, 0, returnMade.stderr.toString());
const returnEngine = compilerEngine(root, host, "hosted");
try { assert.deepEqual(fs.readFileSync(returnOutput), Buffer.from(returnEngine.run(Buffer.from(returnLowered)).output)); }
finally { returnEngine.dispose(); }
assert.deepEqual(JSON.parse(fs.readFileSync(returnOutput + ".map.json", "utf8")), returnMap);
checks += 3;
const returnWasm = path.join(work, "return.wasm");
const returnWebMade = invoke(returnSource, returnWasm, "wasm");
assert.equal(returnWebMade.status, 0, returnWebMade.stderr.toString());
assert.deepEqual(fs.readFileSync(returnWasm), Buffer.from(W.compile(returnLowered).bytes));
assert.deepEqual(JSON.parse(fs.readFileSync(returnWasm + ".map.json", "utf8")), returnMap);
checks += 3;
for (const [words, answer] of [[[7n, 9n], 8n], [[9n, 7n], 8n]]) {
  const runInput = Buffer.alloc(16);
  words.forEach((word, index) => runInput.writeBigUInt64LE(word, index * 8));
  const ran = spawnSync(returnOutput, [], {input: runInput});
  assert.equal(ran.status, 0);
  assert.equal(ran.stdout.readBigUInt64LE(0), answer);
  assert.equal(Buffer.from(W.instantiate(W.compile(returnLowered)).run(runInput).output).readBigUInt64LE(0), answer);
  checks += 3;
}
const forText = "function pilot_for(n: u64) -> u64:\n    effects none\n" +
  "    var i: u64 = 0\n    var total: u64 = 0\n" +
  "    for i from 0 to n limit 10:\n        total = total + i\n" +
  "    return total\n";
const forSource = path.join(work, "for.calima");
fs.writeFileSync(forSource, forText);
const forAst = Calima.parse(forText);
const forLowered = Calima.toTessera(forAst);
const forMap = {schema: "mosaic.calima-native-map.v1",
  lineMap: Calima.toTesseraWithMap(forAst).lineMap};
const forOutput = path.join(work, "for" + (process.platform === "win32" ? ".exe" : ""));
const forMade = invoke(forSource, forOutput);
assert.equal(forMade.status, 0, forMade.stderr.toString());
const forEngine = compilerEngine(root, host, "hosted");
try { assert.deepEqual(fs.readFileSync(forOutput), Buffer.from(forEngine.run(Buffer.from(forLowered)).output)); }
finally { forEngine.dispose(); }
assert.deepEqual(JSON.parse(fs.readFileSync(forOutput + ".map.json", "utf8")), forMap);
checks += 3;
const forWasm = path.join(work, "for.wasm");
const forWebMade = invoke(forSource, forWasm, "wasm");
assert.equal(forWebMade.status, 0, forWebMade.stderr.toString());
assert.deepEqual(fs.readFileSync(forWasm), Buffer.from(W.compile(forLowered).bytes));
assert.deepEqual(JSON.parse(fs.readFileSync(forWasm + ".map.json", "utf8")), forMap);
checks += 3;
for (const [word, answer] of [[4n, 6n], [0n, 0n]]) {
  const runInput = Buffer.alloc(8);
  runInput.writeBigUInt64LE(word);
  const ran = spawnSync(forOutput, [], {input: runInput});
  assert.equal(ran.status, 0);
  assert.equal(ran.stdout.readBigUInt64LE(0), answer);
  assert.equal(Buffer.from(W.instantiate(W.compile(forLowered)).run(runInput).output).readBigUInt64LE(0), answer);
  checks += 3;
}
const nestedText = "function pilot_nested(n: u64) -> u64:\n    effects none\n" +
  "    var i: u64 = 0\n    var j: u64 = 0\n    var total: u64 = 0\n" +
  "    for i from 0 to n limit 5:\n        j = 0\n" +
  "        while j < i limit 5:\n" +
  "            if j == 0:\n                total = total + 2\n" +
  "            else:\n                total = total + 1\n" +
  "            j = j + 1\n    return total\n";
const nestedSource = path.join(work, "nested.calima");
fs.writeFileSync(nestedSource, nestedText);
const nestedAst = Calima.parse(nestedText);
const nestedLowered = Calima.toTessera(nestedAst);
const nestedMap = {schema: "mosaic.calima-native-map.v1",
  lineMap: Calima.toTesseraWithMap(nestedAst).lineMap};
const nestedOutput = path.join(work, "nested" + (process.platform === "win32" ? ".exe" : ""));
const nestedMade = invoke(nestedSource, nestedOutput);
assert.equal(nestedMade.status, 0, nestedMade.stderr.toString());
const nestedEngine = compilerEngine(root, host, "hosted");
try { assert.deepEqual(fs.readFileSync(nestedOutput), Buffer.from(nestedEngine.run(Buffer.from(nestedLowered)).output)); }
finally { nestedEngine.dispose(); }
assert.deepEqual(JSON.parse(fs.readFileSync(nestedOutput + ".map.json", "utf8")), nestedMap);
checks += 3;
const nestedWasm = path.join(work, "nested.wasm");
const nestedWebMade = invoke(nestedSource, nestedWasm, "wasm");
assert.equal(nestedWebMade.status, 0, nestedWebMade.stderr.toString());
assert.deepEqual(fs.readFileSync(nestedWasm), Buffer.from(W.compile(nestedLowered).bytes));
assert.deepEqual(JSON.parse(fs.readFileSync(nestedWasm + ".map.json", "utf8")), nestedMap);
checks += 3;
for (const word of [0n, 1n, 4n]) {
  const runInput = Buffer.alloc(8);
  runInput.writeBigUInt64LE(word);
  const expected = Calima.evaluate(nestedAst, [word]).value;
  const ran = spawnSync(nestedOutput, [], {input: runInput});
  assert.equal(ran.status, 0);
  assert.equal(ran.stdout.readBigUInt64LE(0), expected);
  assert.equal(Buffer.from(W.instantiate(W.compile(nestedLowered)).run(runInput).output).readBigUInt64LE(0), expected);
  checks += 3;
}
for (const [name, expression, answer, params, runInput, initial, second, requirement, localNames] of [["sum", "a + b", 16n], ["division", "quotient(a, b)", 0n],
  ["plain", "a + b", 16n],
  ["largest", "18446744073709551615", (1n << 64n) - 1n], ["nested", "a + b * 2", 25n],
  ["zero_args", "42", 42n, "", Buffer.alloc(0)], ["one_arg", "a + 1", 8n, "a: u64", input.subarray(0, 8)],
  ["var_sum", "x * b", 72n, undefined, undefined, "a + 1"],
  ["var_zero", "x * 2", 2n, "", Buffer.alloc(0), "1"],
  ["var_one", "x * 2", 16n, "a: u64", input.subarray(0, 8), "a + 1"],
  ["two_zero", "x + y", 3n, "", Buffer.alloc(0), "1", "x * 2"],
  ["two_one", "y + x", 24n, "a: u64", input.subarray(0, 8), "a + 1", "x * 2"],
  ["two_both", "y - x", 128n, undefined, undefined, "a + b", "x * b"],
  ["one_named", "total * 2", 32n, undefined, undefined, "a + b", undefined, undefined, ["total"]],
  ["two_named", "right + left", 80n, undefined, undefined, "a + 1", "left * b", undefined, ["left", "right"]],
  ["prefix_named", "x + x1", 24n, "a: u64", input.subarray(0, 8), "a + 1", "x1 * 2", undefined, ["x1", "x"]],
  ["zero_named", "a + 2", 3n, "", Buffer.alloc(0), "1", undefined, undefined, ["a"]],
  ["require_zero", "42", 42n, "", Buffer.alloc(0), undefined, undefined, "1 < 2"],
  ["require_one", "a + 1", 8n, "a: u64", input.subarray(0, 8), undefined, undefined, "a > 0"],
  ["require_two", "a + b", 16n, undefined, undefined, undefined, undefined, "b > a"],
  ["require_var", "x * 2", 16n, "a: u64", input.subarray(0, 8), "a + 1", undefined, "a >= 1"],
  ["require_two_var", "y + x", 48n, undefined, undefined, "a + b", "x * 2", "a != b"],
  ["require_multi", "a + b", 16n, undefined, undefined, undefined, undefined, ["a > 0", "b > a"]],
  ["req_three_var", "x * 2", 32n, undefined, undefined, "a + b", undefined, ["a > 0", "b > a", "a != b"]],
  ["require_four_two", "y + x", 80n, undefined, undefined, "a + 1", "x * b", ["a < b", "a <= b", "b > a", "a != b"]],
  ["require_eight", "a", 7n, "a: u64", input.subarray(0, 8), undefined, undefined, Array(8).fill("a > 0")],
  ["require_sixteen", "a", 7n, "a: u64", input.subarray(0, 8), undefined, undefined, Array(16).fill("a > 0")],
  ["require_boolean", "a + b", 16n, undefined, undefined, undefined, undefined,
    "a < b and b > 0 or a == 0"],
  ["require_chain", "b", 9n, undefined, undefined, undefined, undefined,
    "a > 0 and b > 0 and a < b"],
  ["require_short_or", "42", 42n, "a: u64", Buffer.alloc(8), undefined, undefined,
    "a == 0 or quotient(1, a) > 0"],
  ["short_and", "42", 42n, "a: u64", input.subarray(0, 8), undefined, undefined,
    "a != 0 and quotient(1, a) >= 0"],
  ["require_not", "a", 7n, undefined, undefined, undefined, undefined,
    "not a > b"],
  ["require_not_and", "b", 9n, undefined, undefined, undefined, undefined,
    "a < b and not a == 0"],
  ["named_three", "first + second * third", 25n,
    "first: u64, second: u64, third: u64", Buffer.from([...input, ...Buffer.from([2, 0, 0, 0, 0, 0, 0, 0])])],
  ["named_twelve", "arg0 + arg11", 13n,
    Array.from({length: 12}, (_, i) => `arg${i}: u64`).join(", "),
    Buffer.from(Array.from({length: 12}, (_, i) => {
      const word = Buffer.alloc(8); word.writeBigUInt64LE(BigInt(i + 1)); return word;
    }).flatMap(word => [...word]))]]) {
  const sourceText = `function ${name === "plain" ? "sum" : `pilot_${name}`}(${params ?? "a: u64, b: u64"}) -> u64:\n` +
    (requirement === undefined ? "" : (Array.isArray(requirement) ? requirement : [requirement])
      .map(value => `    require ${value}\n`).join("")) + "    effects none\n" +
    (initial === undefined ? "" : `    var ${localNames?.[0] ?? "x"}: u64 = ${initial}\n`) +
    (second === undefined ? "" : `    var ${localNames?.[1] ?? "y"}: u64 = ${second}\n`) + `    return ${expression}\n`;
  const source = path.join(work, `${name}.calima`);
  fs.writeFileSync(source, sourceText);
  const ast = Calima.parse(sourceText);
  const lowered = Calima.toTessera(ast);
  const expectedMap = {schema: "mosaic.calima-native-map.v1",
    lineMap: Calima.toTesseraWithMap(ast).lineMap};
  const output = path.join(work, name + (process.platform === "win32" ? ".exe" : ""));
  const made = invoke(source, output);
  assert.equal(made.status, 0, `${name}: ${made.stderr}`);
  const engine = compilerEngine(root, host, "hosted");
  try { assert.deepEqual(fs.readFileSync(output), Buffer.from(engine.run(Buffer.from(lowered)).output)); }
  finally { engine.dispose(); }
  assert.deepEqual(JSON.parse(fs.readFileSync(output + ".map.json", "utf8")), expectedMap);
  const ran = spawnSync(output, [], {input: runInput ?? input});
  assert.equal(ran.status, 0);
  assert.equal(ran.stdout.readBigUInt64LE(0), answer);
  checks += 4;
  const wasmOutput = path.join(work, `${name}.wasm`);
  const webMade = invoke(source, wasmOutput, "wasm");
  assert.equal(webMade.status, 0, webMade.stderr.toString());
  assert.deepEqual(fs.readFileSync(wasmOutput), Buffer.from(W.compile(lowered).bytes));
  assert.deepEqual(JSON.parse(fs.readFileSync(wasmOutput + ".map.json", "utf8")), expectedMap);
  assert.equal(Buffer.from(W.instantiate(W.compile(lowered)).run(runInput ?? input).output).readBigUInt64LE(0), answer);
  checks += 4;
}
for (const [name, params, locals, returned, runInput, answer, requirements = [], assignments = []] of [
  ["three_locals", "first: u64",
    [["start", "first + 1"], ["middle", "start * 2"], ["finish", "middle + start"]],
    "finish", input.subarray(0, 8), 24n],
  ["thirty_two_locals", "",
    Array.from({length: 32}, (_, i) => [`value${i}`, i ? `value${i - 1} + 1` : "1"]),
    "value31", Buffer.alloc(0), 32n],
  ["combined", "a: u64",
    Array.from({length: 32}, (_, i) => [`value${i}`, i ? `value${i - 1} + 1` : "a"]),
    "value31", input.subarray(0, 8), 38n, Array(16).fill("a > 0")],
  ["ordered_assignments", "first: u64, second: u64", [["left", "first"], ["right", "second"]],
    "left", input, 16n, [], [["left", "left + right"], ["right", "left * 2"], ["left", "right - left"]]],
  ["sixty_four_assignments", "", [["counter", "0"]], "counter", Buffer.alloc(0), 64n,
    [], Array.from({length: 64}, () => ["counter", "counter + 1"])],
]) {
  const sourceText = `function pilot_${name}(${params}) -> u64:\n` +
    requirements.map(value => `    require ${value}\n`).join("") + "    effects none\n" +
    locals.map(([local, value]) => `    var ${local}: u64 = ${value}\n`).join("") +
    assignments.map(([local, value]) => `    ${local} = ${value}\n`).join("") +
    `    return ${returned}\n`;
  const source = path.join(work, `${name}.calima`);
  fs.writeFileSync(source, sourceText);
  const ast = Calima.parse(sourceText);
  const lowered = Calima.toTessera(ast);
  const expectedMap = {schema: "mosaic.calima-native-map.v1",
    lineMap: Calima.toTesseraWithMap(ast).lineMap};
  const output = path.join(work, name + (process.platform === "win32" ? ".exe" : ""));
  const made = invoke(source, output);
  assert.equal(made.status, 0, made.stderr.toString());
  const engine = compilerEngine(root, host, "hosted");
  try { assert.deepEqual(fs.readFileSync(output), Buffer.from(engine.run(Buffer.from(lowered)).output)); }
  finally { engine.dispose(); }
  assert.deepEqual(JSON.parse(fs.readFileSync(output + ".map.json", "utf8")), expectedMap);
  const ran = spawnSync(output, [], {input: runInput});
  assert.equal(ran.status, 0);
  assert.equal(ran.stdout.readBigUInt64LE(0), answer);
  checks += 4;
  const wasmOutput = path.join(work, `${name}.wasm`);
  const webMade = invoke(source, wasmOutput, "wasm");
  assert.equal(webMade.status, 0, webMade.stderr.toString());
  assert.deepEqual(fs.readFileSync(wasmOutput), Buffer.from(W.compile(lowered).bytes));
  assert.deepEqual(JSON.parse(fs.readFileSync(wasmOutput + ".map.json", "utf8")), expectedMap);
  assert.equal(Buffer.from(W.instantiate(W.compile(lowered)).run(runInput).output).readBigUInt64LE(0), answer);
  checks += 4;
}
const rejectedByRequirement = spawnSync(path.join(work,
  "require_one" + (process.platform === "win32" ? ".exe" : "")), [], {input: Buffer.alloc(8)});
assert.equal(rejectedByRequirement.status, 13);
assert.equal(rejectedByRequirement.stdout.length, 0);
checks += 2;
const shortAndInput = spawnSync(path.join(work,
  "short_and" + (process.platform === "win32" ? ".exe" : "")), [],
  {input: Buffer.alloc(8)});
assert.equal(shortAndInput.status, 13);
assert.equal(shortAndInput.stdout.length, 0);
checks += 2;
const failedSecondInput = Buffer.alloc(16);
failedSecondInput.writeBigUInt64LE(7n);
const failedSecond = spawnSync(path.join(work,
  "require_multi" + (process.platform === "win32" ? ".exe" : "")), [], {input: failedSecondInput});
assert.equal(failedSecond.status, 13);
assert.equal(failedSecond.stdout.length, 0);
checks += 2;
const falseBooleanInput = Buffer.alloc(16);
falseBooleanInput.writeBigUInt64LE(9n);
falseBooleanInput.writeBigUInt64LE(7n, 8);
const failedBoolean = spawnSync(path.join(work,
  "require_boolean" + (process.platform === "win32" ? ".exe" : "")), [],
  {input: falseBooleanInput});
assert.equal(failedBoolean.status, 13);
assert.equal(failedBoolean.stdout.length, 0);
checks += 2;
const source = path.join(work, "sum.calima");
const checkOutput = path.join(work, "checked-only.bin");
const checked = invoke(source, checkOutput, "check");
assert.equal(checked.status, 0, checked.stderr.toString());
assert.equal(fs.existsSync(checkOutput), false);
assert.ok(fs.existsSync(checkOutput + ".map.json"));
checks += 3;
const loweredOutput = path.join(work, "sum-lowered.hlir");
const loweredOnly = invoke(source, loweredOutput, "lower");
assert.equal(loweredOnly.status, 0, loweredOnly.stderr.toString());
assert.equal(fs.readFileSync(loweredOutput, "ascii"),
  Calima.toTessera(Calima.parse(fs.readFileSync(source, "ascii"))));
checks += 2;
const badOutput = path.join(work, "bad-output.bin");
const badRequirement = path.join(work, "bad-requirement.calima");
fs.writeFileSync(badRequirement,
  "function pilot_badreq(a: u64) -> u64:\n    require x > 0\n    effects none\n    return a\n");
const requirementRefusal = invoke(badRequirement, badOutput, "explain");
assert.equal(requirementRefusal.status, 1);
assert.deepEqual(JSON.parse(requirementRefusal.stderr.toString()),
  {schema: "mosaic.calima-native-diagnostic.v1", code: 6, line: 2, column: 13});
checks += 2;
for (const [name, condition, column] of [
  ["if", "if missing:", 8],
  ["while", "while missing limit 2:", 11],
]) {
  const invalid = path.join(work, `bad-${name}-condition.calima`);
  fs.writeFileSync(invalid, "function pilot_bad_condition() -> u64:\n    effects none\n" +
    `    ${condition}\n        return 1\n    return 0\n`);
  const refusal = invoke(invalid, badOutput, "explain");
  assert.equal(refusal.status, 1);
  assert.deepEqual(JSON.parse(refusal.stderr.toString()),
    {schema: "mosaic.calima-native-diagnostic.v1", code: 6, line: 3, column});
  checks += 2;
}
const crlfRequirement = path.join(work, "bad-requirement-crlf.calima");
fs.writeFileSync(crlfRequirement, fs.readFileSync(badRequirement, "utf8").replaceAll("\n", "\r\n"));
const crlfRefusal = invoke(crlfRequirement, badOutput, "explain");
assert.equal(crlfRefusal.status, 1);
assert.deepEqual(JSON.parse(crlfRefusal.stderr.toString()),
  {schema: "mosaic.calima-native-diagnostic.v1", code: 6, line: 2, column: 13});
checks += 2;
const badCallSource = path.join(work, "bad-call.calima");
for (const [expression, code] of [
  ["remainder(a, )", 5],
  ["quotient((a, a)", 5],
  ["(".repeat(200) + "missing" + ")".repeat(200), 6],
  ["(".repeat(201) + "a" + ")".repeat(201), 7],
]) {
  const text = "function pilot_badcall(a: u64) -> u64:\n    effects none\n" +
    "    return " + expression + "\n";
  fs.writeFileSync(badCallSource, text);
  let reference;
  try { Calima.toTessera(Calima.parse(text)); }
  catch (error) { reference = error; }
  assert.equal(reference?.name, "CalimaError", expression);
  const refusal = invoke(badCallSource, badOutput, "explain");
  assert.equal(refusal.status, 1, expression);
  assert.deepEqual(JSON.parse(refusal.stderr.toString()),
    {schema: "mosaic.calima-native-diagnostic.v1", code,
      line: reference.line, column: reference.column}, expression);
  checks += 3;
}
const badSource = path.join(work, "bad.calima");
fs.writeFileSync(badSource, "function pilot_bad(a: u64, b: u64) -> u64:\n    effects none\n    return a / b\n");
const refused = invoke(badSource, badOutput);
assert.notEqual(refused.status, 0);
assert.equal(fs.existsSync(badOutput), false);
checks += 2;
const diagnosed = invoke(badSource, badOutput, "explain");
assert.equal(diagnosed.status, 1);
assert.deepEqual(JSON.parse(diagnosed.stderr.toString()),
  {schema: "mosaic.calima-native-diagnostic.v1", code: 5, line: 3, column: 14});
const accepted = invoke(source, badOutput, "explain");
assert.equal(accepted.status, 0, accepted.stderr.toString());
assert.match(accepted.stdout.toString(), /Native Calima accepted/);
assert.equal(fs.existsSync(badOutput), false);
checks += 5;
const longPrefix = "#" + "x".repeat(60000) + "\n";
const longSource = path.join(work, "long-source.calima");
const longLower = path.join(work, "long-source.hlir");
const longText = longPrefix + "function pilot_long() -> u64:\n    effects none\n    return 7";
fs.writeFileSync(longSource, longText);
const longLowered = invoke(longSource, longLower, "lower");
assert.equal(longLowered.status, 0, longLowered.stderr.toString());
assert.equal(fs.readFileSync(longLower, "utf8"), Calima.toTessera(Calima.parse(longText)));
const longBadSource = path.join(work, "long-bad.calima");
fs.writeFileSync(longBadSource,
  longPrefix + "function pilot_long() -> u64:\n    effects none\n    return missing");
const longBad = invoke(longBadSource, badOutput, "explain");
assert.equal(longBad.status, 1);
assert.deepEqual(JSON.parse(longBad.stderr.toString()),
  {schema: "mosaic.calima-native-diagnostic.v1", code: 6, line: 4, column: 12});
checks += 4;
const edgeBody = "function pilot_edge() -> u64:\n    effects none\n    return 1";
const edgeText = "#" + "x".repeat(65536 - Buffer.byteLength(edgeBody) - 2) +
  "\n" + edgeBody;
assert.equal(Buffer.byteLength(edgeText), 65536);
const edgeSource = path.join(work, "edge-source.calima");
const edgeLower = path.join(work, "edge-source.hlir");
fs.writeFileSync(edgeSource, edgeText);
const edgeMade = invoke(edgeSource, edgeLower, "lower");
assert.equal(edgeMade.status, 0, edgeMade.stderr.toString());
assert.equal(fs.readFileSync(edgeLower, "utf8"), Calima.toTessera(Calima.parse(edgeText)));
checks += 3;
const manyItemsText = "function pilot_many_items() -> u64:\n    effects none\n" +
  "    var a: u64[1700] = [" + Array(1700).fill("1").join(", ") +
  "]\n    return a[0]\n";
const manyItemsSource = path.join(work, "many-items.calima");
const manyItemsOutput = path.join(work, "many-items" +
  (process.platform === "win32" ? ".exe" : ""));
fs.writeFileSync(manyItemsSource, manyItemsText);
const manyItemsExpected = Calima.toTessera(Calima.parse(manyItemsText));
assert.ok(Buffer.byteLength(manyItemsExpected) > 65536);
const manyItemsMade = invoke(manyItemsSource, manyItemsOutput);
assert.equal(manyItemsMade.status, 0, manyItemsMade.stderr.toString());
const manyItemsEngine = compilerEngine(root, host, "hosted");
try {
  assert.deepEqual(fs.readFileSync(manyItemsOutput),
    Buffer.from(manyItemsEngine.run(Buffer.from(manyItemsExpected)).output));
} finally { manyItemsEngine.dispose(); }
const manyItemsRun = spawnSync(manyItemsOutput, [], {input: Buffer.alloc(0)});
assert.equal(manyItemsRun.status, 0, manyItemsRun.stderr.toString());
assert.equal(manyItemsRun.stdout.readBigUInt64LE(0), 1n);
checks += 5;
const assignmentSpacingText = "function pilot_assignment_spacing() -> u64:\n" +
  "    effects none\n    var   total :u64=0\n    total=1\n" +
  "    total  =  total + 1\n    return total\n";
const assignmentSpacingSource = path.join(work, "assignment-spacing.calima");
const assignmentSpacingLower = path.join(work, "assignment-spacing.hlir");
const assignmentSpacingOutput = path.join(work, "assignment-spacing" +
  (process.platform === "win32" ? ".exe" : ""));
fs.writeFileSync(assignmentSpacingSource, assignmentSpacingText);
const assignmentSpacingExpected =
  Calima.toTessera(Calima.parse(assignmentSpacingText));
const assignmentSpacingMade = invoke(assignmentSpacingSource,
  assignmentSpacingLower, "lower");
assert.equal(assignmentSpacingMade.status, 0, assignmentSpacingMade.stderr.toString());
assert.equal(fs.readFileSync(assignmentSpacingLower, "utf8"), assignmentSpacingExpected);
const assignmentSpacingBuilt = invoke(assignmentSpacingSource, assignmentSpacingOutput);
assert.equal(assignmentSpacingBuilt.status, 0, assignmentSpacingBuilt.stderr.toString());
const assignmentSpacingRun = spawnSync(assignmentSpacingOutput, [],
  {input: Buffer.alloc(0)});
assert.equal(assignmentSpacingRun.status, 0, assignmentSpacingRun.stderr.toString());
assert.equal(assignmentSpacingRun.stdout.readBigUInt64LE(), 2n);
checks += 5;
const oversizedSource = path.join(work, "oversized.calima");
fs.writeFileSync(oversizedSource,
  `function pilot_large() -> u64:\n    effects none\n    return ${" ".repeat(65536)}1\n`);
const oversized = invoke(oversizedSource, badOutput, "explain");
assert.equal(oversized.status, 1);
assert.deepEqual(JSON.parse(oversized.stderr.toString()),
  {schema: "mosaic.calima-native-diagnostic.v1", code: 1, line: 1, column: 1});
checks += 2;
for (const [name, type, sourceText, runInput, expected, inputType = type] of [
  ["compact-statements", "u64", "function pilot_compact(a: u64) -> u64:\n" +
    "    require(a>0)\n    effects none\n    if(a>1):\n" +
    "        return(a)\n    else:\n        return(1)\n", [3n], 3n],
  ["u32-add", "u32", "function pilot_u32(a: u32, b: u32) -> u32:\n" +
    "    effects none\n    return a + b\n", [7n, 9n], 16n],
  ["u32-loop", "u32", "function pilot_u32_loop() -> u32:\n    effects none\n" +
    "    var i: u32 = 0\n    var sum: u32 = 0\n" +
    "    for i from 0 to 4 limit 4:\n        sum = sum + i\n    return sum\n", [], 6n],
  ["u8-array", "u8", "function pilot_u8_array_loop() -> u8:\n    effects none\n" +
    "    var i: u8 = 0\n    var buf: u8[3] = 0\n" +
    "    for i from 0 to 3 limit 3:\n        buf[i] = i + 1\n    return buf[2]\n", [], 3n],
  ["u64-array-depth-48", "u64", "function pilot_array_depth() -> u64:\n    effects none\n" +
    "    var a: u64[2] = 0\n    return " + "a[".repeat(48) + "0" + "]".repeat(48) + "\n",
    [], 0n],
  ["i32-div", "i32", "function pilot_i32_div(a: i32, b: i32) -> i32:\n" +
    "    effects none\n    return quotient(a, b) + remainder(a, b)\n", [-7n, 3n], -3n],
  ["i32-quotient-left-48", "i32", "function pilot_quotient_left(a: i32) -> i32:\n" +
    "    effects none\n    return " + "quotient(".repeat(48) + "a" + ", 1)".repeat(48) + "\n",
    [-7n], -7n],
  ["i32-quotient-right-48", "i32", "function pilot_quotient_right(a: i32) -> i32:\n" +
    "    effects none\n    return " + "quotient(1, ".repeat(48) + "a" + ")".repeat(48) + "\n",
    [1n], 1n],
  ["i32-grouped-quotient-48", "i32", "function pilot_grouped_quotient(a: i32) -> i32:\n" +
    "    effects none\n    return " + "(quotient(".repeat(48) + "a" + ", 1))".repeat(48) + "\n",
    [-7n], -7n],
  ["i64-array", "i64", "function pilot_i64_array(a: i64) -> i64:\n" +
    "    effects none\n    var buf: i64[3] = [a, a + 1, 7]\n" +
    "    return buf[1]\n", [-9n], -8n],
  ["i32-min", "i32", "function pilot_i32_min() -> i32:\n" +
    "    effects none\n    return -2147483648\n", [], -2147483648n],
  ["f64-arithmetic", "f64", "function pilot_f64_arithmetic(a: f64, b: f64) -> f64:\n" +
    "    effects none\n    return a + b * 1.5\n", [1.25, 2], 4.25],
  ["f64-sqrt", "f64", "function pilot_fsqrt(a: f64) -> f64:\n" +
    "    effects none\n    return fsqrt(a)\n", [9], 3],
  ["f64-sqrt-48", "f64", "function pilot_fsqrt_deep(a: f64) -> f64:\n" +
    "    effects none\n    return " + "fsqrt(".repeat(48) + "a" + ")".repeat(48) + "\n",
    [1], 1],
  ["f64-conversion-depth-24", "f64", "function pilot_conversion_depth(a: f64, b: i32) -> f64:\n" +
    "    effects none\n    return " + "f64(i32(".repeat(24) + "a" + "))".repeat(24) + "\n",
    [7, 0n], 7, ["f64", "i32"]],
  ["f64-fabs", "f64", "function pilot_fabs(a: f64) -> f64:\n" +
    "    effects none\n    return fabs(a)\n", [-7], 7],
  ["f64-ffma", "f64", "function pilot_ffma(a: f64, b: f64, c: f64) -> f64:\n" +
    "    effects none\n    return ffma(a, b, c)\n", [2, 3, 4], 10],
  ["u32-to-f64", "f64", "function pilot_to_float_u32(a: u32) -> f64:\n" +
    "    effects none\n    return f64(a)\n", [4294967295n], 4294967295, "u32"],
  ["i64-to-f64", "f64", "function pilot_to_float_i64(a: i64) -> f64:\n" +
    "    effects none\n    return f64(a)\n", [-7n], -7, "i64"],
  ["f64-to-i32", "i32", "function pilot_from_float_i32(a: f64) -> i32:\n" +
    "    effects none\n    return i32(a)\n", [-7.5], -7n, "f64"],
  ["f64-to-u64", "u64", "function pilot_from_float_u64(a: f64) -> u64:\n" +
    "    effects none\n    return u64(a)\n", [7.5], 7n, "f64"],
  ["mixed-compute", "i32", "function pilot_mixed_compute(a: i32, b: f64) -> i32:\n" +
    "    effects none\n    var x: f64 = f64(a) + b\n    return i32(x)\n",
    [-3n, 4.5], 1n, ["i32", "f64"]],
  ["mixed-array", "f64", "function pilot_mixed_array(i: u32, v: f64) -> f64:\n" +
    "    effects none\n    var buf: f64[2] = [v, v + 1.5]\n    return buf[i]\n",
    [1n, 2], 3.5, ["u32", "f64"]],
  ["mixed-loop", "f64", "function pilot_mixed_loop(n: u32) -> f64:\n" +
    "    effects none\n    var i: u32 = 0\n    var total: f64 = 0.0\n" +
    "    for i from 0 to n limit 4:\n        total = total + f64(i)\n    return total\n",
    [4n], 6, "u32"],
]) {
  const sourcePath = path.join(work, `${name}.calima`);
  const outputPath = path.join(work, name + (process.platform === "win32" ? ".exe" : ""));
  fs.writeFileSync(sourcePath, sourceText);
  const ast = Calima.parse(sourceText);
  const lowered = Calima.toTessera(ast);
  const map = {schema: "mosaic.calima-native-map.v1",
    lineMap: Calima.toTesseraWithMap(ast).lineMap};
  const made = invoke(sourcePath, outputPath);
  assert.equal(made.status, 0, made.stderr.toString());
  const engine = compilerEngine(root, host, "hosted");
  try { assert.deepEqual(fs.readFileSync(outputPath), Buffer.from(engine.run(Buffer.from(lowered)).output)); }
  finally { engine.dispose(); }
  assert.deepEqual(JSON.parse(fs.readFileSync(outputPath + ".map.json", "utf8")), map);
  const encoded = Buffer.alloc(runInput.length * 8);
  runInput.forEach((value, index) => {
    const parameterType = Array.isArray(inputType) ? inputType[index] : inputType;
    if (parameterType === "f64") encoded.writeDoubleLE(value, index * 8);
    else if (parameterType.startsWith("i")) encoded.writeBigInt64LE(value, index * 8);
    else encoded.writeBigUInt64LE(value, index * 8);
  });
  const ran = spawnSync(outputPath, [], {input: encoded});
  assert.equal(ran.status, 0);
  assert.equal(type === "f64" ? ran.stdout.readDoubleLE(0) :
    type.startsWith("i") ? ran.stdout.readBigInt64LE(0) : ran.stdout.readBigUInt64LE(0), expected);
  const wasmPath = path.join(work, `${name}.wasm`);
  const webMade = invoke(sourcePath, wasmPath, "wasm");
  assert.equal(webMade.status, 0, webMade.stderr.toString());
  assert.deepEqual(fs.readFileSync(wasmPath), Buffer.from(W.compile(lowered).bytes));
  assert.deepEqual(JSON.parse(fs.readFileSync(wasmPath + ".map.json", "utf8")), map);
  const webResult = Buffer.from(W.instantiate(W.compile(lowered)).run(encoded).output);
  assert.equal(type === "f64" ? webResult.readDoubleLE(0) :
    type.startsWith("i") ? webResult.readBigInt64LE(0) : webResult.readBigUInt64LE(0), expected);
  checks += 8;
}
const signedStreamText = "function pilot_i32_stream() -> i32:\n" +
  "    effects input 8 output 8\n    output[0] = input[0]\n    return 1\n";
const signedStreamSource = path.join(work, "i32-stream.calima");
const signedStreamOutput = path.join(work, "i32-stream" + (process.platform === "win32" ? ".exe" : ""));
fs.writeFileSync(signedStreamSource, signedStreamText);
const signedStreamAst = Calima.parse(signedStreamText);
const signedStreamLowered = Calima.toTessera(signedStreamAst);
const signedStreamMade = invoke(signedStreamSource, signedStreamOutput);
assert.equal(signedStreamMade.status, 0, signedStreamMade.stderr.toString());
const signedStreamEngine = compilerEngine(root, host, "hosted");
try { assert.deepEqual(fs.readFileSync(signedStreamOutput),
  Buffer.from(signedStreamEngine.run(Buffer.from(signedStreamLowered)).output)); }
finally { signedStreamEngine.dispose(); }
assert.deepEqual(JSON.parse(fs.readFileSync(signedStreamOutput + ".map.json", "utf8")),
  {schema: "mosaic.calima-native-map.v1", lineMap: Calima.toTesseraWithMap(signedStreamAst).lineMap});
const signedStreamRan = spawnSync(signedStreamOutput, [], {input: Buffer.from([65])});
assert.equal(signedStreamRan.status, 0);
assert.deepEqual(signedStreamRan.stdout, Buffer.from([65]));
checks += 5;
const u32Over = Buffer.alloc(16);
u32Over.writeBigUInt64LE(4294967296n);
assert.equal(spawnSync(path.join(work, "u32-add" + (process.platform === "win32" ? ".exe" : "")),
  [], {input: u32Over}).status, 12);
checks++;
const i32Over = Buffer.alloc(16);
i32Over.writeBigInt64LE(2147483648n);
assert.equal(spawnSync(path.join(work, "i32-div" + (process.platform === "win32" ? ".exe" : "")),
  [], {input: i32Over}).status, 12);
checks++;
console.log(`RESULT PASS ${checks} Node-free Native Calima pipeline checks on ${process.platform}`);
