// Independent defined-input comparisons for the adapted Go, Python and Rust profiles.
// Requires the named toolchains; no language silently passes because its toolchain is missing.
//   node tests/profile_references.mjs --compiler NATIVE_COMPILER [--go PATH] [--python PATH] [--rustc PATH]
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import * as Calima from "../calima/calima.mjs";
import {compileProfile} from "../polyglot/profiles/compile.mjs";

const require = createRequire(import.meta.url);
const P = require("../polyglot/profiles/core.cjs");
const options = {go: "go", python: process.platform === "win32" ? "python" : "python3", rustc: "rustc", compiler: null};
for (let i = 2; i < process.argv.length; i += 2) {
  const key = process.argv[i]?.replace(/^--/, "");
  if (!Object.hasOwn(options, key) || !process.argv[i + 1]) throw new Error("usage: node tests/profile_references.mjs --compiler PATH [--go PATH] [--python PATH] [--rustc PATH]");
  options[key] = process.argv[i + 1];
}
if (!options.compiler) throw new Error("--compiler NATIVE_COMPILER is required");
const work = fs.mkdtempSync(path.join(os.tmpdir(), "mosaic-profile-reference-"));
const env = {...process.env, GOCACHE: path.join(work, "go-cache"), GOTOOLCHAIN: "local", GOPROXY: "off", GOSUMDB: "off", GO111MODULE: "off"};
let checks = 0;
const invoke = (exe, args, extra = {}) => {
  const p = spawnSync(exe, args, {encoding: "utf8", maxBuffer: 1 << 20, env, ...extra});
  if (p.error) throw p.error;
  assert.equal(p.status, 0, `${exe} ${args[0] || ""}: ${p.stderr}`);
  return p.stdout.trim();
};
const binary = name => path.join(work, name + (process.platform === "win32" ? ".exe" : ""));
const selected = [0, 1, 2, 4, 5, 6, 7, 8]; // excludes the intentional loop-limit refusal
const inputs = {
  0: [["0"], ["1"], ["10"], ["1000"]],
  1: [["9007199254740993"], ["18446744073709551614"]],
  2: [["-7"], ["0"], ["7"], ["-2147483647"]],
  4: [["-100"], ["0"], ["21"], ["1073741823"]],
  5: [["-7", "3"], ["7", "-3"], ["7", "3"], ["-7", "-3"]],
  6: [["7", "3"], ["-5", "2"]],
  7: [["0"], ["1"], ["3"], ["20"]],
  8: [["-1"], ["0"], ["1"], ["4"]],
};
const goHelpers = `type MosaicInt interface { ~int32 | ~uint64 }
func mosaic_require(ok bool) { if !ok { panic("requirement failed") } }
func mosaic_add[T MosaicInt](a, b T) T { return a + b }
func mosaic_sub[T MosaicInt](a, b T) T { return a - b }
func mosaic_mul[T MosaicInt](a, b T) T { return a * b }
func mosaic_div[T MosaicInt](a, b T) T { return a / b }
func mosaic_mod[T MosaicInt](a, b T) T { return a % b }
func mosaic_neg[T MosaicInt](a T) T { return -a }
`;
const rustHelpers = type => `fn mosaic_require(ok: bool) { assert!(ok); }
fn mosaic_add(a: ${type}, b: ${type}) -> ${type} { a.checked_add(b).unwrap() }
fn mosaic_sub(a: ${type}, b: ${type}) -> ${type} { a.checked_sub(b).unwrap() }
fn mosaic_mul(a: ${type}, b: ${type}) -> ${type} { a.checked_mul(b).unwrap() }
fn mosaic_div(a: ${type}, b: ${type}) -> ${type} { a.checked_div(b).unwrap() }
fn mosaic_mod(a: ${type}, b: ${type}) -> ${type} { a.checked_rem(b).unwrap() }
fn mosaic_neg(a: ${type}) -> ${type} { a.checked_neg().unwrap() }
`;
const argsFor = (program, language) => program.params.map((name, i) => {
  const arg = language === "Go" ? `os.Args[${i + 1}]` : language === "Rust" ? `argv[${i}]` : `sys.argv[${i + 1}]`;
  if (language === "Go") return `${name}Raw, err${i} := strconv.Parse${program.type === "i32" ? "Int" : "Uint"}(${arg}, 10, ${program.type === "i32" ? "32" : "64"}); if err${i} != nil { panic(err${i}) }; ${name} := ${program.type === "i32" ? "int32" : "uint64"}(${name}Raw)`;
  if (language === "Rust") return `let ${name}: ${program.type} = ${arg}.parse().unwrap();`;
  return "";
}).filter(Boolean);

