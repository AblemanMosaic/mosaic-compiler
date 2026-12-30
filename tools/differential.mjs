// Seeded three-way differential testing with automatic source and input reduction.
// node tools/differential.mjs [--seed N] [--cases N] [--self-test]
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {wasmCompiler, compileWith, SOURCE} from "./bootstrap.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const W = createRequire(import.meta.url)(path.join(root, "wasm/sh2-wasm-f64-strict.js"));
const sourceOf = operations => `(module differential (profile sh2) (entry main)\n` +
  ` (fuel 10000) (effects bounded_stream) (input 8) (output 8)\n` +
  ` (fn main (params) (locals (x u64)) (returns u64)\n` +
  `  (block (assign x (getword input byte (u64 0)))\n` +
  operations.map(x => `   ${x}`).join("\n") +
  `\n   (putword output byte (u64 0) x) (return (u64 8)))))\n`;
const reduce = async (parts, interesting) => {
  let kept = [...parts], width = 2;
  while (kept.length) {
    const size = Math.ceil(kept.length / width);
    let changed = false;
    for (let at = 0; at < kept.length; at += size) {
      const candidate = kept.slice(0, at).concat(kept.slice(at + size));
      if (await interesting(candidate)) {
        kept = candidate;
        width = Math.max(2, width - 1);
        changed = true;
        break;
      }
    }
    if (!changed) {
      if (width >= kept.length) break;
      width = Math.min(kept.length, width * 2);
    }
  }
  return kept;
};
const minimize = async (ops, input, mismatch, observe) => {
  const reduced = await reduce(ops, candidate => observe(candidate, input) === mismatch);
  const smallInput = Buffer.from(input);
  for (let k = 0; k < smallInput.length; k++) {
    const before = smallInput[k];
    smallInput[k] = 0;
    if (observe(reduced, smallInput) !== mismatch) smallInput[k] = before;
  }
  return {reduced, smallInput};
};
const fail = message => { throw new Error(message); };
let seed = 20261226, cases = 100, selfTest = false;
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a === "--seed") seed = Number(process.argv[++i]);
  else if (a === "--cases") cases = Number(process.argv[++i]);
  else if (a === "--self-test") selfTest = true;
  else fail(`unknown option ${a}`);
}
if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff ||
    !Number.isSafeInteger(cases) || cases < 1 || cases > 10000) fail("seed or cases out of range");
if (selfTest) {
  const mock = (ops, input) => ops.includes("b") && ops.includes("e") && input[1] === 9 ? "synthetic mismatch" : null;
  const {reduced, smallInput} = await minimize(["a", "b", "c", "d", "e"],
    Buffer.from([7, 9, 11]), "synthetic mismatch", mock);
  if (reduced.join("") !== "be" || smallInput.toString("hex") !== "000900")
    fail("reducer failed to minimize source and input");
  console.log("RESULT PASS source and input reduction check");
  process.exit(0);
}
let state = seed >>> 0;
const next = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0);
const operations = ["add", "sub", "mul", "band", "bor", "bxor", "shl", "lshr"];
if (process.platform !== "win32" && process.platform !== "linux")
  fail("native differential runs support Windows and Linux");
const compiler = wasmCompiler(root, process.platform === "linux" ?
  "source/growable-compiler-v1.hlir" : SOURCE);
const wasmCompilerInstance = process.platform === "linux" ? wasmCompiler(root, SOURCE) : compiler;
const binary = path.join(root, "build", process.platform === "win32" ?
  "differential-program.exe" : "differential-program");
fs.mkdirSync(path.dirname(binary), {recursive: true});
const seenOperations = new Set();
function observe(ops, input) {
  const source = sourceOf(ops);
  const reference = W.compile(source);
  const wasm = compileWith(wasmCompilerInstance, Buffer.from("(target wasm)\n" + source));
  if (wasm.halt || !Buffer.from(wasm.output).equals(Buffer.from(reference.bytes)))
    return "wasm bytes";
  const native = compileWith(compiler, Buffer.from(source));
  if (native.halt) return `native compile ${native.halt}`;
  fs.writeFileSync(binary, native.output);
  if (process.platform !== "win32") fs.chmodSync(binary, 0o755);
  const ran = spawnSync(binary, [], {input, maxBuffer: 1 << 20});
  const expected = W.instantiate(reference).run(input);
  if (ran.error) return `native process ${ran.error.code}`;
  if (ran.status !== expected.halt) return `halt ${ran.status} ${expected.halt}`;
  if (!Buffer.from(ran.stdout).equals(Buffer.from(expected.output))) return "output bytes";
  return null;
}
for (let index = 0; index < cases; index++) {
  const input = Buffer.alloc(8);
  for (let k = 0; k < 8; k++) input[k] = next() >>> 24;
  const ops = Array.from({length: 4 + (next() >>> 16) % 17}, () => {
    const op = operations[(next() >>> 16) % operations.length];
    seenOperations.add(op);
    const value = op === "shl" || op === "lshr" ? (next() >>> 16) % 64 : next();
    return `(assign x (${op} x (u64 ${value})))`;
  });
  const mismatch = observe(ops, input);
  if (mismatch === null) continue;
  const {reduced, smallInput} = await minimize(ops, input, mismatch, observe);
  const prefix = path.join(root, "build", `differential-failure-${seed}-${index}`);
  fs.writeFileSync(prefix + ".hlir", sourceOf(reduced));
  fs.writeFileSync(prefix + ".input", smallInput);
  fs.writeFileSync(prefix + ".json", JSON.stringify({seed, index, mismatch,
    operations_before: ops.length, operations_after: reduced.length,
    input_hex: smallInput.toString("hex")}) + "\n");
  console.error(`RESULT FAIL ${mismatch}; reduced case at ${prefix}`);
  process.exit(1);
}
console.log(`RESULT PASS ${cases} differential programs, seed ${seed}, ${seenOperations.size}/8 operations, native and WebAssembly agreed`);
