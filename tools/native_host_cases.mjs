// native_host_cases: platform modules, a C host for each, and what a run must print (r009).
//
// Used by tests/r009_bindings.mjs (Windows: the native program inside a C host, against the JS
// target) and by tools/make-linux.mjs (the same cases prepared for tools/linux-check.sh, which
// builds and runs them on Linux). Both compare a native run with the text made here from the
// module run as WebAssembly by the JS target, so a Linux run and a Windows run that pass are
// equal to each other too.
//
//   hostCases(root) -> [{id, source, c, message, inputs: [hex], expected: [text]}]
//
// A host is built from its C file and native/mosaic-loader.c, which embeds the bridge
// for its system as bytes, and is run as
//   host <program> <message> [<input as hex>]
// It prints one line "call ..." for each host call, then "halt N", "fuel N" (spent), "output HEX".
//
// Two kinds of case:
//   - the platform examples, with native/host_demo.c (the C form of examples/NN.host.mjs);
//   - generated modules with binds of 0, 1, 2 and 4 regions each way and up to 6 parameters, and
//     a generated C host that follows one script (below); scriptedImports is that script for
//     the JS target and scriptedProfile for the generated bindings layer.
//
// The script of a generated host. calls counts the calls made so far; want is the first
// parameter when it is a u64, else calls.
//   - a line: call NAME, each argument (a u64 in decimal, an f64 as the 16 hex digits of its
//     bits), "reads" and every reads region whole as hex, then for a source "-> RESULT",
//     then "writes" and every writes region whole as hex, as the call leaves it;
//   - a source with one writes region fills its first min(want, length) bytes and returns want
//     (so a want above the length halts the module with 11);
//   - a source with two or more writes regions fills every byte of each and returns
//     want + calls: a plain number, which nothing checks;
//   - a source without writes returns want * 3 + calls (u64) or calls + 0.25 (f64);
//   - byte j of writes region w is filled with (calls * 31 + w * 7 + j + 1) mod 256.
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {pathToFileURL} from "node:url";

const hex = bytes => Buffer.from(bytes).toString("hex");
const READ_POOL = ["d0", "ba0", "ra0", "d1"], WRITE_POOL = ["ba1", "ra1", "ba2", "ba3"];
const PARAMS = [[], ["u64"], ["u64", "f64"], ["u64", "u64", "f64", "f64", "u64"], ["u64", "f64", "u64", "f64", "u64", "f64"]];

