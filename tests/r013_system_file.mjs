// Declared bounded file input in a complete native program, with a WebAssembly comparison.
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";

const require = createRequire(import.meta.url);
const W = require("../wasm/sh2-wasm-f64-strict.js");
const Plain = require("../wasm/sh2-wasm-f64.js");
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const compiler = path.resolve(process.argv[2] || path.join(root, "build/mosaic-compiler.exe"));
const source = fs.readFileSync(path.join(root, "tests/system_file.hlir"), "utf8");
const expected = fs.readFileSync(path.join(root, "tests/system-file-data.txt"));
const work = path.join(root, "build/system-file-test");
fs.mkdirSync(work, {recursive: true});
const program = path.join(work, process.platform === "win32" ? "reader.exe" : "reader.elf");
let checks = 0;
function check(ok, message) { checks++; if (!ok) throw Error(message); }
function compile(text) { return spawnSync(compiler, [], {input: text, maxBuffer: 1 << 26}); }
function native(text, file = program) {
  const built = compile(text);
  check(built.status === 0 && built.stdout.length > 0, `native compile: ${built.status}`);
  fs.writeFileSync(file, built.stdout);
  if (process.platform !== "win32") fs.chmodSync(file, 0o755);
  return spawnSync(file, [], {cwd: root, timeout: 10000, maxBuffer: 1 << 20});
}

check(expected.toString() === "Mosaic file read\n", "tracked file contents");
const js = W.compile(source), plain = Plain.compile(source);
check(Buffer.compare(Buffer.from(js.bytes), Buffer.from(plain.bytes)) === 0, "JS targets agree");
const wasm = compile("(target wasm)\n" + source);
check(wasm.status === 0 && Buffer.compare(wasm.stdout, Buffer.from(js.bytes)) === 0,
      "self-hosted compiler writes the same WebAssembly bytes");

let instance, written = Buffer.alloc(0), calls = 0;
instance = W.instantiate(js, {mosaic_platform: {
  console_read: () => { throw Error("unused console_read"); },
  console_write(at, size) {
    written = Buffer.from(instance.memory().slice(at, at + size));
    return BigInt(size);
  },
  clock_ms: () => { throw Error("unused clock_ms"); },
  file_read(pathAt, pathSize, at, size) {
    calls++;
    const name = Buffer.from(instance.memory().slice(pathAt, pathAt + pathSize));
    check(name.at(-1) === 0 && name.subarray(0, -1).toString() === "tests/system-file-data.txt", "declared file path");
    const count = Math.min(size, expected.length);
    instance.memory().set(expected.subarray(0, count), at);
    return BigInt(count);
  },
}});
check(instance.run(new Uint8Array()).halt === 0 && calls === 1 && written.equals(expected), "WebAssembly file read");

const run = native(source);
check(run.status === 0 && run.stderr.length === 0 && run.stdout.equals(expected),
      `native file read: ${run.status}, ${run.stdout.toString("hex")}, ${run.stderr.toString()}`);
const nameBytes = Buffer.from("tests/system-file-data.txt\0");
const dynamic = source.replace(/\(data filepath \(hex [0-9a-f]+\)\)/,
                               `(arena filepath ${nameBytes.length} (bytes))`)
  .replace("(assign n (host file_read))",
           [...nameBytes].map((byte, i) => `(put filepath byte (u64 ${i}) (u8 ${byte}))`).join("\n   ") +
           "\n   (assign n (host file_read))");
check(W.compile(dynamic).effects === "system", "a writable path arena is declared");
const dynamicRun = native(dynamic, path.join(work, process.platform === "win32" ? "dynamic.exe" : "dynamic.elf"));
check(dynamicRun.status === 0 && dynamicRun.stdout.equals(expected), "a path written by Tessera is read within its bound");

const unterminated = source.replace("74787400", "74787458");
let refused = false;
try { W.compile(unterminated); } catch { refused = true; }
check(!refused, "bounded path remains a well-formed module");
const stopped = native(unterminated, path.join(work, process.platform === "win32" ? "badpath.exe" : "badpath.elf"));
check(stopped.status === 12 && stopped.stdout.length === 0, "unterminated path returns zero without accessing beyond its region");
const missing = source.replace(Buffer.from("tests/system-file-data.txt\0").toString("hex"),
                               Buffer.from("tests/does-not-exist.txt\0").toString("hex"));
const absent = native(missing, path.join(work, process.platform === "win32" ? "missing.exe" : "missing.elf"));
check(absent.status === 12 && absent.stdout.length === 0, "missing file returns zero after an OS open error");

for (const changed of [source.replace("(bind file_read", "(bind file_write"),
                       source.replace("(reads filepath)", "(reads filepath line)"),
                       source.replace("(data filepath (hex 74657374732f73797374656d2d66696c652d646174612e74787400))",
                                      "(arena filepath 4097 (bytes))")]) {
  let jsRefused = false;
  try { W.compile(changed); } catch { jsRefused = true; }
  check(jsRefused, "JS rejects different file capability");
  const built = compile(changed);
  check(built.status !== 0 && (built.status & 255) === 20 && built.stdout.length === 0,
        "self-hosted compiler rejects different file capability");
}
console.log(`RESULT PASS ${checks} checks: declared file read on ${process.platform}`);
