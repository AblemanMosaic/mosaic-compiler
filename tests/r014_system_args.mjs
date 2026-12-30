// A bounded process argument imported by WebAssembly and supplied directly by each native OS.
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
const source = fs.readFileSync(path.join(root, "tests/system_args.hlir"), "utf8");
const work = path.join(root, "build/system-args-test");
fs.mkdirSync(work, {recursive: true});
const suffix = process.platform === "win32" ? ".exe" : ".elf";
let checks = 0;
function check(ok, detail) { checks++; if (!ok) throw Error(detail); }
function compile(text) { return spawnSync(compiler, [], {input: text, maxBuffer: 1 << 26}); }
function makeProgram(text, name) {
  const built = compile(text);
  check(built.status === 0 && built.stdout.length > 0, "native compilation of " + name);
  const file = path.join(work, name + suffix);
  fs.writeFileSync(file, built.stdout);
  if (process.platform !== "win32") fs.chmodSync(file, 0o755);
  return file;
}
function run(file, args) { return spawnSync(file, args, {cwd: root, timeout: 10000, maxBuffer: 1 << 20}); }
function expected(value) { const out = Buffer.alloc(64); out.set(Buffer.from(value), 0); return out; }

const strict = W.compile(source), plain = Plain.compile(source);
check(Buffer.compare(Buffer.from(strict.bytes), Buffer.from(plain.bytes)) === 0, "JS targets agree");
const wasm = compile("(target wasm)\n" + source);
check(wasm.status === 0 && Buffer.compare(wasm.stdout, Buffer.from(strict.bytes)) === 0,
      "self-hosted compiler writes the JS WebAssembly bytes");
const program = makeProgram(source, "args");

for (const value of ["hello world", "é", "🧩", ""]) {
  const native = run(program, [value]);
  check(native.status === 0 && native.stdout.equals(expected(value)) && native.stderr.length === 0,
        `native argument ${JSON.stringify(value)}: ${native.status}, ${native.stdout.toString("hex")}`);
  let instance, written = Buffer.alloc(0), calls = 0;
  instance = W.instantiate(strict, {mosaic_platform: {
    console_read: () => { throw Error("unused console_read"); },
    console_write(at, size) {
      written = Buffer.from(instance.memory().slice(at, at + size));
      return BigInt(size);
    },
    clock_ms: () => { throw Error("unused clock_ms"); },
    file_read: () => { throw Error("unused file_read"); },
    arg_read(index, at, size) {
      calls++;
      if (index !== 0n) return 0n;
      const data = Buffer.concat([Buffer.from(value), Buffer.from([0])]);
      if (data.length > size) return 0n;
      instance.memory().set(data, at);
      return BigInt(data.length);
    },
  }});
  const result = instance.run(new Uint8Array());
  check(result.halt === 0 && calls === 2 && written.equals(expected(value)),
        "WebAssembly argument " + JSON.stringify(value));
}

const absent = run(program, []);
check(absent.status === 12 && absent.stdout.length === 0, "missing argument returns zero");
const secondSource = source.replace("(host arg_read (u64 0))", "(host arg_read (u64 1))");
const second = run(makeProgram(secondSource, "second"), ["skip", "second argument"]);
check(second.status === 0 && second.stdout.equals(expected("second argument")),
      "argument index one skips the first user argument");
const smallSource = source.replace("(arena argument 64 (bytes))", "(arena argument 2 (bytes))")
  .replace("(eq sent (u64 64))", "(eq sent (u64 2))");
const small = run(makeProgram(smallSource, "small"), ["more"]);
check(small.status === 12 && small.stdout.length === 0, "insufficient buffer returns zero");

for (const bad of [source.replace("(bind arg_read", "(bind arg_write"),
                   source.replace("(params (index u64))", "(params (index f64))")]) {
  let refused = false;
  try { W.compile(bad); } catch { refused = true; }
  check(refused, "JS refuses an undeclared argument shape");
  const built = compile(bad);
  check(built.status !== 0 && (built.status & 255) === 20 && built.stdout.length === 0,
        "native compiler refuses an undeclared argument shape");
}
console.log(`RESULT PASS ${checks} checks: bounded process arguments on ${process.platform}`);
