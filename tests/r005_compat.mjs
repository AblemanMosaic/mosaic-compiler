// r006 must compile every r005 program to the bytes r005 gave, or refuse it with the same code.
//
//   node tests/r005_compat.mjs <compiler.exe>            check against tests/r005-outputs.json
//   node tests/r005_compat.mjs <r005 compiler.exe> --record   (how the table was made)
//
// The table holds, for every .hlir under tests/ and lib/ as it stood at r005, natively and with a
// leading (target wasm): the sha256 of the output, or the refusal's exit code.
// A source that uses a word reserved since r006 as a name is the one allowed difference; the
// table has none.
//
// The five bytes of x64 Windows programs that tests/win64_before.mjs lists have changed since.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {win64Before} from "./win64_before.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TABLE = path.join(ROOT, "tests", "r005-outputs.json");
const [exe, flag] = process.argv.slice(2);
if (!exe) { console.error("usage: node tests/r005_compat.mjs <compiler.exe> [--record]"); process.exit(2); }

function outcome(source, wasm) {
  const done = spawnSync(exe, [], {input: wasm ? Buffer.concat([Buffer.from("(target wasm)\n"), source]) : source, maxBuffer: 1 << 28});
  if (done.status !== 0) return "refused " + (done.status >>> 0);
  return crypto.createHash("sha256").update(win64Before(done.stdout)).digest("hex");
}
function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) walk(full, out);
    else if (name.endsWith(".hlir")) out.push(full);
  }
  return out;
}

if (flag === "--record") {
  const rows = {};
  for (const file of [...walk(path.join(ROOT, "tests")), ...walk(path.join(ROOT, "lib"))]) {
    const source = fs.readFileSync(file);
    rows[path.relative(ROOT, file).replace(/\\/g, "/")] = {
      source_sha256: crypto.createHash("sha256").update(source).digest("hex"), native: outcome(source, false), wasm: outcome(source, true)};
  }
  fs.writeFileSync(TABLE, JSON.stringify({schema: "mosaic.compiler.r005-outputs.v1", rows}, null, 1) + "\n");
  console.log("recorded " + Object.keys(rows).length + " sources");
} else {
  const {rows} = JSON.parse(fs.readFileSync(TABLE, "utf8"));
  let checks = 0, same = 0, refused = 0;
  const bad = [];
  for (const [name, want] of Object.entries(rows)) {
    const source = fs.readFileSync(path.join(ROOT, name));
    if (crypto.createHash("sha256").update(source).digest("hex") !== want.source_sha256) { bad.push(name + ": the source changed"); continue; }
    for (const mode of ["native", "wasm"]) {
      const got = outcome(source, mode === "wasm");
      checks++;
      if (got !== want[mode]) bad.push(name + " " + mode + ": " + got + ", r005 gave " + want[mode]);
      else if (got.startsWith("refused")) refused++; else same++;
    }
  }
  for (const line of bad.slice(0, 20)) console.log("DIFFERS " + line);
  console.log((bad.length ? "RESULT FAIL " : "RESULT PASS ") + checks + " checks: " + same + " outputs equal, " + refused + " refusals equal, " + bad.length + " differ");
  process.exit(bad.length ? 1 : 0);
}