// A module with a sink for each count of reads regions in sizes and a source for each pair of
// counts, an f64 source, and a source that reads and writes the same regions. sizes [0, 1] is a
// module every compiler since r005 accepts; with 2 or 4 it needs r009.
export function bindModule(name, sizes) {
  const multi = sizes.some(n => n > 1);
  const binds = [], calls = [];
  let k = 0;
  const list = (word, pool, n) => (n ? ` (${word} ${pool.slice(0, n).join(" ")})` : "");
  const args = types => types.map((t, j) => (j === 0 ? " want" : t === "u64" ? ` (add want (u64 ${j}))` : j % 2 ? ` (f64 ${j}.5)` : " (utof want)")).join("");
  const params = types => types.map((t, j) => `(p${j} ${t})`).join(" ");
  for (const r of sizes) {
    const types = PARAMS[k++ % PARAMS.length];
    binds.push(` (bind s${r} (class sink) (params ${params(types)})${list("reads", READ_POOL, r)})`);
    calls.push(`   (host s${r}${args(types)})`);
  }
  for (const r of sizes) for (const w of sizes) {
    const types = PARAMS[k++ % PARAMS.length];
    binds.push(` (bind q${r}${w} (class source) (params ${params(types)}) (returns u64)${list("reads", READ_POOL, r)}${list("writes", WRITE_POOL, w)})`);
    calls.push(`   (assign acc (add (mul acc (u64 31)) (host q${r}${w}${args(types)})))`);
  }
  binds.push(` (bind fq (class source) (params (p0 f64) (p1 u64)) (returns f64) (reads ${multi ? "ra0 d0" : "ra0"}))`);
  calls.push("   (assign acc (add acc (cast u64 (host fq (f64 0.5) want))))");
  binds.push(multi ? " (bind both (class source) (params (p0 u64)) (returns u64) (reads ba1 ra1) (writes ra1 ba1))"
                   : " (bind both (class source) (params (p0 u64)) (returns u64) (reads ba1) (writes ba1))");
  calls.push("   (assign acc (add (mul acc (u64 31)) (host both want)))");
  return `(module ${name} (profile sh2) (entry main)
 (fuel 4000) (effects platform) (input 4) (output 8)
${binds.join("\n")}
 (data d0 (bytes "constant"))
 (data d1 (hex 01 02 03))
 (arena ba0 8 (bytes))
 (arena ra0 3 (record (v u64)))
 (arena ba1 16 (bytes))
 (arena ra1 2 (record (k u64) (x u64 2)))
 (arena ba2 5 (bytes))
 (arena ba3 24 (bytes))
 (fn main (params) (locals (want u64) (acc u64) (i u64)) (returns u64)
  (block
   (assign want (u64 3))
   (if (lt (u64 0) (len input)) (block (assign want (cast u64 (get input byte (u64 0))))) (block))
   (put ba0 byte (u64 1) (u8 9))
   (put ra0 v (u64 2) (add want (u64 1000)))
${calls.join("\n")}
   (for 16 i (u64 0) (cap ba1) (block (assign acc (add (mul acc (u64 33)) (cast u64 (get ba1 byte i))))))
   (for 5 i (u64 0) (cap ba2) (block (assign acc (add (mul acc (u64 33)) (cast u64 (get ba2 byte i))))))
   (for 24 i (u64 0) (cap ba3) (block (assign acc (add (mul acc (u64 33)) (cast u64 (get ba3 byte i))))))
   (for 2 i (u64 0) (cap ra1) (block
    (assign acc (add (mul acc (u64 33)) (add (get ra1 k i) (add (geta ra1 x i (u64 0)) (geta ra1 x i (u64 1))))))))
   (putword output byte (u64 0) acc)
   (return (u64 8)))))
`;
}

// A platform module with (depth N): natively one more halt exit (32) and one more cell after the
// host table's. down calls itself want times; with a want of 9 the module halts 32.
export const DEEP = `(module deep (profile sh2) (entry main)
 (fuel 1000) (effects platform) (input 1) (output 8) (depth 4)
 (bind q00 (class source) (params (p0 u64)) (returns u64))
 (fn down (params (n u64)) (locals) (returns u64)
  (block
   (if (eq n (u64 0)) (block (return (host q00 n))) (block))
   (return (add (u64 1) (call down (sub n (u64 1)))))))
 (fn main (params) (locals (want u64)) (returns u64)
  (block
   (assign want (u64 1))
   (if (lt (u64 0) (len input)) (block (assign want (cast u64 (get input byte (u64 0))))) (block))
   (putword output byte (u64 0) (call down want))
   (return (u64 8)))))
`;

// ---- the script, three times: for the JS target's raw imports, for the bindings layer, in C ----
const f64Bits = x => { const d = new DataView(new ArrayBuffer(8)); d.setFloat64(0, x); return d.getBigUint64(0).toString(16).padStart(16, "0"); };
const regionsOf = b => ({reads: b.readsAll || (b.reads ? [b.reads] : []), writes: b.writesAll || (b.writes ? [b.writes] : [])});
const M64 = (1n << 64n) - 1n;