try {
  invoke(options.go, ["version"]);
  invoke(options.python, ["--version"]);
  invoke(options.rustc, ["--version"]);
  for (const index of selected) {
    const sample = P.SAMPLES[index];
    const original = P.parse(sample.src, "Calima");
    for (const language of ["Go", "Python", "Rust"]) {
      const source = P.project(original, language);
      const compiled = compileProfile(source, language);
      assert.equal(compiled.semanticId, P.id(original));
      checks++;
      const nativeBuild = spawnSync(options.compiler, [], {input: compiled.tessera, maxBuffer: 1 << 20});
      if (nativeBuild.error) throw nativeBuild.error;
      assert.equal(nativeBuild.status, 0, `${language} ${sample.name} Mosaic compile: ${nativeBuild.stderr}`);
      const mosaicExe = binary(`mosaic_${language}_${index}`);
      fs.writeFileSync(mosaicExe, nativeBuild.stdout);
      fs.chmodSync(mosaicExe, 0o755);
      const wasm = Calima.load(compiled.ast);
      let executable, command, prefix = [];
      if (language === "Go") {
        const file = path.join(work, `case_${index}.go`);
        fs.writeFileSync(file, `package main\nimport ("fmt"; "os"; "strconv")\n${goHelpers}\n${source}\nfunc main() {\n${argsFor(original, "Go").join("\n")}\nfmt.Print(${original.name}(${original.params.join(", ")}))\n}\n`);
        executable = binary(`go_${index}`);
        invoke(options.go, ["build", "-o", executable, file]);
        command = executable;
      } else if (language === "Rust") {
        const file = path.join(work, `case_${index}.rs`);
        fs.writeFileSync(file, `${rustHelpers(original.type)}\n${source}\nfn main() { let argv: Vec<String> = std::env::args().skip(1).collect();\n${argsFor(original, "Rust").join("\n")}\nprintln!("{}", ${original.name}(${original.params.join(", ")})); }\n`);
        executable = binary(`rust_${index}`);
        invoke(options.rustc, ["-Awarnings", "-o", executable, file]);
        command = executable;
      } else {
        const code = `import sys\nI32 = int\nU64 = int\ndef quotient(a,b): return (abs(a)//abs(b)) * (-1 if (a < 0) != (b < 0) else 1)\ndef remainder(a,b): return a - quotient(a,b)*b\n${source}\nprint(${original.name}(*map(int,sys.argv[1:])))\n`;
        command = options.python;
        prefix = ["-B", "-c", code];
      }
      for (const given of inputs[index]) {
        const reference = P.execute(original, given);
        assert.equal(typeof reference.value, "string", `${sample.name} ${given} must have a defined result`);
        const actual = invoke(command, [...prefix, ...given]);
        assert.equal(actual, reference.value, `${language} ${sample.name} ${given}`);
        const wasmResult = wasm.run(given);
        assert.equal(wasmResult.value?.toString(), actual, `${language} ${sample.name} WebAssembly ${given}`);
        const packed = Calima.inputOf(compiled.ast, given).input;
        const native = spawnSync(mosaicExe, [], {input: Buffer.from(packed), maxBuffer: 1 << 20});
        if (native.error) throw native.error;
        assert.equal(native.status, 0, `${language} ${sample.name} native ${given}`);
        assert.equal(native.stdout.length, 8, `${language} ${sample.name} native result width`);
        const word = native.stdout.readBigUInt64LE(0);
        const nativeValue = (original.type === "i32" ? BigInt.asIntN(64, word) : word).toString();
        assert.equal(nativeValue, actual, `${language} ${sample.name} native ${given}`);
        checks += 3;
      }
    }
  }
  console.log(`RESULT PASS ${checks} checks; Go, Python and Rust references against native and WebAssembly`);
} finally {
  fs.rmSync(work, {recursive: true, force: true});
}
