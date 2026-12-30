// Build a Tessera frontend once with Mosaic and reuse its WebAssembly
// instance across the differential. Keep the strict compiler as an oracle.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {compilerEngine} from "./compiler-engine.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const W = createRequire(import.meta.url)("../wasm/sh2-wasm-f64-strict.js");

export function calimaStage(name) {
  const source = fs.readFileSync(path.join(root, "native", name + ".hlir"), "ascii");
  const engine = compilerEngine(root, "wasm", "native");
  try {
    const built = engine.run(Buffer.from("(target wasm)\n" + source));
    assert.equal(built.halt, 0, name);
    const strict = W.compile(source);
    assert.ok(Buffer.from(strict.bytes).equals(built.output), name + " WebAssembly bytes differ");
    return W.instantiate({...strict, module: new WebAssembly.Module(built.output)});
  } finally { engine.dispose(); }
}
