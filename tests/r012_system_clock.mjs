// An optional declared monotonic clock in a standalone system module.
import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {win64Before} from "./win64_before.mjs";

const require = createRequire(import.meta.url);
const W = require("../wasm/sh2-wasm-f64-strict.js");
const Plain = require("../wasm/sh2-wasm-f64.js");
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const compiler = path.resolve(process.argv[2] || path.join(root, "build/mosaic-compiler.exe"));
const source = fs.readFileSync(path.join(root, "tests/system_clock.hlir"), "utf8");
const work = path.join(root, "build/system-clock-test");
fs.mkdirSync(work, {recursive: true});
let checks = 0;
const check = (condition, label) => { checks++; if (!condition) throw Error(label); };
const compile = text => spawnSync(compiler, [], {input: text, maxBuffer: 1 << 26});
const digest = bytes => crypto.createHash("sha256").update(bytes).digest("hex");

const oldSource = fs.readFileSync(path.join(root, "tests/system_console.hlir"), "utf8");
const oldNative = compile(oldSource);
const oldHash = process.platform === "win32"
  ? "ef2d90fff7b8fed637f7eddd00459a45ea81b63b4d12eaac25276f57901f6594"
  : "d47b21ddb87146ae392e10ea623a603e906a875877b5835d850a44413866a7cd";
check(oldNative.status === 0 && digest(win64Before(oldNative.stdout)) === oldHash, "r011 console native bytes stay fixed");
const oldWasm = compile("(target wasm)\n" + oldSource);
check(oldWasm.status === 0 && digest(oldWasm.stdout) === "e72bbdc0846ed81d7f9403f3d9d7f2eeeabdffd7062f389a237386840fabec6f",
      "r011 console WebAssembly bytes stay fixed");

const strict = W.compile(source), plain = Plain.compile(source);
check(strict.effects === "system", "system effect");
check(Buffer.compare(Buffer.from(strict.bytes), Buffer.from(plain.bytes)) === 0, "JS targets agree");
const compiledWasm = compile("(target wasm)\n" + source);
check(compiledWasm.status === 0 && Buffer.compare(compiledWasm.stdout, Buffer.from(strict.bytes)) === 0,
      "self-hosted compiler agrees with JS on WebAssembly");

let instance, called = 0, written = Buffer.alloc(0);
instance = W.instantiate(strict, {mosaic_platform: {
  console_read: () => { throw Error("unused console_read"); },
  console_write(at, size) {
    written = Buffer.from(instance.memory().slice(at, at + size));
    return BigInt(size);
  },
  clock_ms() { return BigInt(41 + called++); },
}});
const result = instance.run(new Uint8Array(0));
check(result.halt === 0 && written.length === 13 && written.subarray(0, 5).toString() === "clock" &&
      written.readBigUInt64LE(5) === 41n && called === 2, "WebAssembly clock calls and value");

const native = compile(source);
check(native.status === 0 && native.stdout.length > 0, "native compiler accepts declared clock");
const file = path.join(work, process.platform === "win32" ? "clock.exe" : "clock.elf");
fs.writeFileSync(file, native.stdout);
if (process.platform !== "win32") fs.chmodSync(file, 0o755);
const run = spawnSync(file, [], {timeout: 10000, maxBuffer: 1 << 20});
check(run.status === 0 && run.stdout.length === 13 && run.stdout.subarray(0, 5).toString() === "clock" &&
      run.stdout.readBigUInt64LE(5) > 0n && run.stderr.length === 0,
      `native clock: status ${run.status}, stdout ${run.stdout.toString("hex")}, stderr ${run.stderr}`);

for (const [bad, category] of [[source.replace("(bind clock_ms", "(bind wall_ms"), 20],
                               [source.replace("(bind clock_ms (class source)", "(bind clock_ms (class sink)"), 15]]) {
  let refused = false;
  try { W.compile(bad); } catch { refused = true; }
  check(refused, "JS target refuses undeclared clock shape");
  const value = compile(bad);
  check(value.status !== 0 && (value.status & 255) === category && value.stdout.length === 0,
        "self-hosted compiler refuses undeclared clock shape");
}
console.log(`RESULT PASS ${checks} checks: declared system clock on ${process.platform}`);