// One call of the script. params: the declared types; values: BigInt or Number; reads, writes:
// Uint8Array views of the module's memory. Returns the result (BigInt, Number or undefined).
function scripted(state, b, values, reads, writes) {
  const calls = BigInt(state.calls);
  const want = b.params[0] === "u64" ? BigInt.asUintN(64, BigInt(values[0])) : calls;
  let line = "call " + b.name;
  b.params.forEach((t, k) => { line += " " + (t === "u64" ? BigInt.asUintN(64, BigInt(values[k])).toString() : f64Bits(values[k])); });
  line += " reads";
  for (const view of reads) line += " " + hex(view);
  let result;
  const fill = (view, w, n) => { for (let j = 0; j < n; j++) view[j] = Number((calls * 31n + BigInt(w) * 7n + BigInt(j) + 1n) & 255n); };
  if (b.class === "source") {
    if (writes.length === 1) {
      fill(writes[0], 0, Number(want < BigInt(writes[0].length) ? want : BigInt(writes[0].length)));
      result = want;
    } else if (writes.length > 1) {
      writes.forEach((view, w) => fill(view, w, view.length));
      result = (want + calls) & M64;
    } else result = b.returns === "u64" ? (want * 3n + calls) & M64 : Number(calls) + 0.25;
    line += " -> " + (b.returns === "u64" ? result.toString() : f64Bits(result));
  }
  line += " writes";
  for (const view of writes) line += " " + hex(view);
  state.lines.push(line);
  state.calls += 1;
  return result;
}

// The import object for W.instantiate(compiled, imports); attach(instance) before the run.
export function scriptedImports(compiled) {
  const state = {calls: 0, lines: []};
  let instance = null;
  const table = {};
  for (const b of compiled.bindings) {
    const {reads, writes} = regionsOf(b);
    table[b.name] = (...raw) => {
      const memory = instance.memory();
      let at = b.params.length;
      const view = () => { const v = memory.subarray(raw[at], raw[at] + raw[at + 1]); at += 2; return v; };
      const r = reads.map(view), w = writes.map(view);
      [...reads, ...writes].forEach((a, k) => {
        if (raw[b.params.length + 2 * k] !== a.offset || raw[b.params.length + 2 * k + 1] !== a.bytes) state.lines.push("BAD BOUNDS " + b.name + " " + a.name);
      });
      return scripted(state, b, raw.slice(0, b.params.length), r, w);
    };
  }
  return {imports: {mosaic_platform: table}, lines: state.lines, attach(x) { instance = x; }};
}

// The profile for a layer made by tools/make_bindings.mjs (reads: "view", so that a region that
// is read and written is seen as the module's memory, as a raw import sees it).
export function scriptedProfile(compiled) {
  const state = {calls: 0, lines: []};
  const profile = {};
  for (const b of compiled.bindings) {
    const {reads, writes} = regionsOf(b);
    const fn = (...args) => scripted(state, b, args.slice(0, b.params.length),
      args.slice(b.params.length, b.params.length + reads.length), args.slice(b.params.length + reads.length));
    profile[b.name] = {fn, bigint: true};
  }
  return {profile, lines: state.lines};
}

