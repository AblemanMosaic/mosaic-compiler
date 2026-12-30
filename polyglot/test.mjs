// Mosaic Polyglot C front end: self-checking test. Needs only Node; run it from anywhere.
//
//   node polyglot/test.mjs
//
// 1. The typed model: the C reader's MCIR of the Polyglot lab's whole-program fixture (v28, and
//    its edited form) equals, byte for byte, the MCIR the Polyglot pipeline wrote for the same C
//    through Clang (polyglot/fixtures); those fixture files lower and run here too.
// 2. The examples: every input in examples/EXPECTED.json (values from runs of the original C
//    built with GCC) through the lowering and the JS target: the same output and halt.
// 3. C semantics probes: conversions and operators against values worked out by hand, and the
//    halts where C is undefined or a stated bound is passed.
// 4. The lowering's shapes: a canonical for loop becomes a Tessera `for`, a struct assignment a
//    `copy`, an array parameter a region parameter.
// 5. Refusals, each with the reason it must give.
//
// Prints RESULT PASS n checks (exit code 0) or RESULT FAIL (exit code 1).

import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {readC, lower, stringify, compileC, compileFile, Refusal} from "./pgc.mjs";
import {PROBES} from "./probes.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const W = createRequire(import.meta.url)(path.join(HERE, "..", "wasm", "sh2-wasm-f64-strict.js"));
let checks = 0;
const failures = [];
function ok(condition, name, detail) {
  checks++;
  if (!condition) {
    failures.push(name);
    if (failures.length <= 25) console.log("FAIL " + name + (detail ? "\n  " + detail : ""));
  }
}
const run = (tessera, input) => {
  const r = W.instantiate(W.compile(tessera)).run(new Uint8Array(input));
  return {halt: r.halt, output: Buffer.from(r.output)};
};
const fixture = (name) => fs.readFileSync(path.join(HERE, "fixtures", name), "latin1");

// 1. the typed model against the Polyglot pipeline's MCIR
{
  const source = fs.readFileSync(path.join(HERE, "examples", "pure_app.c"), "latin1");
  for (const [file, text] of [["v28-pure-app.mcir", source], ["v28-pure-app-edited.mcir", source.replace("sum_to(10)", "sum_to(11)")]]) {
    const theirs = fixture(file);
    ok(stringify(JSON.parse(theirs)) === theirs, file + ": the fixture is canonical JSON (sorted keys, no spaces)");
    const mine = readC(text);
    ok(stringify(mine.polyglot) === stringify(JSON.parse(theirs).polyglot), file + ": the C reader's MCIR equals the Polyglot pipeline's byte for byte");
    ok(stringify({...mine, mosaic: undefined}) === theirs, file + ": with the Mosaic part left out, the whole artifact is the fixture's bytes");
  }
  // the fixtures themselves (no loop bounds in them: the bound is given)
  for (const [file, value] of [["v28-pure-app.mcir", 55], ["v28-pure-app-edited.mcir", 66]]) {
    const r = run(lower(JSON.parse(fixture(file)), {bound: 100, status: "byte"}), []);
    ok(r.halt === 0 && r.output.length === 1 && r.output[0] === value, file + ": lowered from the fixture, the exit status " + value + " as the output byte", JSON.stringify(r));
  }
  try { lower(JSON.parse(fixture("v28-pure-app.mcir")), {status: "byte"}); ok(false, "an MCIR loop without a bound is refused"); }
  catch (e) { ok(e instanceof Refusal && /no stated bound/.test(e.message), "an MCIR loop without a bound is refused", e.message); }
  try { lower(JSON.parse(fixture("v2-hash-string.mcir")), {bound: 100}); ok(false, "v2-hash-string.mcir is refused"); }
  catch (e) { ok(e instanceof Refusal && /unsigned long is refused/.test(e.message), "v2-hash-string.mcir (unsigned long, char pointers) is refused", e.message); }
  const other = JSON.parse(fixture("v28-pure-app.mcir"));
  other.polyglot.legend = other.polyglot.legend.slice().reverse();
  try { lower(other, {bound: 100}); ok(false, "another legend is refused"); }
  catch (e) { ok(/legend/.test(e.message), "an MCIR with another legend is refused", e.message); }
}

