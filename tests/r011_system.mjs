// GCC-free whole-program system effect: direct OS console read/write on Windows or Linux,
// with the same declared binding calls in WebAssembly. Run with a native compiler path.
import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
const require = createRequire(import.meta.url);
const W = require("../wasm/sh2-wasm-f64-strict.js");
const Plain = require("../wasm/sh2-wasm-f64.js");
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const compiler = path.resolve(process.argv[2] || path.join(root, "build/mosaic-compiler.exe"));
const work = path.join(root, "build/system-test");
fs.mkdirSync(work, {recursive: true});
const source = fs.readFileSync(path.join(root, "tests/system_console.hlir"), "utf8");
const suffix = process.platform === "win32" ? ".exe" : ".elf";
let checks = 0;
const check = (yes, detail) => { checks++; if (!yes) throw new Error(detail); };
const compile = text => spawnSync(compiler, [], {input: text, maxBuffer: 1 << 26});
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex").slice(0, 16);
const detail = result => result.error ? result.error.message :
  `exit ${result.status}, ${result.stdout.length} bytes/${hash(result.stdout)}, stderr ${result.stderr.toString().slice(0, 160)}`;

const strict = W.compile(source), plain = Plain.compile(source);
check(strict.effects === "system", "strict target effect");
check(Buffer.compare(Buffer.from(strict.bytes), Buffer.from(plain.bytes)) === 0, "the two JS targets write the same wasm bytes");
const wasm = compile("(target wasm)\n" + source);
check(wasm.status === 0 && Buffer.compare(wasm.stdout, Buffer.from(strict.bytes)) === 0,
      `compiler wasm bytes: ${detail(wasm)}, JS ${strict.bytes.length}/${hash(strict.bytes)}`);
const native = compile(source), program = path.join(work, "system_console" + suffix);
check(native.status === 0 && native.stdout.length > 0, "compiler native program");
fs.writeFileSync(program, native.stdout);
if (process.platform !== "win32") fs.chmodSync(program, 0o755);

for (const [input, expected] of [["J", "Jello\n"], ["", "Hello\n"], ["XYZ", "Xello\n"]]) {
  const os = spawnSync(program, [], {input: Buffer.from(input), timeout: 60000, maxBuffer: 1 << 20});
  check(os.status === 0 && os.stderr.length === 0 && os.stdout.toString() === expected,
        `native console on ${JSON.stringify(input)}: status ${os.status}, stdout ${os.stdout.toString("hex")}, stderr ${os.stderr.toString()}`);
  let x, position = 0;
  const written = [];
  const imports = {mosaic_platform: {
    console_read(at, length) {
      if (position >= input.length) return 0n;
      x.memory()[at] = input.charCodeAt(position++);
      return 1n;
    },
    console_write(at, length) { written.push(Buffer.from(x.memory().slice(at, at + length))); return BigInt(length); },
  }};
  x = W.instantiate(strict, imports);
  const result = x.run(new Uint8Array(0));
  check(result.halt === 0 && result.output.length === 0 && Buffer.concat(written).toString() === expected,
        `wasm console on ${JSON.stringify(input)}`);
}

const dataSource = source.replace("(reads line)", "(reads greeting)");
const dataWasm = W.compile(dataSource), dataNative = compile(dataSource);
const dataFromCompiler = compile("(target wasm)\n" + dataSource);
check(dataFromCompiler.status === 0 && Buffer.compare(dataFromCompiler.stdout, Buffer.from(dataWasm.bytes)) === 0,
      "constant data wasm bytes agree");
check(dataNative.status === 0 && dataNative.stdout.length > 0, "constant data is a readable console region");
const dataProgram = path.join(work, "system_constant" + suffix);
fs.writeFileSync(dataProgram, dataNative.stdout);
if (process.platform !== "win32") fs.chmodSync(dataProgram, 0o755);
const dataRun = spawnSync(dataProgram, [], {input: Buffer.from("J"), timeout: 60000});
check(dataRun.status === 0 && dataRun.stdout.toString() === "Hello\n", "native writes a constant data region");
let dataInstance, dataText = "";
dataInstance = W.instantiate(dataWasm, {mosaic_platform: {
  console_read: () => 0n,
  console_write(at, length) {
    dataText += Buffer.from(dataInstance.memory().slice(at, at + length)).toString();
    return BigInt(length);
  },
}});
check(dataInstance.run(new Uint8Array(0)).halt === 0 && dataText === "Hello\n", "wasm writes the same constant data");

const over = W.instantiate(strict, {mosaic_platform: {
  console_read: () => 2n,
  console_write: () => { throw new Error("write after oversized read"); },
}}).run(new Uint8Array(0));
check(over.halt === 11, "read count beyond the byte arena halts 11");
const short = W.instantiate(strict, {mosaic_platform: {
  console_read: () => 0n,
  console_write: () => 5n,
}}).run(new Uint8Array(0));
check(short.halt === 12, "the program detects a short write");

for (const changed of [source.replace("console_read (class source)", "other_read (class source)"),
                       source.replace("(reads line)", "(reads incoming line)")]) {
  let refused = false;
  try { W.compile(changed); } catch { refused = true; }
  check(refused, "JS target refuses a different system capability");
  const result = compile(changed);
  check(result.status !== 0 && (result.status & 255) === 20 && result.stdout.length === 0,
        "native compiler refuses a different system capability");
}
console.log(`RESULT PASS ${checks} checks: GCC-free system console on ${process.platform}`);