// The C host of a module: the same script. bindings: compile(source).bindings.
export function scriptedHostC(name, bindings) {
  const out = [`/* GENERATED by tools/native_host_cases.mjs: the scripted host of module ${name}. */`,
    "#include <stdio.h>", "#include <stdlib.h>", "#include <string.h>", "#include \"mosaic-loader.h\"", "",
    "static uint64_t calls;",
    "static void hex(const void *bytes, uint64_t n) { printf(\" \"); for (const unsigned char *p = bytes; n--; ++p) printf(\"%02x\", *p); }",
    "static void bits(double x) { uint64_t b; memcpy(&b, &x, 8); printf(\" %016llx\", (unsigned long long)b); }",
    "static void fill(void *to, uint64_t w, uint64_t n) { for (uint64_t j = 0; j < n; ++j) ((unsigned char *)to)[j] = (unsigned char)(calls * 31 + w * 7 + j + 1); }", ""];
  for (const b of bindings) {
    const {reads, writes} = regionsOf(b);
    const ret = b.returns === null ? "void" : b.returns === "u64" ? "uint64_t" : "double";
    const parts = [...b.params.map((t, k) => `${t === "u64" ? "uint64_t" : "double"} p${k}`),
      ...reads.map((_, k) => `const void *r${k}, uint64_t r${k}n`), ...writes.map((_, k) => `void *w${k}, uint64_t w${k}n`)];
    out.push(`static MOSAIC_HOST_ABI ${ret} h_${b.name}(${parts.join(", ") || "void"}) {`);
    out.push(`    uint64_t want = ${b.params[0] === "u64" ? "p0" : "calls"};`, "    (void)want;");
    out.push(`    printf("call ${b.name}");`);
    b.params.forEach((t, k) => out.push(t === "u64" ? `    printf(" %llu", (unsigned long long)p${k});` : `    bits(p${k});`));
    out.push("    printf(\" reads\");");
    reads.forEach((_, k) => out.push(`    hex(r${k}, r${k}n);`));
    if (b.class === "source") {
      if (writes.length === 1) out.push("    fill(w0, 0, want < w0n ? want : w0n);", "    uint64_t result = want;");
      else if (writes.length > 1) out.push(...writes.map((_, k) => `    fill(w${k}, ${k}, w${k}n);`), "    uint64_t result = want + calls;");
      else out.push(b.returns === "u64" ? "    uint64_t result = want * 3 + calls;" : "    double result = (double)calls + 0.25;");
      out.push(b.returns === "u64" ? "    printf(\" -> %llu\", (unsigned long long)result);" : "    printf(\" ->\"); bits(result);");
    }
    out.push("    printf(\" writes\");");
    writes.forEach((_, k) => out.push(`    hex(w${k}, w${k}n);`));
    out.push("    printf(\"\\n\");", "    ++calls;", b.class === "source" ? "    return result;" : "", "}");
  }
  out.push("", "int main(int argc, char **argv) {", "    static mosaic_program p;", "    mosaic_result r;", "    (void)bits; (void)fill;",
    "    unsigned char input[64], *output;", "    size_t digits = argc == 4 ? strlen(argv[3]) : 0;",
    "    if (argc != 3 && argc != 4) { fprintf(stderr, \"usage: host <program> <message> [<input as hex>]\\n\"); return 2; }",
    "    if (digits > 128 || digits % 2) { fprintf(stderr, \"host: input\\n\"); return 2; }",
    "    if (mosaic_load(&p, argv[1])) { fprintf(stderr, \"%s\\n\", p.error); return 2; }",
    `    if (p.binding_count != ${bindings.length}) { fprintf(stderr, "host: the module has %d bindings\\n", p.binding_count); return 2; }`);
  bindings.forEach((b, k) => out.push(`    if (mosaic_bind(&p, "${b.name}", (mosaic_host_function)h_${b.name}) != ${k}) { fprintf(stderr, "%s\\n", p.error); return 2; }`));
  out.push("    for (size_t k = 0; k < digits / 2; ++k) { char two[3] = {argv[3][2 * k], argv[3][2 * k + 1], 0}; input[k] = (unsigned char)strtoul(two, 0, 16); }",
    "    output = malloc((size_t)p.output_cells + 1);",
    "    if (!output || mosaic_run(&p, input, digits / 2, output, &r)) { fprintf(stderr, \"%s\\n\", p.error); return 2; }",
    "    printf(\"halt %llu\\nfuel %llu\\noutput\", (unsigned long long)r.halt, (unsigned long long)(p.fuel - r.fuel_left));",
    "    hex(output, r.length);", "    printf(\"\\n\");", "    mosaic_unload(&p);", "    free(output);", "    return 0;", "}", "");
  return out.join("\n").replace(/\n\n}/g, "\n}");
}

// What a host prints after its call lines. output: "output" and a space before the hex digits,
// also when there are none (the generated host and host_demo.c both print it so).
export const ending = run => `halt ${run.halt}\nfuel ${run.used}\noutput ${hex(run.output)}\n`;

