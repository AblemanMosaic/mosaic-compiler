// One build environment for tools/repro-check.mjs. Run inside a copied source tree.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import {wasmCompiler, compileWith, SOURCE} from "./bootstrap.mjs";

const root = process.cwd();
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const output = path.join(root, "build", "repro-compiler.exe");
const boot = spawnSync(process.execPath, [path.join(root, "tools/bootstrap.mjs"), root, output],
  {cwd: root, encoding: "utf8", timeout: 120000});
if (boot.error) throw boot.error;
if (boot.status !== 0) throw new Error(`bootstrap failed: ${boot.stderr || boot.stdout}`);
const windows = fs.readFileSync(output);
const linuxSource = fs.readFileSync(path.join(root, "source/growable-compiler-v1.hlir"));
const linuxWriter = wasmCompiler(root, "source/growable-compiler-v1.hlir");
const linux = compileWith(linuxWriter, linuxSource);
if (linux.halt || linux.output.length === 0) throw new Error(`Linux compiler build halted ${linux.halt}`);
const fixture = fs.readFileSync(path.join(root, "conformance/core-v1/cases/wrap.hlir"));
const wasmWriter = wasmCompiler(root, SOURCE);
const wasm = compileWith(wasmWriter, Buffer.concat([Buffer.from("(target wasm)\n"), fixture]));
if (wasm.halt || wasm.output.length === 0) throw new Error(`WebAssembly fixture build halted ${wasm.halt}`);
console.log(JSON.stringify({windows_compiler: hash(windows), linux_compiler: hash(linux.output),
  core_wasm: hash(wasm.output), source: hash(fs.readFileSync(path.join(root, SOURCE)))}));
