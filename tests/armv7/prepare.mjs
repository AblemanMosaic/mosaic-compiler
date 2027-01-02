// Prepares the ARMv7 cross-target tests in OUT (any host with Node):
//   node tests/armv7/prepare.mjs OUT [--full]
// OUT/cases/examples  the examples with the inputs of examples/EXPECTED.json
// OUT/cases/own       tests/armv7/cases
// OUT/cases/router     apps/router/observe1.hlir with 288 accepted and 20 refused lines
// OUT/cases/far         long jumps, large frames and arenas (tests/riscv32/make-far.mjs)
// OUT/system          the system programs (system.sh); hostcall.mjs makes its own program
// OUT/float           the floating-point program and its records (make-float.mjs)
// OUT/arith           the arithmetic program and its records (make-arith.mjs; --full: every pair)
// OUT/object          the programs and arguments of the arm64-object target (tests/arm64/object)
// OUT/arm64           the cases of the ARM64 targets alone (tests/arm64/make-cases.mjs)
// The RISC-V, Xtensa and ARM64 targets use the same cases and records (run.sh in tests/riscv32, riscv64, xtensa, arm64).
// Then, on Linux x86-64 with qemu-arm:  bash tests/armv7/run.sh X86_64_LINUX_COMPILER OUT
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {makeTarget} from "../../tools/make-target.mjs";
const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, "../..");
const out = process.argv[2];
if (!out) { console.error("usage: node tests/armv7/prepare.mjs OUT [--full]"); process.exit(2); }
const ex = path.join(out, "cases/examples"), own = path.join(out, "cases/own");
fs.mkdirSync(ex, {recursive: true}); fs.mkdirSync(own, {recursive: true});
const expected = JSON.parse(fs.readFileSync(path.join(root, "examples/EXPECTED.json"), "utf8"));
let inputs = 0;
for (const e of expected.examples) {
  fs.copyFileSync(path.join(root, "examples", e.file), path.join(ex, e.file));
  e.cases.forEach((c, i) => { fs.writeFileSync(path.join(ex, e.file.replace(/\.hlir$/, "") + "." + i + ".in"), Buffer.from(c.input || "", "hex")); inputs++; });
}
for (const f of fs.readdirSync(path.join(here, "cases"))) fs.copyFileSync(path.join(here, "cases", f), path.join(own, f));
const router = path.join(out, "cases/router"); fs.mkdirSync(router, {recursive: true});
fs.copyFileSync(path.join(root, "apps/router/observe1.hlir"), path.join(router, "observe1.hlir"));
const links = ["up", "down", "absent", "unreadable"], lines = [];
for (const mode of ["json", "packed"]) for (const lan of links) for (const wan of links)
  for (const n of ["0", "9", "127", "128", "1000", "4096", "4097", "99999", "unreadable"]) lines.push(`observe1 ${mode} ${lan} ${wan} ${n}\n`);
lines.push("", "\n", "observe1 json up up 1", "observe1 json up up 01\n", "observe1 json up up 100000\n", "observe1 json up up -1\n",
  "observe1 json up  up 1\n", " observe1 json up up 1\n", "observe1 json up up 1 \n", "observe1 json up up 1\r\n", "observe1\tjson up up 1\n",
  "observe1 JSON up up 1\n", "observe2 json up up 1\n", "observe1 json up up\n", "observe1 json up up \n", "observe1 json up up 1 1\n",
  "observe1 json up up 1\n\n", "observe1 json up upp 1\n", "observe1 json up up 1\0\n", "x".repeat(70) + "\n");
