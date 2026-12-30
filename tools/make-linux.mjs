// Prepare a folder for linux-check.sh: the Linux (ELF64, x86-64) compiler and what it must do.
//
//   node make-linux.mjs <repo root> <out folder>
//
// Node alone, on any system: no seed binary is run. source/growable-compiler-v1.hlir is the base
// source of the compiler; compiled, it is a compiler that writes Linux programs. Here the JS target
// compiles it to a wasm module (as bootstrap.mjs does with the Win64 source), and that module, given
// the same source, writes the Linux compiler. The same module also says what the Linux compiler must
// answer for each case, since it is the same program on another host.
//
// The folder:
//   mosaic-compiler-linux            the Linux compiler (ELF)
//   growable-compiler-v1.hlir        its source (fixed point: it must rebuild itself)
//   win64-growable-compiler-v1.hlir  the Windows compiler's source (the Linux compiler builds a Linux
//                                    program that writes Windows programs; that one must write the Windows compiler)
//   WINDOWS-COMPILER.sha256          the hash that Windows compiler must have
//   CASES.txt                        one case a line: ID COMPILE_STATUS run|norun RUN_STATUS
//   cases/ID.hlir                    the source; cases/ID.expect the compiler's output if status 0;
//                                    cases/ID.in and cases/ID.out the input and output of a run
//   HOSTS.txt                        one platform program a line: ID MESSAGE INPUT ... (hex, or - for none)
//   host/ID.hlir, host/ID.expect     its source and the Linux program the compiler must write
//   host/ID.c                        its C host; host/ID.K.out what the host must print for input K
//   host/mosaic-loader.c ...         native/mosaic-loader.c and .h, mosaic-host.h, mosaic-bridge-bytes.h
//   LOADS.txt, host/load-check.c     (r010) the Linux programs of the cases, the hosts and the examples
//                                    (load/NAME.elf), which the loader must load (it reads every body before it
//                                    runs it), and a C program that loads them
//   COMPILER-EXTENT.txt              (r010) FROM TO (hex, from the ELF file's byte 0x1000): the Linux compiler's code
//                                    from its first function to its end, which must read entirely as instructions
//                                    of the loader's table
//   REFUSALS.txt                     (r010) one changed body a line: HOST_ID CHANGE; host/refuse/HOST_ID.CHANGE.elf
//                                    is host/HOST_ID.expect with one change in its body, and .err what the host
//                                    must write on stderr when the loader refuses it (tools/native_host_cases.mjs)
//   SHA256SUMS                       of every file above
//   linux-check.sh                   copied from beside this script, if it is there
//
// Cases: b- tests/base-fixtures compiled to Linux programs and run (tests/base-fixtures/EXPECTED.json);
//        w- tests/fixtures with a leading (target wasm): the bytes the Windows compiler gives;
//        m- tests/modules with a leading (target wasm), likewise;
//        n- tests/fixtures/accept compiled to Linux programs (r004/r005 forms: the base compiler
//           refuses most of them natively; what it accepts under bounded_stream is run with an empty
//           input against tests/fixtures/EXPECTED.json).
// Host cases (tools/native_host_cases.mjs): the platform examples and generated modules with binds
// of 0, 1, 2 and 4 regions each way. linux-check.sh compiles each with the Linux compiler, builds
// its C host with gcc (the loader and the System V bridge), runs it and compares what it prints
// with the text made here from the same module run as WebAssembly by the JS target.
// A Linux process exit status has only the category. The compiler also writes
// MCDIAG01 plus the source offset to stderr on a refusal; the kit pins both.
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {wasmCompiler, compileWith, sha256, SOURCE} from "./bootstrap.mjs";
import {hostCases, bodyMutants, refusalText, LOAD_CHECK_C} from "./native_host_cases.mjs";

const BASE_SOURCE = "source/growable-compiler-v1.hlir";
const TARGET = Buffer.from("(target wasm)\n", "latin1");

