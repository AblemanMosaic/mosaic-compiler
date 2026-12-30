// Standalone save and readback: one declared program, native OS and WebAssembly.
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);
const W = require("../wasm/sh2-wasm-f64-strict.js");
const Plain = require("../wasm/sh2-wasm-f64.js");
const compiler = path.resolve(process.argv[2] || path.join(root, "build/mosaic-compiler.exe"));
const source = fs.readFileSync(path.join(root, "tests/system_save.hlir"), "utf8");
const work = path.join(root, "build/system-save-test");
fs.mkdirSync(work, {recursive: true});
let checks = 0;
function check(ok, message) { checks++; if (!ok) throw Error(message); }
function compile(text) { return spawnSync(compiler, [], {input: text, maxBuffer: 1 << 26}); }
function executable(text, name) {
  const made = compile(text);
  check(made.status === 0 && made.stdout.length > 0, `native compilation of ${name}: ${made.status}`);
  const file = path.join(work, name + (process.platform === "win32" ? ".exe" : ".elf"));
  fs.writeFileSync(file, made.stdout);
  if (process.platform !== "win32") fs.chmodSync(file, 0o755);
  return file;
}
const data = Buffer.from("saved by Mosaic\n");
const strict = W.compile(source), plain = Plain.compile(source);
check(Buffer.from(strict.bytes).equals(Buffer.from(plain.bytes)), "JS target bytes agree");
const wasm = compile("(target wasm)\n" + source);
check(wasm.status === 0 && wasm.stdout.equals(Buffer.from(strict.bytes)), "self-hosted WebAssembly bytes agree");
const program = executable(source, "save");
const savePath = path.join(work, "native-save.txt");
const native = spawnSync(program, [savePath], {cwd: root, timeout: 10000, maxBuffer: 1 << 20});
check(native.status === 0 && native.stdout.equals(data) && native.stderr.length === 0,
      `native save and readback: ${native.status} ${native.stdout.toString("hex")}`);
check(fs.readFileSync(savePath).equals(data), "native file bytes");
const readOnlySource = source
  .replace(" (bind file_write (class source) (params) (returns u64) (reads filepath contents))", "")
  .replace("   (assign n (host file_write))\n   (require (eq n (u64 16)) 13)\n", "");
const readOnly = executable(readOnlySource, "args-plus-file-read");
const composed = spawnSync(readOnly, [savePath], {cwd: root, timeout: 10000});
check(composed.status === 0 && composed.stdout.equals(data),
      "file_read still works in a five-binding argument program");

let instance, saved = Buffer.alloc(0), printed = Buffer.alloc(0), calls = [];
const memory = () => instance.memory();
const bytes = (at, size) => Buffer.from(memory().slice(at, at + size));
instance = W.instantiate(strict, {mosaic_platform: {
  console_read: () => { throw Error("unused console_read"); },
  console_write(at, size) { calls.push("console_write"); printed = bytes(at, size); return BigInt(size); },
  clock_ms: () => { throw Error("unused clock_ms"); },
  file_read(pathAt, pathSize, at, size) {
    calls.push("file_read");
    check(bytes(pathAt, pathSize).includes(0), "WebAssembly read path is terminated");
    memory().set(saved, at);
    return BigInt(Math.min(saved.length, size));
  },
  arg_read(index, at, size) {
    calls.push("arg_read");
    check(index === 0n, "first user argument");
    const name = Buffer.from(savePath + "\0");
    check(name.length <= size, "argument arena fits");
    memory().set(name, at);
    return BigInt(name.length);
  },
  file_write(pathAt, pathSize, at, size) {
    calls.push("file_write");
    check(bytes(pathAt, pathSize).includes(0), "WebAssembly write path is terminated");
    saved = bytes(at, size);
    return BigInt(size);
  },
}});
const result = instance.run(new Uint8Array());
check(result.halt === 0 && saved.equals(data) && printed.equals(data), "WebAssembly save and readback");
check(JSON.stringify(calls) === JSON.stringify(["arg_read", "file_write", "file_read", "console_write"]),
      "WebAssembly declared effect sequence");

const missing = spawnSync(program, [], {cwd: root, timeout: 10000});
check(missing.status === 12 && missing.stdout.length === 0, "missing path argument stops before writing");
const badPath = path.join(work, "missing-directory", "data.txt");
const invalid = spawnSync(program, [badPath], {cwd: root, timeout: 10000});
check(invalid.status === 13 && !fs.existsSync(badPath), "failed open returns zero");
for (const changed of [source.replace("(bind file_write", "(bind file_append"),
                       source.replace("(reads filepath contents))", "(reads filepath contents) (writes receipt))")]) {
  let refused = false;
  try { W.compile(changed); } catch { refused = true; }
  check(refused, "JS refuses invalid system save binding");
  const built = compile(changed);
  check(built.status !== 0 && (built.status & 255) === 20 && built.stdout.length === 0,
        "native compiler refuses invalid system save binding");
}
console.log(`RESULT PASS ${checks} checks: GCC-free bounded save and readback on ${process.platform}`);