// 2. the examples against the GCC-built originals' recorded runs
const expected = JSON.parse(fs.readFileSync(path.join(HERE, "examples", "EXPECTED.json"), "utf8"));
for (const [name, cases] of Object.entries(expected)) {
  let tessera;
  try { tessera = compileFile(path.join(HERE, "examples", name)).tessera; }
  catch (e) { ok(false, name + " compiles", e.message); continue; }
  for (const c of cases) {
    const input = c.hex !== undefined ? Buffer.from(c.hex, "hex") : Buffer.from(c.input, "latin1");
    const want = c.output_hex !== undefined ? Buffer.from(c.output_hex, "hex") : Buffer.from(c.output, "latin1");
    const r = run(tessera, input);
    ok(r.halt === c.halt && Buffer.compare(r.output, want) === 0, name + " on " + JSON.stringify(c.input ?? c.hex).slice(0, 40), "halt " + r.halt + " output " + JSON.stringify(r.output.toString("latin1").slice(0, 80)));
  }
}

// 3. semantics probes
for (const p of PROBES) {
  let tessera;
  try { tessera = compileC(p.src); }
  catch (e) { ok(false, "probe compiles: " + p.name, e.message); continue; }
  for (const c of p.cases) {
    const r = run(tessera, Buffer.from(c.input, "latin1"));
    const good = c.halt ? r.halt === c.halt && r.output.length === 0 : r.halt === 0 && Buffer.compare(r.output, Buffer.from(c.output)) === 0;
    ok(good, "probe: " + p.name + " on " + JSON.stringify(c.input), "halt " + r.halt + " output [" + [...r.output].join(",") + "]");
  }
}