lines.forEach((l, i) => fs.writeFileSync(path.join(router, "observe1." + i + ".in"), l, "latin1"));
const system = path.join(out, "system"); fs.mkdirSync(system, {recursive: true});
fs.copyFileSync(path.join(here, "system/probe.hlir"), path.join(system, "probe.hlir"));
for (const f of ["console", "clock", "file", "args", "save", "sparse"]) fs.copyFileSync(path.join(root, `tests/system_${f}.hlir`), path.join(system, `system_${f}.hlir`));
fs.copyFileSync(path.join(root, "tests/system-file-data.txt"), path.join(system, "system-file-data.txt"));
for (const f of ["difftest.sh", "arith.sh", "float.sh", "system.sh", "hostcall.mjs", "run.sh"]) fs.copyFileSync(path.join(here, f), path.join(out, f));
for (const t of ["armv7", "riscv32", "riscv64", "xtensa", "arm64-linux", "arm64-android", "arm64-macos", "arm64-windows", "arm64-object"]) fs.copyFileSync(path.join(root, `source/${t}-growable-compiler-v1.hlir`), path.join(out, `${t}-growable-compiler-v1.hlir`));
// the Thumb-2 code of the pico2 target without the chip, for tests/pico2/thumb.sh
makeTarget("thumb", ["armv7", "softfloat"], path.resolve(out, "thumb-growable-compiler-v1.hlir"));
fs.copyFileSync(path.join(here, "../riscv32/run.sh"), path.join(out, "run-riscv32.sh"));
for (const f of ["run.sh", "hostcall.mjs"]) fs.copyFileSync(path.join(here, "../riscv64", f), path.join(out, f.replace(".", "-riscv64.")));
fs.copyFileSync(path.join(here, "../riscv32/strict.mjs"), path.join(out, "strict.mjs"));
for (const [f, to] of [["run.sh", "run-xtensa.sh"], ["strict.sh", "strict-xtensa.sh"], ["strict.hlir", "strict.hlir"]])
  fs.copyFileSync(path.join(here, "../xtensa", f), path.join(out, to));
fs.copyFileSync(path.join(here, "../arm64/run.sh"), path.join(out, "run-arm64.sh"));
fs.copyFileSync(path.join(here, "../arm64/jni-probe.mjs"), path.join(out, "jni-probe.mjs"));
for (const f of ["macho.mjs", "winpe.mjs"]) fs.copyFileSync(path.join(here, "../arm64", f), path.join(out, f));
for (const f of ["objlink.mjs", "object.sh"]) fs.copyFileSync(path.join(here, "../arm64", f), path.join(out, f));
const object = path.join(out, "object"); fs.mkdirSync(object, {recursive: true});
for (const f of fs.readdirSync(path.join(here, "../arm64/object"))) fs.copyFileSync(path.join(here, "../arm64/object", f), path.join(object, f));
// a row of a display, and what the conversion gives, worked out here
const row = Buffer.from(Array.from({length: 5120}, (_, i) => i * 71 + (i >> 4) * 13 & 255)), pixels = Buffer.alloc(640);
for (let i = 0; i < 320; i++) pixels.writeUInt16LE(row[16 * i + 2] >> 3 << 11 | row[16 * i + 1] >> 2 << 5 | row[16 * i] >> 3, 2 * i);
fs.copyFileSync(path.join(root, "examples/pi/pi_display.hlir"), path.join(object, "display.hlir"));
fs.writeFileSync(path.join(object, "display.in"), row); fs.writeFileSync(path.join(object, "display.out"), pixels);
fs.copyFileSync(path.join(here, "../arm64/hostcall.mjs"), path.join(out, "hostcall-arm64.mjs"));
const arm64 = spawnSync(process.execPath, [path.join(here, "../arm64/make-cases.mjs"), path.join(out, "arm64")], {stdio: "inherit"});
if (arm64.status) process.exit(arm64.status);
for (const f of ["apps/native_body_runner.hlir", "tests/system_window.hlir"]) fs.copyFileSync(path.join(root, f), path.join(out, "arm64/refused", path.basename(f)));
const far = spawnSync(process.execPath, [path.join(here, "../riscv32/make-far.mjs"), path.join(out, "cases/far")], {stdio: "inherit"});
if (far.status) process.exit(far.status);
fs.renameSync(path.join(out, "cases/far/toofar.hlir"), path.join(out, "toofar.hlir"));
const made = spawnSync(process.execPath, [path.join(here, "make-arith.mjs"), path.join(out, "arith"), ...process.argv.slice(3)], {stdio: "inherit"});
if (made.status) process.exit(made.status);
const floats = spawnSync(process.execPath, [path.join(here, "make-float.mjs"), path.join(out, "float")], {stdio: "inherit"});
if (floats.status) process.exit(floats.status);
console.log(`${expected.examples.length} examples with ${inputs} inputs, ${fs.readdirSync(own).filter(f => f.endsWith(".hlir")).length} own cases`);