async function main(argv) {
  if (argv.length !== 2) {
    console.error("usage: node make-linux.mjs <repo root> <out folder>");
    return 2;
  }
  const root = argv[0], out = path.resolve(argv[1]);
  if (fs.existsSync(out) && fs.readdirSync(out).length) {
    console.error("the out folder is not empty: " + out);
    return 2;
  }
  const read = file => fs.readFileSync(path.resolve(root, file));
  const hosted = (compiler, bytes) => compileWith(compiler, new Uint8Array(bytes));
  const built = (result, what) => {
    if (result.halt !== 0 || result.output.length === 0) throw new Error(what + ": halt " + result.halt + ", offset " + result.offset);
    return Buffer.from(result.output);
  };
  const files = new Map();                          // path in the folder -> bytes
  const cases = [];
  const loads = [], refusals = [];                  // r010
  const count = {};

  // the two compilers as wasm programs: one writes Linux programs, one writes Windows programs
  const linuxWriter = wasmCompiler(root, BASE_SOURCE), windowsWriter = wasmCompiler(root, SOURCE);
  const baseSource = read(BASE_SOURCE), winSource = read(SOURCE);
  const linuxCompiler = built(hosted(linuxWriter, baseSource), "the Linux compiler");
  if (linuxCompiler.readUInt32BE(0) !== 0x7f454c46) throw new Error("the Linux compiler is not an ELF file");
  const windowsCompiler = built(hosted(windowsWriter, winSource), "the Windows compiler");
  files.set("mosaic-compiler-linux", linuxCompiler);
  files.set("growable-compiler-v1.hlir", baseSource);
  files.set("win64-growable-compiler-v1.hlir", winSource);
  files.set("WINDOWS-COMPILER.sha256", Buffer.from(sha256(windowsCompiler) + "  work/windows-compiler.exe\n"));

  const add = (kind, name, source, run) => {
    const id = kind + "-" + name.replace(/\.hlir$/, "");
    const result = hosted(linuxWriter, source);
    files.set("cases/" + id + ".hlir", source);
    if (result.halt === 0) files.set("cases/" + id + ".expect", Buffer.from(result.output));
    else {
      const diagnostic = Buffer.alloc(16);
      diagnostic.write("MCDIAG01", 0, "ascii");
      diagnostic.writeBigUInt64LE(BigInt(result.offset), 8);
      files.set("cases/" + id + ".diag", diagnostic);
    }
    if (result.halt === 0 && (kind === "b" || kind === "n")) loads.push("cases/" + id + ".expect");
    const runs = result.halt === 0 && run;
    if (runs) {
      files.set("cases/" + id + ".in", run.input);
      files.set("cases/" + id + ".out", run.output);
    }
    cases.push([id, result.halt, runs ? "run" : "norun", runs ? run.status : 0].join(" "));
    const key = kind + (result.halt === 0 ? (runs ? " compiled and run" : " compiled") : " refused");
    count[key] = (count[key] || 0) + 1;
    return result;
  };
  const list = folder => fs.readdirSync(path.resolve(root, folder)).filter(n => n.endsWith(".hlir")).sort();

  // b: the base language
  // (the output words are 64-bit: long integers are quoted before JSON.parse, which would round them)
  const base = JSON.parse(read("tests/base-fixtures/EXPECTED.json").toString("utf8")
    .replace(/([\[,]\s*)([0-9]{15,})(?=\s*[,\]])/g, '$1"$2"')).fixtures;
  for (const name of list("tests/base-fixtures")) {
    const want = base[name];
    let run = null;                                 // a fixture without an expectation: compiled only
    if (want && !("refusal" in want)) {
      const words = Buffer.alloc("halt" in want ? 0 : want.output_words.length * 8);
      if (!("halt" in want)) want.output_words.forEach((w, k) => words.writeBigUInt64LE(BigInt(w), k * 8));
      run = {input: Buffer.from(want.input_hex, "hex"), output: words, status: "halt" in want ? want.halt : 0};
    }
    const result = add("b", name, read("tests/base-fixtures/" + name), run);
    if (want && result.halt !== ("refusal" in want ? want.refusal : 0)) throw new Error("tests/base-fixtures/" + name + ": halt " + result.halt);
  }

  // w, m: (target wasm). The Linux compiler must give the Windows compiler's bytes.
  const fixtures = JSON.parse(read("tests/fixtures/EXPECTED.json").toString("utf8"));
  const wasmCase = (kind, file, name, wantSha) => {
    const source = Buffer.concat([TARGET, read(file)]);
    const result = add(kind, name, source, null), windows = hosted(windowsWriter, source);
    const same = result.halt === windows.halt && Buffer.compare(Buffer.from(result.output), Buffer.from(windows.output)) === 0;
    if (!same) throw new Error(file + ": (target wasm) differs between the Linux and the Windows compiler");
    if (typeof wantSha === "string" && (result.halt !== 0 || sha256(result.output) !== wantSha)) throw new Error(file + ": not the module of EXPECTED.json");
    if (wantSha === null && result.halt === 0) throw new Error(file + ": accepted");
  };
  for (const name of list("tests/fixtures/accept")) wasmCase("w", "tests/fixtures/accept/" + name, name, fixtures.accept[name].wasm_sha256);
  for (const name of list("tests/fixtures/refuse")) wasmCase("w", "tests/fixtures/refuse/" + name, "refuse_" + name, null);
  for (const name of list("tests/modules")) wasmCase("m", "tests/modules/" + name, name, undefined);

  // n: the same accepted fixtures without (target wasm)
  for (const name of list("tests/fixtures/accept")) {
    const want = fixtures.accept[name];
    add("n", name, read("tests/fixtures/accept/" + name), want.effects === "bounded_stream"
      ? {input: Buffer.alloc(0), output: Buffer.from(want.output, "hex"), status: want.halt} : null);
  }

  // h: platform programs inside a C host
  const hosts = [];
  let hostRuns = 0;
  for (const c of await hostCases(root)) {
    const source = Buffer.from(c.source, "latin1");
    files.set("host/" + c.id + ".hlir", source);
    const program = built(hosted(linuxWriter, source), "host case " + c.id);
    files.set("host/" + c.id + ".expect", program);
    loads.push("host/" + c.id + ".expect");
    if (["scripted-single", "scripted-deep", "example-14_platform"].includes(c.id)) {
      for (const m of bodyMutants(program)) {
        files.set("host/refuse/" + c.id + "." + m.id + ".elf", m.bytes);
        files.set("host/refuse/" + c.id + "." + m.id + ".err", Buffer.from(refusalText(m), "latin1"));
        refusals.push(c.id + " " + m.id);
      }
    }
    files.set("host/" + c.id + ".c", Buffer.from(c.c, "latin1"));
    c.expected.forEach((text, k) => files.set("host/" + c.id + "." + k + ".out", Buffer.from(text, "latin1")));
    if (!/^[!-~]+$/.test(c.message)) throw new Error("host case " + c.id + ": the message must be one word");
    hosts.push([c.id, c.message, ...c.inputs.map(input => input || "-")].join(" "));
    hostRuns += c.inputs.length;
  }
  for (const name of ["mosaic-loader.c", "mosaic-loader.h", "mosaic-host.h", "mosaic-bridge-bytes.h"])
    files.set("host/" + name, Buffer.from(read("native/" + name).toString("latin1").replace(/\r\n/g, "\n"), "latin1"));
  files.set("HOSTS.txt", Buffer.from(hosts.join("\n") + "\n"));
  for (const name of list("examples")) {
    const source = read("examples/" + name);
    // The host loader checks host-mediated bodies; a system program has its own OS runtime.
    if (source.includes(Buffer.from("(effects system)"))) continue;
    const result = hosted(linuxWriter, source);
    if (result.halt !== 0) continue;
    files.set("load/" + name.replace(/\.hlir$/, ".elf"), Buffer.from(result.output));
    loads.push("load/" + name.replace(/\.hlir$/, ".elf"));
  }
  files.set("host/load-check.c", Buffer.from(LOAD_CHECK_C, "latin1"));
  const compilerCode = linuxCompiler.subarray(0x1000);
  files.set("COMPILER-EXTENT.txt", Buffer.from(compilerCode.indexOf(Buffer.from("554889e5", "hex")).toString(16) + " " + compilerCode.length.toString(16) + "\n"));
  files.set("LOADS.txt", Buffer.from(loads.join("\n") + "\n"));
  files.set("REFUSALS.txt", Buffer.from(refusals.join("\n") + "\n"));

  files.set("CASES.txt", Buffer.from(cases.join("\n") + "\n"));
  const beside = path.join(path.dirname(fileURLToPath(import.meta.url)), "linux-check.sh");
  if (fs.existsSync(beside)) files.set("linux-check.sh", Buffer.from(fs.readFileSync(beside, "latin1").replace(/\r\n/g, "\n"), "latin1"));
  const sums = [...files].map(([name, bytes]) => sha256(bytes) + "  " + name).join("\n") + "\n";
  files.set("SHA256SUMS", Buffer.from(sums));
  for (const [name, bytes] of files) {
    fs.mkdirSync(path.dirname(path.join(out, name)), {recursive: true});
    fs.writeFileSync(path.join(out, name), bytes);
  }
  // linux-check.sh runs a copied compiler, but other kit consumers run this file directly.
  if (process.platform !== "win32") fs.chmodSync(path.join(out, "mosaic-compiler-linux"), 0o755);
  console.log("Linux compiler: " + linuxCompiler.length + " bytes, sha256 " + sha256(linuxCompiler));
  console.log("Windows compiler it must lead to: " + windowsCompiler.length + " bytes, sha256 " + sha256(windowsCompiler));
  console.log(cases.length + " cases: " + Object.keys(count).sort().map(k => count[k] + " " + k).join(", "));
  console.log(hosts.length + " platform programs with a C host, " + hostRuns + " runs");
  console.log(loads.length + " programs the loader must load, " + refusals.length + " changed bodies it must refuse");
  console.log(files.size + " files in " + out);
  return 0;
}

process.exitCode = await main(process.argv.slice(2));