// 4. shapes of the lowering
{
  const t = compileFile(path.join(HERE, "examples", "records.c")).tessera;
  ok(/\(copy a_table \(cast u64 v_j\) a_table/.test(t) && /\(copy a_moving \(u64 0\) a_table/.test(t), "a struct assignment becomes a copy");
  ok(/\(fn f_print_entry \(params \(v_e \(record \(m_line i32\) \(m_score i32\) \(m_name u8 8\) \(m_name_length i32\)\)\)/.test(t), "an array-of-struct parameter becomes a record region parameter");
  ok(/\(geta v_e m_name/.test(t), "an array field of a struct is read with geta");
  const a = compileFile(path.join(HERE, "examples", "aes128.c")).tessera;
  ok(/\(arena a_state 4 \(record \(v u8 4\)\)\)/.test(a) && /\(puta a_state v /.test(a), "a two-dimensional array is a record arena with an array field");
  ok(/\(data a_sbox \(hex/.test(a) && /\(data a_rcon \(hex/.test(a), "a const byte table is a data form");
  const c = compileFile(path.join(HERE, "examples", "crc8.c")).tessera;
  ok(/\(fn f_crc8 \(params \(v_msg \(bytes read\)\)/.test(c), "a const uint8_t array parameter is a (bytes read) region parameter");
  ok(/\(for 256 v_i \(i32 0\) \(i32 256\)/.test(c), "a canonical for loop becomes a Tessera for");
  ok(!/\(for /.test(compileC("int main(void) { int s = 0; /* bound 9 */ for (int i = 0; i < 9; i++) { if (i == 5) break; s += i; } return s - s; }")), "a for loop with a break is lowered with while");
}

// 5. refusals
const REFUSALS = [
  ["int main(void) { int n = 0; while (n < 3) n++; return 0; }", /a loop needs a stated bound/],
  ["int main(void) { int n = 0; /* bound 3 */ n++; return 0; }", /must stand directly before for, while or do/],
  ["int main(void) { int x = 1; int y = *x; return y; }", /dereference is refused/],
  ["int main(void) { int x = 1; int y = &x; return 0; }", /address-of operator is refused/],
  ["int main(void) { double d; return 0; }", /double is refused/],
  ["int main(void) { return 1.5; }", /floating literal/],
  ["int main(void) { long n = 1; return 0; }", /long is refused: it is 32 bits on Windows and 64 on Linux/],
  ["int main(void) { char c = 1; return 0; }", /plain char is refused/],
  ["#include <stdint.h>\nint main(void) { uint16_t c = 1; return 0; }", /no 16-bit type/],
  ["int main(void) { return 10UL; }", /long is 32 bits on Windows/],
  ["int main(void) { goto end; }", /goto is refused/],
  ["int main(void) { return 0; }\nint f(int n) { if (n == 0) return 0; return f(n - 1); }", /recursion \(f\) needs a stated bound on call depth/],
  ["/* mosaic: depth=8 */\nint f(int n) { int a[4]; a[0] = n; if (n == 0) return 0; return f(n - 1); }\nint main(void) { return f(2); }", /local array in a recursive function/],
  ["#include <stdio.h>\nint main(void) { putchar(\"x\"[0]); return 0; }", /string literals are refused/],
  ["#include <stdio.h>\nint main(void) { int x = getchar() + getchar(); return x; }", /C leaves their order unspecified/],
  ["#include <stdio.h>\nint g;\nint f(void) { g = 2; return 1; }\nint main(void) { int x = g + f(); return x; }", /may change g, which the same expression also uses/],
  ["int main(void) { int x = 1; x = x++ + 1; return 0; }", /also uses it: C leaves the order unspecified/],
  ["#include <stdio.h>\nint main(void) { int a = 1, b = 0; if (a && (b = getchar())) return 0; return 0; }", /right operand of && or \|\|/],
  ["int main(void) { int x = 1, y = 0; switch (x) { case 1: y = 1; case 2: y = 2; break; } return y; }", /falling through from one case into the next is refused/],
  ["#if 1\nint main(void) { return 0; }\n#endif", /preprocessing directive refused/],
  ["#include <stdlib.h>\nint main(void) { return 0; }", /#include <stdlib.h> is refused/],
  ["typedef int word;\nint main(void) { return 0; }", /typedef is refused/],
  ["union u { int a; };\nint main(void) { return 0; }", /union is refused/],
  ["struct p { int x; };\nint main(void) { struct p q; return 0; }", /a local struct variable is refused/],
  ["struct p { int x; };\nstruct p q = {1, 2};\nint main(void) { return 0; }", /more initialisers than struct fields/],
  ["struct p { int x[2]; };\nstruct p q = {{1, 2}};\nint main(void) { return 0; }", /an initialised struct needs scalar fields only/],
  ["#define SQ(x) ((x) * (x))\nint main(void) { return 0; }", /function-like macro is refused/],
  ["void main(void) { }", /main must be int main\(void\)/],
  ["int main(void) { int a = 1, b = 2; a = (a, b); return 0; }", /comma operator is refused/],
  ["int main() { return 0; }", /write \(void\)/],
  ["struct in { int v; };\nstruct out { struct in i; };\nint main(void) { return 0; }", /nested records are refused/],
  ["#include <stdint.h>\nuint8_t buf[4];\nint f(uint8_t b[]) { return b[0]; }\nint main(void) { return f(buf + 1); }", /an array is not a value|only a whole array/],
  ["int main(void) { int x = 1; lbl: x = 2; return 0; }", /labels are refused/],
  ["int main(void) { int x = 08; return 0; }", /integer literal 08 is refused/],
  ["#include <stdio.h>\nint main(void) { int c = 200; putchar('\\xff'); return 0; }", /character literal above 127/],
  ["int f(void);\nint main(void) { return f(); }", /declared but not defined/],
  ["int main(void) { int x = y; return 0; }", /y is not declared/],
  ["int main(void) { putchar(1); return 0; }", /function putchar is not declared before its use|needs #include <stdio.h>/],
];
for (const [src, want] of REFUSALS) {
  try {
    compileC(src);
    ok(false, "refused: " + JSON.stringify(src).slice(0, 70), "it was accepted");
  } catch (e) {
    ok(e instanceof Refusal && want.test(e.message), "refused with its reason: " + JSON.stringify(src).slice(0, 70), e.message);
  }
}

for (const f of failures.slice(25)) console.log("FAIL " + f);
console.log((failures.length ? "RESULT FAIL " : "RESULT PASS ") + checks + " checks" + (failures.length ? ", " + failures.length + " failed" : ""));
process.exit(failures.length ? 1 : 0);
