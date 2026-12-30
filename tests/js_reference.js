// The specification side of the W3 comparison: compile sources with wasm/sh2-wasm-f64.js
// (default options) and report, per source, the module bytes or the refusal.
// Usage: node js_reference.js <list file of .hlir paths> <out dir> [target file in wasm/]
//   writes <out dir>/<k>.wasm for accepted sources and prints one JSON line per source:
//   {"k", "path", "accepted": true, "bytes", "sha256"} or {"k", "path", "accepted": false, "error"}
// A leading (target wasm) form is not part of what the JS target reads: it is stripped.
// The JS target runs in a worker with a 256 MB stack. Before r009 its walks were recursive and
// Node's default stack overflowed near nesting 2,700; since r009 they are not, and its own rule
// (nesting up to 4095) decides with any stack. The worker is kept as it was.
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const {Worker, isMainThread, workerData} = require("worker_threads");

if (isMainThread) {
  const [listFile, outDir, target = "sh2-wasm-f64.js"] = process.argv.slice(2);
  const worker = new Worker(__filename, {workerData: {listFile, outDir, target}, resourceLimits: {stackSizeMb: 256}});
  worker.on("error", error => { console.error(error); process.exitCode = 2; });
} else {
  const W = require(path.join(__dirname, "..", "wasm", path.basename(workerData.target)));
  const {listFile, outDir} = workerData;
  fs.mkdirSync(outDir, {recursive: true});
  const paths = fs.readFileSync(listFile, "utf8").split(/\r?\n/).filter(Boolean);
  const lines = [];
  paths.forEach((p, k) => {
    let text = fs.readFileSync(p, "latin1");
    const m = /^(?:\s|;[^\n]*)*\(\s*target\s+wasm\s*\)/.exec(text);
    if (m) text = text.slice(m[0].length);
    try {
      const compiled = W.compile(text);
      const bytes = Buffer.from(compiled.bytes);
      fs.writeFileSync(path.join(outDir, k + ".wasm"), bytes);
      lines.push(JSON.stringify({k, path: p, accepted: true, bytes: bytes.length,
        sha256: crypto.createHash("sha256").update(bytes).digest("hex")}));
    } catch (error) {
      lines.push(JSON.stringify({k, path: p, accepted: false, error: String(error.message || error).slice(0, 200)}));
    }
  });
  // A single writeSync to a pipe can accept just part of a large batch.
  process.stdout.write(lines.join("\n") + "\n");
}
