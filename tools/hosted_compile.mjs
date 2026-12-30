// Compile one source from stdin on any system using the source-built Windows compiler in WASM.
// This is used by the GCC-free Linux host-path check; it needs Node and no native seed.
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {wasmCompiler, compileWith, SOURCE} from "./bootstrap.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const compiler = wasmCompiler(root, SOURCE);
const result = compileWith(compiler, new Uint8Array(fs.readFileSync(0)));
if (result.halt) {
  process.stderr.write(`compiler refused ${result.halt} at ${result.offset}\n`);
  process.exitCode = result.halt;
} else {
  process.stdout.write(Buffer.from(result.output));
}
