// The r006 forms (signed integers, checked arithmetic, sdiv srem ashr, get32 put32, cap, bnot,
// up to 12 parameters) three ways: every generated program is compiled by the strict JavaScript
// target, by the compiler with (target wasm) and by the compiler natively. The wasm bytes must be
// equal; the native program's output and halt must equal the JavaScript target's run; a source
// one refuses, all refuse.
//
//   node tests/r006_kit.mjs <compiler.exe> [--all]
//
// Without --all one program in nine is run (and all of the hand-written ones at the end).
import {createRequire} from "node:module";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const require = createRequire(import.meta.url);
const W = require("../wasm/sh2-wasm-f64-strict.js");
const EXE = process.argv[2];
if (!EXE) { console.error("usage: node tests/r006_kit.mjs <compiler.exe> [--all]"); process.exit(2); }
const every = (await import("./r006_cases.mjs")).default;
const cases = process.argv.includes("--all") ? every : every.filter((c, k) => k % 9 === 0 || k > every.length - 120);
const work = fs.mkdtempSync(path.join(os.tmpdir(), "r006-kit-"));
const program = path.join(work, "p.exe");
const tally = {results: 0, halts: 0, refusals: 0};
let bad = 0, n = 0;
const input = new Uint8Array([1,2,3,4,5,6,7,8]);
for (const [body, extra = ""] of cases) {
  n++;
  const src = `(module t (profile sh2) (entry main) (fuel 100000) (effects bounded_stream) (input 64) (output 64)
 (arena ba 16 (bytes)) (arena ra 4 (record (v i32) (w i64) (b u8))) (arena ca 16 (record (byte u8))) (data dd (hex 0102030405060708090a))
 (define mone (i32 -1)) ${extra}
 (fn main (params) (locals (x i64) (y i32) (u u64) (w u32)) (returns u64) (block ${body} (return (u64 8)))))`;
  let js, jsBytes = null;
  try { const c = W.compile(src); jsBytes = Buffer.from(c.bytes); const r = W.instantiate(c).run(input); js = r.halt ? "halt " + r.halt : Buffer.from(r.output).toString("hex") + " fuel " + r.used; }
  catch (e) { js = "REFUSED"; }
  const wc = spawnSync(EXE, [], {input: "(target wasm)\n" + src});
  const wasmOk = wc.status === 0 ? (jsBytes && Buffer.compare(wc.stdout, jsBytes) === 0 ? "same" : "DIFFERENT BYTES") : "REFUSED";
  const nc = spawnSync(EXE, [], {input: src});
  let nat;
  if (nc.status !== 0) nat = "REFUSED";
  else {
    fs.writeFileSync(program, nc.stdout);
    const r = spawnSync(program, [], {input: Buffer.from(input)});
    nat = r.status ? "halt " + r.status : Buffer.from(r.stdout).toString("hex");
  }
  const jsCore = js.replace(/ fuel .*/, "");
  const ok = (js === "REFUSED" ? wasmOk === "REFUSED" && nat === "REFUSED" : wasmOk === "same" && nat === jsCore);
  if (js === "REFUSED") tally.refusals++; else if (js.startsWith("halt")) tally.halts++; else tally.results++;
  if (!ok) { bad++; if (bad < 12) console.log("BAD", body.slice(0, 110), "| js", js.slice(0, 40), "| wasm", wasmOk, wc.status, "| native", nat.slice(0, 40), nc.status); }
}
console.log((bad ? "RESULT FAIL " + bad + " of " : "RESULT PASS ") + n + " programs three ways: " + tally.results + " results, " + tally.halts + " halts, " + tally.refusals + " refusals");
process.exit(bad ? 1 : 0);
