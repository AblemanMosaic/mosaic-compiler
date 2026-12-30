// Source-language locations joined to Tessera map2 byte ranges.
// node tools/source-locations.mjs LANGUAGE FILE [--target wasm|win64|linux]
//   [--engine hosted|native|compare] [--compiler PATH|node]
// Calima, Scheme, BASIC, Forth and COBOL preserve semantic-unit lines; bounded Go/Python/Rust/Haskell profiles
// align their one-unit-per-line source to canonical Calima. C preserves expression, statement
// and function origins in memory; compiler-generated helper forms are marked separately.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {fileURLToPath} from "node:url";
import {compileFrontend, originAt} from "./frontend.mjs";
import {mapOf} from "./sourcemap.mjs";
import {compilerEngine} from "./compiler-engine.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export async function sourceLocations(source, language, target = "wasm", compiler = null, runner = null) {
  if (language === "Tessera") throw new RangeError("Tessera uses tools/sourcemap.mjs");
  const compiled = compileFrontend(source, language);
  const {tessera} = compiled;
  const mapped = await mapOf(tessera, target, compiler, ROOT, true, runner);
  if (mapped.refused !== undefined) throw new Error("Tessera map refused: " + mapped.refused);
  const entries = [];
  for (const entry of mapped.entries) {
    const origin = originAt(compiled, entry.source);
    if (language === "C") {
      entries.push({kind: entry.kind, sourceLine: origin?.sourceLine ?? null,
        sourceColumn: origin?.sourceColumn ?? null, generatedLine: entry.line,
        generatedColumn: entry.column, from: entry.from, to: entry.to,
        precision: origin?.precision ?? "generated"});
      continue;
    }
    if (origin) entries.push({kind: entry.kind, sourceLine: origin.sourceLine,
      sourceColumn: origin.sourceColumn, generatedLine: entry.line, generatedColumn: entry.column,
      from: entry.from, to: entry.to, precision: "semantic-unit"});
  }
  return {schema: "mosaic.source-locations.v1", language, target,
    outputBytes: mapped.output.length, outputSha256: crypto.createHash("sha256").update(mapped.output).digest("hex"), entries};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [language, file, ...rest] = process.argv.slice(2);
    if (!language || !file) throw new Error("usage: node tools/source-locations.mjs LANGUAGE FILE [--target wasm|win64|linux] [--engine hosted|native|compare] [--compiler PATH|node]");
    let target = "wasm", compiler = null, engineMode = null;
    for (let i = 0; i < rest.length; i += 2) {
      if (rest[i] === "--target") target = rest[i + 1];
      else if (rest[i] === "--compiler") compiler = rest[i + 1];
      else if (rest[i] === "--engine") engineMode = rest[i + 1];
      else throw new Error("unknown option " + rest[i]);
    }
    if (!["wasm", "win64", "linux"].includes(target)) throw new Error("unknown target " + target);
    const engine = engineMode ? compilerEngine(ROOT, target, engineMode, compiler) : null;
    try { console.log(JSON.stringify(await sourceLocations(fs.readFileSync(file, "utf8"), language, target,
      engine ? "node" : compiler, engine?.run))); }
    finally { engine?.dispose(); }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
