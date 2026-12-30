// The Mosaic Polyglot C front end (polyglot/) through the compiler itself, and against GCC.
//
//   node tests/r010_polyglot.mjs <compiler.exe>
//
// For every example in polyglot/examples, every probe in polyglot/probes.mjs and the two MCIR
// fixtures written by the Polyglot pipeline (polyglot/fixtures):
//  1. three-way: the module the compiler writes with (target wasm) is byte for byte the JS
//     target's; the native program, run on each input, gives the JS target's output and halt;
//  2. the native program gives the recorded result of examples/EXPECTED.json (taken from GCC
//     builds of the original C) and the probes' worked values;
//  3. the same on seeded random inputs (native against the JS target);
//  4. GCC as an independent reference: each example (and each probe whose behaviour C defines)
//     is built from its C source with `gcc -std=c11 -O2`, run on the same inputs, the recorded
//     ones and the random ones, and compared with the native Mosaic program: same output when
//     the C program exits 0; when it exits with a status, the Mosaic program halts with that
//     status (a halted run has no output, so the C program's output is not compared then); for
//     status=byte programs the Mosaic output is the C output followed by the status byte.
//     Without `gcc` on the PATH this part is skipped and the reason printed; the rest runs.
//
// Prints one RESULT PASS n checks line, or RESULT FAIL; exit code 0 or 1.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {compileFile, compileC, lower} from "../polyglot/pgc.mjs";
import {PROBES} from "../polyglot/probes.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const W = createRequire(import.meta.url)(path.join(ROOT, "wasm", "sh2-wasm-f64-strict.js"));
const EXE = process.argv[2];
if (!EXE) { console.error("usage: node tests/r010_polyglot.mjs <compiler.exe>"); process.exit(2); }
const POLY = path.join(ROOT, "polyglot");
const work = fs.mkdtempSync(path.join(os.tmpdir(), "r010-polyglot-"));
const suffix = process.platform === "win32" ? ".exe" : "";
let checks = 0;
const bad = [];
const check = (good, what) => { checks++; if (!good) bad.push(what); return good; };

// seeded random inputs, of a shape each example reads
let seed = 20261225;
const rand = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
const pick = (alphabet, n) => Buffer.from(Array.from({length: n}, () => alphabet.charCodeAt(rand(alphabet.length))));
const bytes = (n) => Buffer.from(Array.from({length: n}, () => rand(256)));
const RANDOM = {
  "format_decimal.c": () => Buffer.concat([pick("0123456789", rand(21)), Buffer.from("\n")]),
  "crc8.c": () => bytes(rand(3000)),
  "crc32.c": () => bytes(rand(3000)),
  "adler32.c": () => bytes(rand(12000)),
  "aes128.c": () => bytes(rand(4) ? 32 : rand(32)),
  "csv.c": () => pick("ab,,\"\"\n\r ", rand(400)),
  "ini.c": () => pick("ab=:;#[] \n", rand(300)),
  "records.c": () => Buffer.from(Array.from({length: rand(12)}, () => pick("abcXY", 1 + rand(9)).toString() + " " + (rand(3) ? "" : "-") + rand(1000000) + "\n").join("")),
  "csv_shape.c": () => pick("ab,\n", rand(400)),
  "calc.c": () => pick("0123456789+-*/%() \n", rand(200)),
};
const RANDOM_RUNS = 6;

function threeWay(name, tessera, inputs) {
  const compiled = W.compile(tessera);
  const asWasm = spawnSync(EXE, [], {input: "(target wasm)\n" + tessera, maxBuffer: 1 << 26});
  check(asWasm.status === 0 && Buffer.compare(asWasm.stdout, Buffer.from(compiled.bytes)) === 0, name + ": (target wasm) bytes differ from the JS target's");
  const native = spawnSync(EXE, [], {input: tessera, maxBuffer: 1 << 26});
  if (!check(native.status === 0, name + ": refused natively, exit " + native.status)) return null;
  const program = path.join(work, name.replace(/\W/g, "_") + suffix);
  fs.writeFileSync(program, native.stdout);
  fs.chmodSync(program, 0o755);
  const results = [];
  for (const input of inputs) {
    const js = W.instantiate(compiled).run(new Uint8Array(input));
    const ran = spawnSync(program, [], {input, maxBuffer: 1 << 26});
    const same = js.halt ? ran.status === js.halt && ran.stdout.length === 0 : ran.status === 0 && Buffer.compare(ran.stdout, Buffer.from(js.output)) === 0;
    check(same, name + " on " + JSON.stringify(input.toString("latin1").slice(0, 40)) + ": native exit " + ran.status + " " + ran.stdout.toString("hex").slice(0, 40) + ", JS target halt " + js.halt + " " + Buffer.from(js.output).toString("hex").slice(0, 40));
    results.push({halt: ran.status, output: ran.stdout});
  }
  return results;
}

