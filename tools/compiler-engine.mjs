// One compilation interface for the hosted compiler and the native fixed point.
// Native mode never builds a seed or falls back to the hosted implementation.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import {wasmCompiler, compileWith, SOURCE} from "./bootstrap.mjs";

const sha256 = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
export const ENGINES = Object.freeze(["native", "hosted", "compare"]);
export const nativeHostTarget = () => process.platform === "win32" ? "win64" :
  process.platform === "linux" ? "linux" : null;

export function defaultNativeCompiler(root) {
  const name = process.platform === "win32" ? "mosaic-compiler.exe" : "mosaic-compiler-linux";
  return path.join(root, "build", name);
}

function nativeRun(executable, input) {
  const done = spawnSync(executable, [], {input: Buffer.from(input), maxBuffer: 1 << 28,
    timeout: 600000, windowsHide: true});
  if (done.error || done.status === null)
    throw new Error(`native compiler did not finish: ${done.error?.message || done.signal || "unknown error"}`);
  // POSIX status carries only the category. A newer Linux compiler emits its
  // diagnostic byte offset after MCDIAG01 on stderr when available.
  const status = done.status >>> 0;
  if (process.platform === "win32" && status >= 0x80000000)
    throw new Error(`native compiler ended with Windows status 0x${status.toString(16)}`);
  if (!status && done.stderr.length) throw new Error("native compiler wrote stderr on success");
  if (status && done.stdout.length) throw new Error("native compiler wrote output on refusal");
  if (!status && !done.stdout.length) throw new Error("native compiler produced empty output");
  if (process.platform === "win32" && done.stderr.length)
    throw new Error("native Windows compiler wrote unexpected stderr");
  if (process.platform === "linux" && done.stderr.length &&
      (done.stderr.length !== 16 || !done.stderr.subarray(0, 8).equals(Buffer.from("MCDIAG01"))))
    throw new Error("native Linux compiler wrote a malformed diagnostic frame");
  const linuxOffset = process.platform === "linux" && status && done.stderr.length === 16 ?
    Number(done.stderr.readBigUInt64LE(8)) : null;
  return {halt: status & 255, offset: process.platform === "win32" ? status >>> 8 : linuxOffset,
    output: Buffer.from(done.stdout), stderr: Buffer.from(done.stderr)};
}

function outputMagic(input, target) {
  const source = Buffer.from(input);
  if (source.subarray(0, 15).equals(Buffer.from("(target mapw2)\n"))) return Buffer.from("MOSMAP02");
  if (source.subarray(0, 14).equals(Buffer.from("(target map2)\n"))) return Buffer.from("MOSMAP02");
  if (source.subarray(0, 13).equals(Buffer.from("(target map)\n"))) return Buffer.from("MOSMAP01");
  return target === "win64" ? Buffer.from("MZ") :
    target === "linux" ? Buffer.from([0x7f, 0x45, 0x4c, 0x46]) : Buffer.from([0, 97, 115, 109]);
}

function crossWriter(root, hostCompiler, target) {
  const source = target === "win64" ? SOURCE : "source/growable-compiler-v1.hlir";
  const built = nativeRun(hostCompiler, fs.readFileSync(path.join(root, source)));
  if (built.halt || !built.output.length)
    throw new Error(`native cross-writer build refused ${source}: category ${built.halt}`);
  const magic = nativeHostTarget() === "win64" ? Buffer.from("MZ") : Buffer.from([0x7f, 0x45, 0x4c, 0x46]);
  if (!built.output.subarray(0, magic.length).equals(magic))
    throw new Error("native cross-writer build did not produce a host executable");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mosaic-native-writer-"));
  const executable = path.join(directory, process.platform === "win32" ? "writer.exe" : "writer");
  fs.writeFileSync(executable, built.output);
  if (process.platform !== "win32") fs.chmodSync(executable, 0o700);
  return {executable, dispose: () => fs.rmSync(directory, {recursive: true, force: true})};
}

export function compilerEngine(root, target, mode = "hosted", compilerPath = null) {
  if (!ENGINES.includes(mode)) throw new Error("unknown compiler engine " + mode);
  if (!["win64", "linux", "wasm"].includes(target)) throw new Error("unknown target " + target);
  const hosted = mode === "native" ? null : wasmCompiler(root, target === "linux" ?
    "source/growable-compiler-v1.hlir" : SOURCE);
  let native = null, dispose = () => {};
  if (mode !== "hosted") {
    if (!nativeHostTarget()) throw new Error("native engine needs Windows or Linux x64");
    const hostCompiler = compilerPath ? path.resolve(compilerPath) : defaultNativeCompiler(root);
    if (!fs.existsSync(hostCompiler))
      throw new Error(`native compiler missing at ${hostCompiler}; build it explicitly or pass --compiler PATH`);
    if (target !== "wasm" && target !== nativeHostTarget()) {
      const writer = crossWriter(root, hostCompiler, target);
      native = writer.executable;
      dispose = writer.dispose;
    } else native = hostCompiler;
  }
  const run = input => {
    const h = hosted ? compileWith(hosted, input) : null;
    const n = native ? nativeRun(native, input) : null;
    if (n) {
      if (n.offset !== null && n.offset > input.length)
        throw new Error("native compiler diagnostic offset exceeds source length");
      if (!n.halt) {
        const magic = outputMagic(input, target);
        if (!n.output.subarray(0, magic.length).equals(magic))
          throw new Error("native compiler produced the wrong output format");
      }
    }
    if (mode === "hosted") return h;
    if (mode === "native") return n;
    if (h.halt !== n.halt || !Buffer.from(h.output).equals(n.output) ||
        (h.halt !== 0 && n.offset !== null && h.offset !== n.offset))
      throw new Error(`compiler engines differ: native category ${n.halt}, hosted category ${h.halt}, native sha256 ${sha256(n.output)}, hosted sha256 ${sha256(h.output)}`);
    return {...n, offset: n.offset ?? h.offset};
  };
  return {mode, target, run, dispose};
}