export async function hostCases(root) {
  const W = createRequire(import.meta.url)(path.resolve(root, "wasm", "sh2-wasm-f64-strict.js"));
  const read = file => fs.readFileSync(path.resolve(root, file), "latin1").replace(/\r\n/g, "\n");
  const cases = [];
  // the platform examples and their hand-written C host
  const table = JSON.parse(read("examples/EXPECTED.json"));
  for (const example of table.examples.filter(e => e.host)) {
    const source = read("examples/" + example.file), compiled = W.compile(source);
    if (compiled.effects !== "platform") continue; // system examples own their OS bindings
    const host = await import(pathToFileURL(path.resolve(root, "examples", example.host)).href);
    const inputs = example.cases.map(c => c.input);
    const expected = inputs.map(input => {
      const platform = host.makeHost(example.host_message);
      const instance = W.instantiate(compiled, platform.imports);
      platform.attach(instance);
      const run = instance.run(Buffer.from(input, "hex"));
      return platform.calls.map(c => "call " + c + "\n").join("") + ending(run);
    });
    cases.push({id: "example-" + example.file.replace(/\.hlir$/, ""), source, c: read("native/host_demo.c"), message: example.host_message, inputs, expected});
  }
  // generated modules: at most one region each way (as before r009), then 0, 1, 2 and 4
  // ("wide" has no bind with exactly one writes region: no count is checked, whatever want is)
  const WANTS = ["", "00", "05", "10", "11", "18", "19", "ff"];
  for (const [name, source, inputs] of [["single", bindModule("single", [0, 1]), WANTS], ["matrix", bindModule("matrix", [0, 1, 2, 4]), WANTS],
                                        ["wide", bindModule("wide", [0, 2, 4]), WANTS], ["deep", DEEP, ["", "00", "02", "03", "09"]]]) {
    const compiled = W.compile(source);
    const expected = inputs.map(input => {
      const platform = scriptedImports(compiled);
      const instance = W.instantiate(compiled, platform.imports);
      platform.attach(instance);
      const run = instance.run(Buffer.from(input, "hex"));
      return platform.lines.map(l => l + "\n").join("") + ending(run);
    });
    cases.push({id: "scripted-" + name, source, c: scriptedHostC(name, compiled.bindings), message: "-", inputs, expected});
  }
  return cases;
}

// ---- r010: bodies the loader must refuse ---------------------------------------------------------
// native/mosaic-loader.c reads a body instruction by instruction before it runs any of it (see
// mosaic-loader.c, "the body, instruction by instruction"). These functions make, from a program
// the compiler wrote (ELF or PE), copies with one change in the body each, and say what the
// loader must answer: "mosaic-loader: the body is refused at byte 0x... of the code: REASON".
// Every change is made at a place where an instruction starts: at a function's first
// instructions (each function opens with push %rbp; mov %rsp,%rbp; movabs $frame,%rax: a 10-byte
// instruction at +4 that the changes overwrite), or at the host call sequence.

// Where the parts of a program are, as mosaic-loader.c finds them. Offsets count from the first
// byte of the code (the .text section, or the ELF file's byte 0x1000).
export function programLayout(bytes) {
  const b = Buffer.from(bytes);
  let text, start, stub, startup;
  if (b[0] === 0x4d && b[1] === 0x5a) {
    const pe = b.readUInt32LE(0x3c), sections = pe + 24 + b.readUInt16LE(pe + 20) + 40;
    const at = b.readUInt32LE(sections + 20);
    text = {offset: at, bytes: b.readUInt32LE(sections + 8)};
    start = b.readUInt32LE(pe + 24 + 16) - b.readUInt32LE(sections + 12);
    stub = 27; startup = 382;
  } else {
    text = {offset: 0x1000, bytes: b.length - 0x1000};
    start = Number(b.readBigUInt64LE(24) - b.readBigUInt64LE(80)) - 0x1000;
    stub = 24; startup = 376;
  }
  const t = b.subarray(text.offset, text.offset + text.bytes);
  const first = start + 5, after = first + t.readUInt32LE(start + 1), stubs = (after - first) / stub;
  const body = after + startup;
  const call = after + startup - (stub === 27 ? 165 : 162);
  const entry = call + 15 + t.readInt32LE(call + 11);
  const tail = t.subarray(t.length - 8).toString("latin1") === "MOSAICN1";
  const end = tail ? Number(t.readBigUInt64LE(t.length - 48)) : t.length;
  const hostCell = tail ? t.readBigUInt64LE(t.length - 24) : -1n;
  return {text, first, stub, stubs, body, end, entry, hostCell: hostCell === (1n << 64n) - 1n ? -1n : hostCell, t};
}

