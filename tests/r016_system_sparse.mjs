// Sparse named system effects: the native table and the WebAssembly imports agree.
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);
const Strict = require("../wasm/sh2-wasm-f64-strict.js");
const Plain = require("../wasm/sh2-wasm-f64.js");
const compiler = path.resolve(process.argv[2] || path.join(root, "build/mosaic-compiler.exe"));
const source = fs.readFileSync(path.join(root, "tests/system_sparse.hlir"), "utf8");
const work = path.join(root, "build/system-sparse-test");
fs.mkdirSync(work, {recursive: true});
let checks = 0;
function check(ok, message) { checks++; if (!ok) throw Error(message); }
function compile(text) { return spawnSync(compiler, [], {input: text, maxBuffer: 1 << 26}); }
const strict = Strict.compile(source), plain = Plain.compile(source);
check(Buffer.from(strict.bytes).equals(Buffer.from(plain.bytes)), "JS targets agree");
const wasm = compile("(target wasm)\n" + source);
check(wasm.status === 0 && wasm.stdout.equals(Buffer.from(strict.bytes)), "self-hosted WebAssembly agrees");
const built = compile(source);
check(built.status === 0 && built.stdout.length > 0, "native compiler builds sparse program");
const program = path.join(work, "sparse" + (process.platform === "win32" ? ".exe" : ".elf"));
fs.writeFileSync(program, built.stdout);
if (process.platform !== "win32") fs.chmodSync(program, 0o755);
const savedPath = path.join(work, "saved.txt");
const run = spawnSync(program, [savedPath], {timeout: 10000});
check(run.status === 0 && run.stdout.length === 0 && run.stderr.length === 0, "native standalone save");
check(fs.readFileSync(savedPath).equals(Buffer.from("sparse save\n")), "native saved bytes");
const missing = spawnSync(program, [], {timeout: 10000});
check(missing.status === 12, "missing argument refused before save");

let instance, written = Buffer.alloc(0), calls = [];
instance = Strict.instantiate(strict, {mosaic_platform: {
  console_read() { throw Error("unused console_read"); },
  console_write() { throw Error("unused console_write"); },
  arg_read(index, at, size) {
    calls.push("arg_read");
    check(index === 0n, "first argument index");
    const value = Buffer.from(savedPath + "\0");
    check(value.length <= size, "argument arena capacity");
    instance.memory().set(value, at);
    return BigInt(value.length);
  },
  file_write(pathAt, pathSize, at, size) {
    calls.push("file_write");
    check(Buffer.from(instance.memory().slice(pathAt, pathAt + pathSize)).includes(0), "terminated path");
    written = Buffer.from(instance.memory().slice(at, at + size));
    return BigInt(size);
  },
}});
const result = instance.run(new Uint8Array());
check(result.halt === 0 && written.equals(Buffer.from("sparse save\n")), "WebAssembly save");
check(JSON.stringify(calls) === JSON.stringify(["arg_read", "file_write"]), "declared call order");

const fileSource = fs.readFileSync(path.join(root, "tests/system_file.hlir"), "utf8")
  .replace(" (bind clock_ms (class source) (params) (returns u64))\n", "");
const fileWasm = Strict.compile(fileSource);
const fileBuilt = compile("(target wasm)\n" + fileSource);
check(fileBuilt.status === 0 && fileBuilt.stdout.equals(Buffer.from(fileWasm.bytes)),
      "file-only WebAssembly agrees");
const fileNative = compile(fileSource);
check(fileNative.status === 0, "native compiler accepts file_read as the third binding");
const fileProgram = path.join(work, "file-only" + (process.platform === "win32" ? ".exe" : ".elf"));
fs.writeFileSync(fileProgram, fileNative.stdout);
if (process.platform !== "win32") fs.chmodSync(fileProgram, 0o755);
const fileRun = spawnSync(fileProgram, [], {cwd: root, timeout: 10000});
check(fileRun.status === 0 && fileRun.stdout.equals(fs.readFileSync(path.join(root, "tests/system-file-data.txt"))),
      "native file_read dispatch at binding three");
for (const bad of [source.replace("(bind file_write", "(bind file_append"),
                   source.replace("(reads filepath contents))", "(reads filepath contents) (writes receipt))")]) {
  let refused = false;
  try { Strict.compile(bad); } catch { refused = true; }
  check(refused, "strict target refuses invalid binding");
  const native = compile(bad);
  check(native.status !== 0 && (native.status & 255) === 20 && native.stdout.length === 0,
        "native target refuses invalid binding");
}
console.log(`RESULT PASS ${checks} checks: sparse named system effects on ${process.platform}`);
