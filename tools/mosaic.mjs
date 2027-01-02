// Unified local command line for the source-built Mosaic Compiler.
// node tools/mosaic.mjs <build|check|run|inspect|explain|mxw2|test> ...
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {compilerEngine, ENGINES, TARGETS, hasRefusalExit, refusalExit as withRefusalExit, objectHeader} from "./compiler-engine.mjs";
import {checkProfile, declaresNativeExec, hasSh2Profile, profiles} from "./profile.mjs";
import {compileFrontend, languageFor, originAt} from "./frontend.mjs";
import {sourceLocations} from "./source-locations.mjs";
import {explain} from "./explain.mjs";
import * as Calima from "../calima/calima.mjs";
import {withPeStackReserve} from "./pe-stack.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const node = process.execPath;
const usage = () => {
  console.error("usage: node tools/mosaic.mjs build FILE [--language NAME] [--target win64|linux|armv7-linux|riscv32-linux|riscv64-linux|xtensa-linux|esp32|pico2|arm64-linux|arm64-android|arm64-macos|arm64-windows|arm64-object|wasm] [--engine hosted|native|compare] [--compiler PATH] [--pe-stack-mib N] [--profile core|core-f64|platform|system] [--trusted-native-exec] [--refusal-exit N] [--header FILE] [-o FILE]");
  console.error("       node tools/mosaic.mjs check FILE [--language NAME] [--target win64|linux|armv7-linux|riscv32-linux|riscv64-linux|xtensa-linux|esp32|pico2|arm64-linux|arm64-android|arm64-macos|arm64-windows|arm64-object|wasm] [--engine hosted|native|compare] [--profile NAME]");
  console.error("       node tools/mosaic.mjs run FILE [--language NAME] [--target win64|linux|armv7-linux|riscv32-linux|riscv64-linux|xtensa-linux|esp32|pico2|arm64-linux|arm64-android|arm64-macos|arm64-windows|arm64-object|wasm] [--engine hosted|native|compare] [--pe-stack-mib N] [--input FILE | --arg VALUE ...]");
  console.error("       node tools/mosaic.mjs explain FILE [--language NAME] [--engine hosted|native|compare]");
  console.error("       node tools/mosaic.mjs inspect FILE [--language NAME] [--target win64|linux|wasm] [--engine hosted|native|compare] [--fine] [--json]");
  console.error("       node tools/mosaic.mjs mxw2 PIPELINE.json -o MODULE.mxw");
  console.error("       node tools/mosaic.mjs test [--no-gcc]");
  return 2;
};
const invoke = (program, args, options = {}) => {
  const p = spawnSync(program, args, {cwd: root, stdio: "inherit", ...options});
  if (p.error) throw p.error;
  return p.status ?? 1;
};
const fail = (message, code = 2) => { console.error(`mosaic: ${message}`); return code; };
const defaultTarget = process.platform === "darwin" && process.arch === "arm64" ? "arm64-macos" :
  process.platform === "win32" && process.arch === "arm64" ? "arm64-windows" :
  process.platform !== "linux" ? "win64" : process.arch === "arm64" ? "arm64-linux" : process.arch === "riscv64" ? "riscv64-linux" : "linux";

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === "mxw2") return (await import("./mxw2.mjs")).main(args);
  if (command === "test" && (args.length === 0 || args.join(" ") === "--no-gcc")) {
    if (process.platform === "win32")
      return invoke("python", ["-B", path.join(root, "qualify.py"), ...args]);
    if (process.platform !== "linux") return fail("test supports Windows and Linux");
    const kit = path.join(root, "build/linux-kit-cli");
    const work = path.join(root, "build/linux-work-cli");
    let status = invoke(node, [path.join(root, "tools/make-linux.mjs"), root, kit]);
    if (status) return status;
    status = invoke("bash", [path.join(root, "tools/linux-check.sh"), kit, work],
      {env: {...process.env, ...(args.length ? {MOSAIC_NO_GCC: "1"} : {})}});
    if (status) return status;
    return invoke(node, [path.join(root, "tools/ci.mjs"), "suites", "linux"]);
  }
  if (!["build", "check", "run", "inspect", "explain"].includes(command)) return usage();
  let file, output, inputFile, profile, languageOption, compilerPath, stackMiB, engineMode = "hosted", target = defaultTarget,
    fine = false, json = false, trustedNativeExec = false, refusalExit, header;
  const values = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (["--target", "--language", "--profile", "--engine", "--compiler", "--pe-stack-mib", "--refusal-exit", "--header", "-o", "--output", "--input", "--arg"].includes(a) &&
        (i + 1 >= args.length || args[i + 1].startsWith("--"))) return usage();
    if (a === "--target") target = args[++i];
    else if (a === "--engine") engineMode = args[++i];
    else if (a === "--compiler") compilerPath = args[++i];
    else if (a === "--pe-stack-mib") stackMiB = Number(args[++i]);
    else if (a === "--refusal-exit") refusalExit = Number(args[++i]);
    else if (a === "--header") header = args[++i];
    else if (a === "--language") languageOption = args[++i];
    else if (a === "--profile") profile = args[++i];
    else if (a === "-o" || a === "--output") output = args[++i];
    else if (a === "--input") inputFile = args[++i];
    else if (a === "--arg") values.push(args[++i]);
    else if (a === "--fine") fine = true;
    else if (a === "--json") json = true;
    else if (a === "--trusted-native-exec") trustedNativeExec = true;
    else if (!file && !a.startsWith("-")) file = a;
    else return usage();
  }
  if (!file || !TARGETS.includes(target) || !ENGINES.includes(engineMode) ||
      (header !== undefined && (target !== "arm64-object" || command !== "build")) ||
      (refusalExit !== undefined && (!hasRefusalExit(target) || !["build", "run"].includes(command))) ||
      (profile && !profiles[profile]) || (compilerPath && engineMode === "hosted") ||
      (stackMiB !== undefined && (target !== "win64" || !["build", "run"].includes(command)))) return usage();
  let language;
  try { language = languageFor(file, languageOption); }
  catch (error) { return fail(error.message); }
  if (command === "explain" && language === "Tessera" && engineMode === "hosted" && !output && !inputFile && !profile &&
      !trustedNativeExec && !values.length && !fine && !json && target === defaultTarget)
    return invoke(node, [path.join(root, "tools/explain.mjs"), "--compiler", "node", file]);
  if (command === "inspect") {
    if (["arm64-linux", "arm64-macos", "arm64-windows", "riscv64-linux"].includes(target) && target === defaultTarget) target = "linux";   // the nearest with a source map
    if (!["win64", "linux", "wasm"].includes(target)) return fail(`inspect has no source map for ${target}`, 2);
    if (output || inputFile || profile || trustedNativeExec || values.length) return usage();
    if (language === "Tessera") return invoke(node, [path.join(root, "tools/sourcemap.mjs"), "--target", target,
      ...(engineMode === "hosted" ? [] : ["--engine", engineMode]),
      ...(compilerPath ? ["--compiler", compilerPath] : []),
      ...(fine ? ["--fine"] : []), ...(json ? ["--json"] : []), file]);
    const source = fs.readFileSync(file, language === "C" ? "latin1" : "utf8");
    const engine = engineMode === "hosted" ? null : compilerEngine(root, target, engineMode, compilerPath);
    let mapped;
    try { mapped = await sourceLocations(source, language, target, "node", engine?.run); }
    finally { engine?.dispose(); }
    if (!fine) mapped.entries = mapped.entries.filter(entry => entry.kind !== "expression");
    if (json) console.log(JSON.stringify(mapped));
    else {
      console.log(`${language} -> ${target}: ${mapped.outputBytes} bytes, ${mapped.entries.length} locations`);
      for (const entry of mapped.entries)
        console.log(`${entry.kind.padEnd(9)} ${entry.precision === "generated" ? "generated" : `${file}:${entry.sourceLine}:${entry.sourceColumn}`} -> ${entry.from}..${entry.to}`);
    }
    return 0;
  }
  if (fine || json || (command !== "build" && output) || (command !== "run" && inputFile) ||
      (command !== "run" && values.length) || (inputFile && values.length) ||
      (values.length && !["Calima", "Go", "Python", "Rust", "Haskell"].includes(language))) return usage();
  const sourcePath = path.resolve(file);
  let original;
  try { original = fs.readFileSync(sourcePath); }
  catch (error) { return fail(`cannot read ${file}: ${error.message}`); }
  let compiled = null;
  let source = original;
  if (language !== "Tessera") {
    try {
      compiled = compileFrontend(original.toString(language === "C" ? "latin1" : "utf8"), language);
      source = Buffer.from(compiled.tessera, "ascii");
    } catch (error) {
      const where = Number.isInteger(error.line) ? `:${error.line}:${error.column ?? 1}` : "";
      return fail(`${file}${where}: ${error.message}`, 1);
    }
  }
  if (!hasSh2Profile(source))
    return fail(`${file}: the unified CLI requires (profile sh2); the legacy base profile has no portable WebAssembly form`, 1);
  if (profile) {
    const error = checkProfile(source, profile);
    if (error) {
      const offset = source.toString("ascii").split("\n").slice(0, error.line - 1).join("\n").length +
        (error.line > 1 ? 1 : 0) + error.column - 1;
      const origin = compiled ? originAt(compiled, offset) : null;
      const where = origin ? `${file}:${origin.sourceLine}:${origin.sourceColumn}` :
        language === "Tessera" ? `${file}:${error.line}:${error.column}` : `generated Tessera:${error.line}:${error.column}`;
      return fail(`${where}: ${error.message}`, 1);
    }
  }
  if (declaresNativeExec(source) && !trustedNativeExec)
    return fail("native_exec runs trusted machine code; pass --trusted-native-exec for this source", 1);
  if (/^\s*\(\s*target\s/.test(source.toString("ascii", 0, 80)))
    return fail("source already has a target header; use --target on the command line");
  const input = target === "wasm" ? Buffer.concat([Buffer.from("(target wasm)\n"), source]) : source;
  const engine = compilerEngine(root, target, engineMode, compilerPath);
  let result;
  try { result = engine.run(input); }
  finally { engine.dispose(); }
  if (result.halt < 0) return fail("source exceeds the hosted compiler's input capacity", 1);
  if (result.halt) {
    const code = result.halt + 256 * (result.offset ?? 0);
    if (language === "Tessera") {
      console.error(`mosaic: refused with code ${result.halt}${result.offset === null ? " (source offset unavailable from the native process status)" : ` at byte ${result.offset}`}`);
      if (result.offset !== null) invoke(node, [path.join(root, "tools/explain.mjs"), "--code", String(code), file]);
    } else {
      const detail = explain(input, code);
      if (result.offset === null) {
        console.error(`mosaic: ${file}: ${detail.message}; source offset unavailable from the native process status`);
        return 1;
      }
      const origin = result.offset >= input.length - source.length ?
        originAt(compiled, result.offset - (input.length - source.length)) : null;
      const where = origin ? `${file}:${origin.sourceLine}:${origin.sourceColumn}` :
        `generated Tessera:${detail.line ?? "?"}:${detail.column ?? "?"}`;
      console.error(`mosaic: ${where}: ${detail.message}`);
    }
    return 1;
  }
  if (command === "explain") {
    console.log(`ok: ${file} -> ${target}, ${result.output.length} bytes`);
    return 0;
  }
  if (command === "check") {
    console.log(`ok: ${file} -> ${target}, ${result.output.length} bytes`);
    return 0;
  }
  const extension = target === "wasm" ? ".wasm" : target === "win64" || target === "arm64-windows" ? ".exe" : target === "arm64-android" ? ".so" : target === "arm64-object" ? ".o" : target === "esp32" ? ".bin" : target === "pico2" ? ".uf2" : target === "arm64-macos" ? ".macho" : ".elf";
  const sourceExtension = path.extname(sourcePath);
  const stem = sourceExtension ? sourcePath.slice(0, -sourceExtension.length) : sourcePath;
  const destination = path.resolve(output || (command === "run" ?
    path.join(root, "build", "mosaic-cli-run" + extension) :
    stem + extension));
  fs.mkdirSync(path.dirname(destination), {recursive: true});
  if (command === "run" && ["esp32", "pico2"].includes(target))
    return fail(`this program runs on a board: see ${target.toUpperCase()}-TARGET.md`, 2);
  if (command === "run" && target === "arm64-object") return fail("an object is linked into a program: see ARM64-OBJECT-TARGET.md", 2);
  if (refusalExit !== undefined) {
    try { result.output = withRefusalExit(result.output, refusalExit, target); }
    catch (error) { return fail(error.message); }
  }
  fs.writeFileSync(destination, stackMiB === undefined ? result.output : withPeStackReserve(result.output, stackMiB));
  if (header !== undefined) fs.writeFileSync(path.resolve(header), objectHeader(Buffer.from(result.output)));
  if (command === "build") {
    console.log(`${destination}: ${result.output.length} bytes (${target})`);
    return 0;
  }
  let runInput;
  if (values.length) {
    const packed = Calima.inputOf(compiled.ast, values);
    if (packed.halt) return packed.halt;
    runInput = Buffer.from(packed.input);
  } else runInput = inputFile ? fs.readFileSync(inputFile) : fs.readFileSync(0);
  if (target === "wasm") {
    const W = createRequire(import.meta.url)(path.join(root, "wasm/sh2-wasm-f64-strict.js"));
    const compiled = W.compile(source.toString("ascii"));
    if (!Buffer.from(compiled.bytes).equals(Buffer.from(result.output)))
      return fail("compiler and JavaScript target produced different WebAssembly bytes", 1);
    const ran = W.instantiate(compiled).run(runInput);
    process.stdout.write(Buffer.from(ran.output));
    return ran.halt;
  }
  const system = target === "win64" || target === "arm64-windows" ? "win32" : target === "arm64-macos" ? "darwin" : "linux";
  if (process.platform !== system || (["arm64-macos", "arm64-windows"].includes(target) && process.arch !== "arm64"))
    return fail(`cannot run ${target} on ${process.platform} ${process.arch}`, 2);
  if (process.platform !== "win32") fs.chmodSync(destination, 0o755);
  // the programs of another processor run under its emulator (user mode)
  const emulator = {"armv7-linux": ["qemu-arm", "-cpu", "cortex-a15"], "riscv32-linux": ["qemu-riscv32"],
    "riscv64-linux": process.arch === "riscv64" ? null : ["qemu-riscv64"],
    "xtensa-linux": ["qemu-xtensa", "-cpu", "de212"],
    "arm64-linux": process.arch === "arm64" ? null : ["qemu-aarch64"],
    "arm64-android": process.arch === "arm64" ? null : ["qemu-aarch64"]}[target];
  const ran = spawnSync(emulator ? emulator[0] : destination, emulator ? [...emulator.slice(1), destination] : [],
    {input: runInput, maxBuffer: 64 * 1024 * 1024});
  if (ran.error && emulator) return fail(`running ${target} programs needs ${emulator[0]} on the PATH`, 2);
  if (ran.error) throw ran.error;
  process.stdout.write(ran.stdout);
  process.stderr.write(ran.stderr);
  return ran.status ?? 1;
}

try { process.exitCode = await main(); }
catch (error) { console.error(`mosaic: ${error.message}`); process.exitCode = 2; }
