// The Calima examples through the compiler itself: each is lowered to Tessera by calima/calima.mjs,
// then compiled natively and with (target wasm). The wasm bytes must equal the JavaScript target's;
// the native program, given the same input (the argument words, or the input bytes of a program with
// effects input), must give the JavaScript target's output and halt.
// Then the same for 40 random programs of the forms Calima gained in r009 (f64, arrays, bytes in and
// out, for), from the seeded generator in calima/generate.mjs, three runs each.
//
//   node tests/calima_native.mjs <compiler.exe>
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {parse, check, print, toTessera, entryOf, effectsOf, inputOf} from "../calima/calima.mjs";
import {prng, randomProgram9, randomArguments9} from "../calima/generate.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const W = createRequire(import.meta.url)(path.join(ROOT, "wasm", "sh2-wasm-f64-strict.js"));
const EXE = process.argv[2];
if (!EXE) { console.error("usage: node tests/calima_native.mjs <compiler.exe>"); process.exit(2); }
const expected = JSON.parse(fs.readFileSync(path.join(ROOT, "calima", "examples", "EXPECTED.json"), "utf8"));
const work = fs.mkdtempSync(path.join(os.tmpdir(), "calima-native-"));
let checks = 0;
const bad = [];
for (const [name, sets] of Object.entries(expected)) {
  const ast = parse(fs.readFileSync(path.join(ROOT, "calima", "examples", name), "utf8"));
  check(ast);
  const text = toTessera(ast);
  const compiled = W.compile(text);
  const asWasm = spawnSync(EXE, [], {input: "(target wasm)\n" + text});
  checks++;
  if (asWasm.status !== 0 || Buffer.compare(asWasm.stdout, Buffer.from(compiled.bytes)) !== 0) bad.push(name + ": (target wasm) bytes differ");
  const native = spawnSync(EXE, [], {input: text});
  checks++;
  if (native.status !== 0) { bad.push(name + ": refused natively, exit " + native.status); continue; }
  const program = path.join(work, name.replace(/\W/g, "_") + ".exe");
  fs.writeFileSync(program, native.stdout);
  fs.chmodSync(program, 0o755);
  for (const set of sets) {
    // one byte per argument for a program with effects input; else one 8-byte word per argument:
    // the 64 bits of an f64 for an f64 parameter, the low 64 bits of the integer for any other
    const entry = entryOf(ast);
    const bytes = effectsOf(entry).input !== undefined;
    const input = Buffer.alloc(bytes ? set.args.length : 8 * set.args.length);
    set.args.forEach((a, k) => {
      if (bytes) input[k] = Number(a);
      else if (entry.params[k] && entry.params[k].type === "f64") input.writeDoubleLE(Number(a), 8 * k);
      else input.writeBigUInt64LE(BigInt.asUintN(64, BigInt(a)), 8 * k);
    });
    if (input.length > compiled.inputCap) continue;      // more arguments than the entry takes: the JS runner's own refusal
    const js = W.instantiate(compiled).run(new Uint8Array(input));
    const ran = spawnSync(program, [], {input});
    checks++;
    const same = js.halt ? ran.status === js.halt && ran.stdout.length === 0 : ran.status === 0 && Buffer.compare(ran.stdout, Buffer.from(js.output)) === 0;
    if (!same) bad.push(name + " " + JSON.stringify(set.args) + ": native exit " + ran.status + " " + ran.stdout.toString("hex") + ", JS target halt " + js.halt);
  }
  if (name === "hex_bytes.calima") {
    for (const length of [0, 1, 31, 257, 4096]) {
      const input = Buffer.from(Array.from({length}, (_, k) => (k * 73 + length * 19) & 255));
      const want = Buffer.from(input.toString("hex"), "ascii");
      const js = W.instantiate(compiled).run(new Uint8Array(input));
      const ran = spawnSync(program, [], {input});
      checks += 2;
      if (js.halt || Buffer.compare(Buffer.from(js.output), want) !== 0)
        bad.push(name + " length " + length + ": WebAssembly differs from Buffer hex");
      if (ran.status !== 0 || Buffer.compare(ran.stdout, want) !== 0)
        bad.push(name + " length " + length + ": native differs from Buffer hex");
    }
  }
}
const rng = prng(20260109);
for (let k = 0; k < 40; k++) {
  const name = "random r009 program " + k;
  const ast = check(parse(print(randomProgram9(rng))));
  const text = toTessera(ast);
  const compiled = W.compile(text);
  const asWasm = spawnSync(EXE, [], {input: "(target wasm)\n" + text});
  checks++;
  if (asWasm.status !== 0 || Buffer.compare(asWasm.stdout, Buffer.from(compiled.bytes)) !== 0) bad.push(name + ": (target wasm) bytes differ");
  const native = spawnSync(EXE, [], {input: text});
  checks++;
  if (native.status !== 0) { bad.push(name + ": refused natively, exit " + native.status); continue; }
  const program = path.join(work, "random9_" + k + ".exe");
  fs.writeFileSync(program, native.stdout);
  fs.chmodSync(program, 0o755);
  for (let j = 0; j < 3; j++) {
    const args = randomArguments9(rng, entryOf(ast));
    const given = inputOf(ast, args);
    if (given.halt) continue;                            // an argument with no word of its parameter's signedness
    const js = W.instantiate(compiled).run(given.input);
    const ran = spawnSync(program, [], {input: Buffer.from(given.input)});
    checks++;
    const same = js.halt ? ran.status === js.halt && ran.stdout.length === 0 : ran.status === 0 && Buffer.compare(ran.stdout, Buffer.from(js.output)) === 0;
    if (!same) bad.push(name + " (" + args.join(", ") + "): native exit " + ran.status + " " + ran.stdout.toString("hex") + ", JS target halt " + js.halt + "\n" + print(ast));
  }
}
for (const line of bad.slice(0, 20)) console.log("DIFFERS " + line);
console.log((bad.length ? "RESULT FAIL " : "RESULT PASS ") + checks + " checks, " + bad.length + " differ");
process.exit(bad.length ? 1 : 0);
