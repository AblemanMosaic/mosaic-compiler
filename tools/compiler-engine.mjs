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
export const TARGETS = Object.freeze(["win64", "linux", "armv7-linux", "riscv32-linux", "riscv64-linux", "xtensa-linux", "esp32", "pico2", "arm64-linux", "arm64-android", "arm64-macos", "arm64-windows", "arm64-object", "wasm"]);
// The compiler source that writes each target. All but the one of win64 and linux are generated, by
// tools/make-armv7.mjs, make-riscv32.mjs, make-riscv64.mjs, make-xtensa.mjs, make-esp32.mjs,
// make-pico2.mjs and make-arm64.mjs.
const writerSource = target => target === "linux" ? "source/growable-compiler-v1.hlir" :
  target === "armv7-linux" ? "source/armv7-growable-compiler-v1.hlir" :
  target === "riscv32-linux" ? "source/riscv32-growable-compiler-v1.hlir" :
  target === "riscv64-linux" ? "source/riscv64-growable-compiler-v1.hlir" :
  target === "xtensa-linux" ? "source/xtensa-growable-compiler-v1.hlir" :
  target === "esp32" ? "source/esp32-growable-compiler-v1.hlir" :
  target === "pico2" ? "source/pico2-growable-compiler-v1.hlir" :
  target === "arm64-linux" ? "source/arm64-linux-growable-compiler-v1.hlir" :
  target === "arm64-android" ? "source/arm64-android-growable-compiler-v1.hlir" :
  target === "arm64-macos" ? "source/arm64-macos-growable-compiler-v1.hlir" :
  target === "arm64-windows" ? "source/arm64-windows-growable-compiler-v1.hlir" :
  target === "arm64-object" ? "source/arm64-object-growable-compiler-v1.hlir" : SOURCE;
// The target of the programs this computer runs, and so of the native compiler in build/.
export const nativeHostTarget = () => process.platform === "win32" ? process.arch === "arm64" ? "arm64-windows" : "win64" :
  process.platform === "darwin" && process.arch === "arm64" ? "arm64-macos" :
  process.platform !== "linux" ? null : process.arch === "arm64" ? "arm64-linux" :
  process.arch === "riscv64" ? "riscv64-linux" : "linux";

export function defaultNativeCompiler(root) {
  const name = process.platform === "win32" ? "mosaic-compiler.exe" : process.platform === "darwin" ? "mosaic-compiler-macos" : "mosaic-compiler-linux";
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
  if (process.platform !== "win32" && done.stderr.length &&
      (done.stderr.length !== 16 || !done.stderr.subarray(0, 8).equals(Buffer.from("MCDIAG01"))))
    throw new Error("native compiler wrote a malformed diagnostic frame");
  const linuxOffset = process.platform !== "win32" && status && done.stderr.length === 16 ?
    Number(done.stderr.readBigUInt64LE(8)) : null;
  return {halt: status & 255, offset: process.platform === "win32" ? status >>> 8 : linuxOffset,
    output: Buffer.from(done.stdout), stderr: Buffer.from(done.stderr)};
}

function outputMagic(input, target) {
  const source = Buffer.from(input);
  if (source.subarray(0, 15).equals(Buffer.from("(target mapw2)\n"))) return Buffer.from("MOSMAP02");
  if (source.subarray(0, 14).equals(Buffer.from("(target map2)\n"))) return Buffer.from("MOSMAP02");
  if (source.subarray(0, 13).equals(Buffer.from("(target map)\n"))) return Buffer.from("MOSMAP01");
  return target === "win64" || target === "arm64-windows" ? Buffer.from("MZ") :
    target === "esp32" ? Buffer.from([0xe9]) :
    target === "pico2" ? Buffer.from("UF2\n") :
    target === "arm64-macos" ? Buffer.from([0xcf, 0xfa, 0xed, 0xfe]) :
    target.endsWith("linux") || ["arm64-android", "arm64-object"].includes(target) ? Buffer.from([0x7f, 0x45, 0x4c, 0x46]) : Buffer.from([0, 97, 115, 109]);
}