const FILL = [0x50, 0x58, 0x50, 0x58, 0x50, 0x58, 0x50, 0x58, 0x50, 0x58];     // push %rax; pop %rax: in the forms
// One-instruction byte strings outside the compiler's forms: each, put at an instruction start,
// must be refused there as "an instruction the compiler does not emit".
export const FOREIGN = {
  syscall: "0f05", sysenter: "0f34", int80: "cd80", int3: "cc", int1: "f1", hlt: "f4", ud2: "0f0b", iretq: "48cf",
  retf: "cb", ret_imm: "c20800", jmp_far_ind: "ff2c24", call_far_ind: "ff1c24", rex_call_far: "48ff18", jmp_rax: "ffe0",
  call_rax: "ffd0", call_mem: "ff10", jmp_mem: "ff20", jmp_rel8: "eb00", jrcxz: "e300", loop: "e200", in_al: "e400",
  out_al: "e600", in_dx: "ec", out_dx: "ee", cli: "fa", sti: "fb", pushf: "9c", popf: "9d", mov_sreg: "8ec0",
  enter: "c8000000", leave: "c9", x87: "d9c0", fwait: "9b", movsb: "a4", stosb: "aa", rep_stosq: "f348ab", cpuid: "0fa2",
  rdtsc: "0f31", system_0f01: "0f01d0", lock_add: "f0480100", fs_load: "64488b00", addr32_load: "67488b00",
  cs_load: "2e488b00", push_rbx: "53", pop_rsp: "5c", mov_bh: "b700", xchg: "4887c0", cmov: "480f44c0", bad_06: "06",
  bad_62: "62", bad_9a: "9a", bad_d6: "d6", absolute: "488b042500000000",
};

// [{id, bytes, at, reason}]: bytes the whole program file changed, at the offset in the code of the
// refusal, reason the text after it.
export function bodyMutants(bytes) {
  const L = programLayout(bytes), out = [];
  const put = (id, at, hexOrBytes, reason, refusedAt = at) => {
    const copy = Buffer.from(bytes);
    const patch = typeof hexOrBytes === "string" ? Buffer.from(hexOrBytes, "hex") : Buffer.from(hexOrBytes);
    patch.copy(copy, L.text.offset + at);
    out.push({id, bytes: copy, at: refusedAt, reason});
  };
  const rel32 = (from, size, target) => { const b = Buffer.alloc(4); b.writeInt32LE(target - (from + size)); return [...b]; };
  const jump = (op, from, target) => [op, ...rel32(from, 5, target), ...FILL.slice(0, 5)];        // 10 bytes over the movabs
  const NOT = "an instruction the compiler does not emit";
  const sites = [["first", L.body], ...(L.entry !== L.body ? [["entry", L.entry]] : [])];
  for (const [where, f] of sites) {
    for (const [name, hex] of Object.entries(FOREIGN)) put(`${where}-${name}`, f + 4, hex, NOT);
    put(`${where}-int3-at-cmp`, f + 14, "cc", NOT);
    put(`${where}-jmp-past-end`, f + 4, jump(0xe9, f + 4, L.end + 16), "a jump that leaves the body");
    put(`${where}-jmp-before-body`, f + 4, jump(0xe9, f + 4, L.body - 8), "a jump that leaves the body");
    put(`${where}-jmp-exit-0`, f + 4, jump(0xe9, f + 4, L.first), "a jump that leaves the body");
    put(`${where}-jcc-past-end`, f + 4, [0x0f, 0x84, ...rel32(f + 4, 6, L.end + 1000), ...FILL.slice(0, 4)], "a jump that leaves the body");
    put(`${where}-jmp-mid-instruction`, f + 4, jump(0xe9, f + 4, f + 2), "a branch lands inside an instruction");
    put(`${where}-call-not-function`, f + 4, jump(0xe8, f + 4, f + 1), "a call that does not land on a function of the body");
    put(`${where}-call-past-end`, f + 4, jump(0xe8, f + 4, L.end + 64), "a call that does not land on a function of the body");
    put(`${where}-rip-store`, f + 4, [0x48, 0x89, 0x05, 0, 0, 0, 0, ...FILL.slice(0, 3)], "a rip-relative operand that is not a lea of constant bytes");
    put(`${where}-rip-load`, f + 4, [0x48, 0x8b, 0x05, 0, 0, 0, 0, ...FILL.slice(0, 3)], "a rip-relative operand that is not a lea of constant bytes");
    put(`${where}-rip-lea-code`, f + 4, [0x48, 0x8d, 0x05, ...rel32(f + 4, 7, L.body), ...FILL.slice(0, 3)], "a rip-relative operand that is not a lea of constant bytes");
    put(`${where}-host-call-alone`, f + 4, [0x41, 0xff, 0xd3, ...FILL.slice(0, 7)], "a host call without its sequence");
    put(`${where}-r11-named`, f + 4, [0x4d, 0x89, 0xdb, ...FILL.slice(0, 7)], "r11 named outside a host call sequence");
  }
  // the host call sequence: mov host*8(%r12),%r11; test; je exit 11; mov 8k(%r11),%r11; test; je exit 11
  if (L.hostCell >= 0n) {
    const load = Buffer.from("4d8b9c24", "hex"), cell = Buffer.alloc(4);
    cell.writeUInt32LE(Number(L.hostCell) * 8);
    const pattern = Buffer.concat([load, cell, Buffer.from("4d85db0f84", "hex")]);
    const s = L.t.indexOf(pattern, L.body);
    if (s >= 0 && s < L.end) {
      put("host-index-out-of-range", s + 17, [0x4d, 0x8b, 0x9b, 0xf8, 0xff, 0xff, 0x7f], "the host call sequence differs (binding index)");
      put("host-index-not-a-multiple", s + 17, [0x4d, 0x8b, 0x9b, 0x04, 0, 0, 0], "the host call sequence differs (binding index)");
      put("host-test-missing", s + 8, FILL.slice(0, 3), "the host call sequence differs");
      put("host-je-not-exit-11", s + 13, [...rel32(s + 11, 6, L.first + 12 * L.stub)], "the host call sequence differs", s + 11);
      put("jmp-into-host-sequence", L.body + 4, jump(0xe9, L.body + 4, s + 8), "a branch lands inside a host call sequence", L.body + 4);
    }
  }
  return out;
}