const gccVersion = process.env.MOSAIC_NO_GCC === "1" ? {status: 1, error: {code: "MOSAIC_NO_GCC"}} : spawnSync("gcc", ["--version"], {encoding: "utf8"});
const gcc = gccVersion.status === 0 ? gccVersion.stdout.split("\n")[0] : null;
function gccRun(name, source, inputs, status) {
  const exe = path.join(work, "gcc_" + name.replace(/\W/g, "_") + suffix);
  const src = path.join(work, "gcc_" + name.replace(/\W/g, "_") + ".c");
  fs.writeFileSync(src, source);
  const built = spawnSync("gcc", ["-std=c11", "-O2", "-o", exe, src, path.join(POLY, "gcc_binmode.c")], {encoding: "utf8"});
  if (!check(built.status === 0, name + ": gcc did not build it: " + (built.stderr || "").slice(0, 300))) return null;
  // what the Mosaic program must give, read from the GCC run
  return inputs.map((input) => {
    const r = spawnSync(exe, [], {input, maxBuffer: 1 << 26});
    if (status === "byte") return {halt: 0, output: Buffer.concat([r.stdout, Buffer.from([r.status & 255])])};
    return r.status === 0 ? {halt: 0, output: r.stdout} : {halt: r.status, output: Buffer.alloc(0)};
  });
}
const same = (a, b) => a.halt === b.halt && Buffer.compare(a.output, b.output) === 0;

let gccCompared = 0;
const expected = JSON.parse(fs.readFileSync(path.join(POLY, "examples", "EXPECTED.json"), "utf8"));
for (const [name, cases] of Object.entries(expected)) {
  const file = path.join(POLY, "examples", name);
  const source = fs.readFileSync(file, "latin1");
  const status = /\bstatus=byte\b/.test(source) ? "byte" : "exit";
  const {tessera} = compileFile(file);
  const recorded = cases.map((c) => (c.hex !== undefined ? Buffer.from(c.hex, "hex") : Buffer.from(c.input, "latin1")));
  const random = RANDOM[name] ? Array.from({length: RANDOM_RUNS}, RANDOM[name]) : [];
  const inputs = [...recorded, ...random];
  const mosaic = threeWay(name, tessera, inputs);
  if (!mosaic) continue;
  cases.forEach((c, k) => {
    const want = {halt: c.halt, output: c.output_hex !== undefined ? Buffer.from(c.output_hex, "hex") : Buffer.from(c.output, "latin1")};
    check(same(mosaic[k], want), name + " on recorded input " + k + ": native " + mosaic[k].halt + " " + mosaic[k].output.toString("latin1").slice(0, 60) + " where EXPECTED.json has " + want.halt);
  });
  if (gcc) {
    const ref = gccRun(name, source, inputs, status);
    if (ref) ref.forEach((r, k) => {
      gccCompared++;
      check(same(mosaic[k], r), name + " against gcc on " + JSON.stringify(inputs[k].toString("latin1").slice(0, 40)) + ": gcc gives " + r.halt + " " + r.output.toString("latin1").slice(0, 60) + ", Mosaic " + mosaic[k].halt + " " + mosaic[k].output.toString("latin1").slice(0, 60));
    });
  }
}

for (const [k, p] of PROBES.entries()) {
  const name = "probe " + k + " (" + p.name + ")";
  const tessera = compileC(p.src);
  const inputs = p.cases.map((c) => Buffer.from(c.input, "latin1"));
  const mosaic = threeWay(name, tessera, inputs);
  if (!mosaic) continue;
  p.cases.forEach((c, j) => check(same(mosaic[j], c.halt ? {halt: c.halt, output: Buffer.alloc(0)} : {halt: 0, output: Buffer.from(c.output)}), name + " on " + JSON.stringify(c.input) + ": native " + mosaic[j].halt + " [" + [...mosaic[j].output].join(",") + "]"));
  if (gcc && p.gcc) {
    const ref = gccRun("probe_" + k, p.src, inputs, /status=byte/.test(p.src) ? "byte" : "exit");
    if (ref) ref.forEach((r, j) => { gccCompared++; check(same(mosaic[j], r), name + " against gcc on " + JSON.stringify(p.cases[j].input)); });
  }
}

// the Polyglot pipeline's own MCIR files, through the compiler
for (const [file, value] of [["v28-pure-app.mcir", 55], ["v28-pure-app-edited.mcir", 66]]) {
  const tessera = lower(JSON.parse(fs.readFileSync(path.join(POLY, "fixtures", file), "latin1")), {bound: 100, status: "byte", name: "v28"});
  const mosaic = threeWay(file, tessera, [Buffer.alloc(0)]);
  if (mosaic) check(mosaic[0].halt === 0 && mosaic[0].output.length === 1 && mosaic[0].output[0] === value, file + ": native output is not the exit status " + value);
}

if (!gcc) console.log("SKIP gcc reference: gcc was not found on the PATH (" + (gccVersion.error ? gccVersion.error.code : "exit " + gccVersion.status) + "); the comparison with GCC-built programs did not run, everything else did");
else console.log("gcc reference: " + gcc + ", " + gccCompared + " runs compared");
for (const line of bad.slice(0, 20)) console.log("DIFFERS " + line);
console.log((bad.length ? "RESULT FAIL " : "RESULT PASS ") + checks + " checks, " + bad.length + " differ" + (gcc ? ", gcc compared " + gccCompared + " runs" : ", gcc comparison skipped"));
process.exit(bad.length ? 1 : 0);
