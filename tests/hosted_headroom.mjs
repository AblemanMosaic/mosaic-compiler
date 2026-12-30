// Exercise the wasm-hosted compiler's input and fine-map output growth room.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {SOURCE, INPUT_BYTES, OUTPUT_BYTES, wasmCompiler, compileWith, sha256} from "../tools/bootstrap.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const source = fs.readFileSync(path.join(root, SOURCE));
const hosted = wasmCompiler(root);
assert.equal(hosted.compiled.inputCap, INPUT_BYTES);
assert.equal(hosted.compiled.outputCap, OUTPUT_BYTES);
const base = compileWith(hosted, source);
assert.equal(base.halt, 0);
const added = Buffer.from(";" + "x".repeat(65536) + "\n");
assert.ok(source.length + added.length < INPUT_BYTES);
const grown = compileWith(hosted, Buffer.concat([source, added]));
assert.equal(grown.halt, 0);
assert.equal(sha256(grown.output), sha256(base.output));
const map = compileWith(hosted, Buffer.concat([Buffer.from("(target map2)\n"), source]));
assert.equal(map.halt, 0);
assert.ok(OUTPUT_BYTES >= map.output.length * 1.25);
console.log(`RESULT PASS hosted compiler: ${INPUT_BYTES - source.length} input bytes and ${OUTPUT_BYTES - map.output.length} fine-map output bytes free`);