// What a host prints on stderr for a refused body.
export const refusalText = m => `mosaic-loader: the body is refused at byte 0x${m.at.toString(16)} of the code: ${m.reason}\n`;

// A C program that loads each program it is given with native/mosaic-loader.c and runs none of
// it: "loaded FILE" or "REFUSED FILE: why", exit status 1 when one is refused. With --extent FILE
// OFFSET FROM TO (hex) it prints how far the bytes of FILE from OFFSET + FROM to OFFSET + TO read
// as instructions of the compiler's forms (mosaic_decode_extent), as an offset from OFFSET.
export const LOAD_CHECK_C = `/* GENERATED by tools/native_host_cases.mjs: load programs with mosaic-loader.c and run nothing (r010). */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "mosaic-loader.h"

int main(int argc, char **argv) {
    int refused = 0;
    if (argc == 6 && !strcmp(argv[1], "--extent")) {
        FILE *f = fopen(argv[2], "rb");
        size_t offset = strtoul(argv[3], 0, 16), from = strtoul(argv[4], 0, 16), to = strtoul(argv[5], 0, 16), got;
        unsigned char *b = malloc(offset + to + 1);
        if (!f || !b || fseek(f, 0, SEEK_SET) || fread(b, 1, offset + to, f) != offset + to) { fprintf(stderr, "load-check: cannot read %s\\n", argv[2]); return 2; }
        fclose(f);
        got = mosaic_decode_extent(b + offset, from, to);
        printf("%zx\\n", got);
        free(b);
        return got == to ? 0 : 1;
    }
    for (int k = 1; k < argc; ++k) {
        static mosaic_program p;
        if (mosaic_load(&p, argv[k])) { printf("REFUSED %s: %s\\n", argv[k], p.error); ++refused; }
        else { printf("loaded %s\\n", argv[k]); mosaic_unload(&p); }
    }
    return refused ? 1 : 0;
}
`;
