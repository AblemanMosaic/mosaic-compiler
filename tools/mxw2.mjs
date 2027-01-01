// Host adapter for a portable Tessera emitter. No device, assembler or signing access.
import fs from "node:fs";
import {createRequire} from "node:module";
const W = createRequire(import.meta.url)("../wasm/sh2-wasm-f64-strict.js");
const ops = ["and", "xor", "or", "add", "sub", "min", "max", "prefix_xor", "prefix_sum", "left", "right"];

export function encode(pipeline) {
  if (!Array.isArray(pipeline) || pipeline.length < 1 || pipeline.length > 10)
    throw new Error("expected 1..10 pipeline stages");
  const input = [];
  for (const pair of pipeline) {
    if (!Array.isArray(pair) || pair.length !== 2) throw new Error("expected [operation, operand]");
    const [op, k] = pair;
    const id = ops.indexOf(op);
    if (id < 0 || !Number.isInteger(k) || k < 0 || k > 255) throw new Error("invalid operation or byte");
    input.push(id, k);
  }
  return Buffer.from(input);
}

let emitter;
export function compile(pipeline) {
  const input = encode(pipeline);
  if (!emitter) {
    const source = fs.readFileSync(new URL("../source/esp32-mxw2.hlir", import.meta.url), "ascii");
    emitter = W.instantiate(W.compile(source));
  }
  const result = emitter.run(input);
  if (result.halt) throw new Error("MXW2 refused pipeline, check shift range and accumulator count");
  return Buffer.from(result.output);
}

export function main(args) {
  if (args.length !== 3 || args[1] !== "-o") {
    console.error("usage: node tools/mosaic.mjs mxw2 PIPELINE.json -o MODULE.mxw");
    return 2;
  }
  try {
    const bytes = compile(JSON.parse(fs.readFileSync(args[0], "utf8")));
    fs.writeFileSync(args[2], bytes, {flag: "wx"});
    return 0;
  } catch (e) {
    console.error("mxw2: " + e.message);
    return 1;
  }
}
