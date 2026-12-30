import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import * as Calima from "../calima/calima.mjs";
import {prng, randomProgram9, write} from "../calima/generate.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const seed = Number(process.argv[2] ?? 20261231);
const candidates = Number(process.argv[3] ?? 120);
const requestedFunctions = process.argv[4] === undefined ? undefined : Number(process.argv[4]);
const rng = prng(seed);
const work = fs.mkdtempSync(path.join(os.tmpdir(), "mosaic-calima-multi-"));
const sourcePath = path.join(work, "case.calima");
const outputPath = path.join(work, "case.hlir");
const record = {seed, candidates, functions: requestedFunctions ?? 2,
  retained: 0, matched: 0, missing: 0,
  lowering: 0, first: []};
try {
  for (let i = 0; i < candidates; i++) {
    const ast = randomProgram9(rng, requestedFunctions);
    if (ast.functions.length !== record.functions) continue;
    const source = write(ast, rng, "loose");
    if (Buffer.byteLength(source) > 65536) continue;
    let expected;
    try { expected = Calima.toTessera(Calima.parse(source)); }
    catch { continue; }
    record.retained++;
    fs.writeFileSync(sourcePath, source);
    const args = process.platform === "win32" ?
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(root, "native/build-calima.ps1"),
        "-Source", sourcePath, "-Output", outputPath, "-Mode", "lower"] :
      [path.join(root, "native/build-calima.sh"), sourcePath, outputPath, "--lower"];
    const result = spawnSync(process.platform === "win32" ? "powershell.exe" : "bash", args,
      {cwd: root, encoding: "utf8", maxBuffer: 1 << 20});
    if (result.status !== 0) {
      record.missing++;
      if (record.first.length < 3) record.first.push({index: i, kind: "missing",
        status: result.status, error: result.stderr.slice(0, 500), source});
      continue;
    }
    if (fs.readFileSync(outputPath, "utf8") !== expected) {
      record.lowering++;
      if (record.first.length < 3) record.first.push({index: i, kind: "lowering", source});
    } else record.matched++;
  }
} finally { fs.rmSync(work, {recursive: true, force: true}); }
console.log(JSON.stringify(record));
if (record.missing || record.lowering) process.exitCode = 1;
else console.log(`RESULT PASS ${record.matched} retained-accepted multi-function programs on ${process.platform}`);