// The targets for small systems: --refusal-exit N makes every halt of a program's own require
// (12..31) exit with status N in place of the code. The program is otherwise the same bytes: only
// the instruction that loads the code in those twenty halt entries, which stand at the start of
// the code, changes: "mov r0, #code", "li a0, code", "movi a6, code" or "movz x0, code".
const HALT_ENTRIES = {
  "armv7-linux": {load: code => 0xe3a00000 + code, rest: [0xe3a070f8, 0xef000000]},
  "riscv32-linux": {load: code => 0x00000513 + code * 0x100000, rest: [0x05e00893, 0x00000073]},
  // after a jump of two instructions
  "riscv64-linux": {first: 4104, load: code => 0x00000513 + code * 0x100000, rest: [0x05e00893, 0x00000073]},
  // movi a6, code; movi a2, 119; syscall; three bytes each, and three to align the next entry
  "xtensa-linux": {load: code => (0x2200a062 + code * 0x10000) >>> 0, rest: [0x500077a0, 0x00000000]},
  "arm64-linux": {load: code => 0xd2800000 + code * 32, rest: [0xd2800bc8, 0xd4000001]},
};
export const hasRefusalExit = target => Object.hasOwn(HALT_ENTRIES, target);
export function refusalExit(program, status, target) {
  if (!Number.isInteger(status) || status < 1 || status > 255) throw new Error("--refusal-exit takes 1..255");
  const out = Buffer.from(program), {load, rest, first = 4100} = HALT_ENTRIES[target];
  for (let code = 0; code < 33; code++) {
    const at = first + 12 * code;
    if (out.length < at + 12 || out.readUInt32LE(at) !== load(code) || out.readUInt32LE(at + 4) !== rest[0] ||
        out.readUInt32LE(at + 8) !== rest[1]) throw new Error(`not a program of the ${target} target: halt entry ${code}`);
    if (code >= 12 && code <= 31) out.writeUInt32LE(load(status), at);
  }
  return out;
}

// The C header for an object of the arm64-object target: the declaration of its routine and the sizes
// that the object holds in mosaic_NAME_info (ARM64-OBJECT-TARGET.md).
export function objectHeader(object) {
  const u64 = p => Number(object.readBigUInt64LE(p)), section = i => { const p = u64(40) + 64 * i; return [u64(p + 24), u64(p + 32)]; };
  const [data] = section(2), [symbols] = section(3), [names] = section(4), at = names + object.readUInt32LE(symbols + 72);
  const name = object.toString("latin1", at, object.indexOf(0, at)), up = name.toUpperCase(), [workspace, stack, input, output, hosts] = [0, 8, 16, 24, 32].map(k => u64(data + k));
  return `/* ${name}: compiled from Tessera by the Mosaic Compiler. Generated: build it again with the object. */
#ifndef ${up}_H
#define ${up}_H
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif
#define ${up}_WORKSPACE ${workspace}  /* bytes, at a multiple of 16; the contents do not matter */
#define ${up}_STACK ${stack}  /* bytes of the caller's stack${hosts ? ", without what the host functions use" : ""} */
#define ${up}_INPUT ${input}  /* the most input bytes */
#define ${up}_OUTPUT ${output}  /* the most output bytes */
/* The number of output bytes, or a negative code with nothing written to the output:
   -2 an argument, -3 a capacity or workspace that is too small, else the halt code of the program. */
int64_t ${name}(const void *input, uint64_t size, void *output, uint64_t capacity,
  void *workspace, uint64_t workspace_size${hosts ? `, void *const host[${hosts}]` : ""});
#ifdef __cplusplus
}
#endif
#endif
`;
}

function crossWriter(root, hostCompiler, target) {
  const source = writerSource(target);
  const built = nativeRun(hostCompiler, fs.readFileSync(path.join(root, source)));
  if (built.halt || !built.output.length)
    throw new Error(`native cross-writer build refused ${source}: category ${built.halt}`);
  const magic = process.platform === "win32" ? Buffer.from("MZ") : nativeHostTarget() === "arm64-macos" ? Buffer.from([0xcf, 0xfa, 0xed, 0xfe]) : Buffer.from([0x7f, 0x45, 0x4c, 0x46]);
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
  if (!TARGETS.includes(target)) throw new Error("unknown target " + target);
  const hosted = mode === "native" ? null : wasmCompiler(root, writerSource(target));
  let native = null, dispose = () => {};
  if (mode !== "hosted") {
    if (!nativeHostTarget()) throw new Error("native engine needs Windows or Linux, x64 or ARM64, RISC-V Linux, or a Mac with Apple silicon");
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
