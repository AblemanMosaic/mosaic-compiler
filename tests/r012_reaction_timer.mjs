// A complete interactive Tessera application, with no host, assembler or linker.
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";

const require = createRequire(import.meta.url);
const W = require("../wasm/sh2-wasm-f64-strict.js");
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const compiler = path.resolve(process.argv[2] || path.join(root, "build/mosaic-compiler.exe"));
const source = fs.readFileSync(path.join(root, "apps/reaction_timer.hlir"), "utf8");
const work = path.join(root, "build/reaction-timer-test");
fs.mkdirSync(work, {recursive: true});
let checks = 0;
const check = (yes, label) => { checks++; if (!yes) throw Error(label); };
const compile = text => spawnSync(compiler, [], {input: text, maxBuffer: 1 << 26});
const prompt = "Press Enter, then time appears.\n";

const wasm = W.compile(source), compiledWasm = compile("(target wasm)\n" + source);
check(compiledWasm.status === 0 && Buffer.compare(compiledWasm.stdout, Buffer.from(wasm.bytes)) === 0,
      "WebAssembly compiler bytes");
let instance, calls = 0;
const output = [];
instance = W.instantiate(wasm, {mosaic_platform: {
  console_read(at, size) { instance.memory()[at] = 120; return 1n; },
  console_write(at, size) { output.push(Buffer.from(instance.memory().slice(at, at + size))); return BigInt(size); },
  clock_ms() { return BigInt(calls++ ? 152 : 100); },
}});
const result = instance.run(new Uint8Array(0));
check(result.halt === 0 && result.output.length === 0 && calls === 2 &&
      Buffer.concat(output).toString() === prompt + "elapsed_ms=00000000000000000052\n",
      "WebAssembly input, clock and display");

const native = compile(source);
check(native.status === 0 && native.stdout.length > 0, "native compiler output");
const file = path.join(work, process.platform === "win32" ? "reaction_timer.exe" : "reaction_timer.elf");
fs.writeFileSync(file, native.stdout);
if (process.platform !== "win32") fs.chmodSync(file, 0o755);
const run = spawnSync(file, [], {input: Buffer.from("x"), timeout: 10000, maxBuffer: 1 << 20});
check(run.status === 0 && /^elapsed_ms=[0-9]{20}\n$/.test(run.stdout.toString().slice(32)) &&
      run.stdout.toString().slice(0, 32) === prompt && run.stderr.length === 0,
      `native application: ${run.status}, ${run.stdout.toString("hex")}, ${run.stderr}`);
const eof = spawnSync(file, [], {input: Buffer.alloc(0), timeout: 10000, maxBuffer: 1 << 20});
check(eof.status === 13 && eof.stdout.toString() === prompt && eof.stderr.length === 0,
      "the application detects end of input");
console.log(`RESULT PASS ${checks} checks: GCC-free Tessera application on ${process.platform}`);
