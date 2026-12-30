// Batch the same body-validation envelopes through one reusable WASM instance.
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const W = createRequire(import.meta.url)("../wasm/sh2-wasm-f64-strict.js");
const compiled = W.compile(fs.readFileSync(path.join(root, "native/body_validator.hlir"), "latin1"));
const instance = W.instantiate(compiled);
const incoming = fs.readFileSync(0);
const answers = [];
for (let at = 0; at < incoming.length;) {
  if (at + 4 > incoming.length) throw Error("partial frame length");
  const length = incoming.readUInt32LE(at);
  at += 4;
  if (at + length > incoming.length) throw Error("partial frame body");
  const result = instance.run(incoming.subarray(at, at + length));
  if (result.halt || result.output.length !== (result.output[0] === 1 ? 120 : 2))
    throw Error(`validator halted ${result.halt}`);
  const header = Buffer.alloc(4);
  header.writeUInt32LE(result.output.length);
  answers.push(header, Buffer.from(result.output));
  at += length;
}
process.stdout.write(Buffer.concat(answers));
