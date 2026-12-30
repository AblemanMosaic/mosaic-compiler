// Run each standalone bounded-stream source with a fresh WebAssembly instance per frame.
// qualify.py --no-gcc compares these answers with the native programs it compiled.
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const W = require("../wasm/sh2-wasm-f64-strict.js");

const [jobsFile, resultsFile] = process.argv.slice(2);
if (!jobsFile || !resultsFile) throw new Error("usage: standalone_reference.mjs JOBS RESULTS");
const rows = [];
for (const job of JSON.parse(fs.readFileSync(jobsFile, "utf8"))) {
  const compiled = W.compile(job.source);
  if (compiled.effects !== "bounded_stream") throw new Error("non-standalone job " + job.id);
  rows.push({id: job.id, frames: job.frames.map(hex => {
    const {halt, output} = W.instantiate(compiled).run(Buffer.from(hex, "hex"));
    return [halt, Buffer.from(output).toString("hex")];
  })});
}
fs.writeFileSync(resultsFile, JSON.stringify(rows) + "\n");
