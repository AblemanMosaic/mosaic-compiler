# Examples

A ladder of small complete Tessera programs. Each file starts with a comment that says what it
teaches. Every one was compiled and run on both targets; `EXPECTED.json` holds, for each case,
the input bytes, the output bytes or the halt code, and the fuel spent, all taken from real runs.

| File | Teaches |
|---|---|
| `01_smallest.hlir` | the least a module can be: the header forms, an entry that returns 0 |
| `02_bytes.hlir` | reading the input stream and writing the output stream; a bounded loop |
| `03_arithmetic.hlir` | integer operators, wrapping to the type's width, `cast`, division by zero (halt 6) |
| `04_checked.hlir` | `cadd`: halt 5 instead of a wrapped sum |
| `05_signed.hlir` | `i32` and `i64`: `sdiv`, `srem`, `ashr`, signed `lt`, `get32`/`put32` with casts |
| `06_loops.hlir` | loop limits as literals, nested loops, halt 9 |
| `07_fuel.hlir` | how fuel is counted, with a worked count; halt 8 |
| `08_functions.hlir` | parameters, results, early return, recursion and mutual recursion |
| `09_arenas.hlir` | a record arena: `get`, `put`, `cap` |
| `10_byte_arena.hlir` | a packed byte arena; `get32`, `put32`, `putword` at unaligned indexes; halt 4 |
| `11_data.hlir` | constant bytes: `data` with `bytes` and `hex`, `len`, a `define` |
| `12_f64.hlir` | f64 literals and maths, `utof`, `ftoi` (halt 5), bit casts |
| `13_require.hlir` | `require` with and without a code |
| `14_platform.hlir` | a platform module: `bind`, `host`, `reads`, `writes`; its host is `14_platform.host.mjs` |
| `15_params12.hlir` | a call with twelve parameters of mixed types |
| `16_short_circuit.hlir` | `and`/`or` evaluate both sides; `andthen`/`orelse` do not |
| `17_for.hlir` | the counted loop `for`: what it is short for, its fuel with a worked count, halt 9 |
| `18_named_codes.hlir` | `require` codes given by the name of a define; halts 12, 13, 14 |
| `19_for_types.hlir` | `for` with an `i32` and a `u8` variable: signed test, the end at the greatest value, halt 9 |
| `20_depth.hlir` | `(depth N)`: a bound on how deep calls go; halt 32 on every target instead of an engine's stack error |
| `21_regions.hlir` | region parameters: one routine for two byte arenas, two record arenas and two data forms; halt 4 at each arena's own end |
| `22_records.hlir` | array fields with `geta` and `puta`; `copy` of a whole record, in one arena and between two, and of bytes; a record shape with an array as a region parameter |
| `23_multi_bind.hlir` | a binding with several regions: `(writes keys vals)`, `(reads title keys sums)`; the result of a bind with two writes regions is a plain number; its host is `23_multi_bind.host.mjs` |
| `pi/pi_display.hlir` | a row of a display: a table of records, and pixels packed into 16 bits; for [`arm64-object`](../ARM64-OBJECT-TARGET.md) too |
| `pi/pi_keys.hlir` | a system module: keys read with their times, and a history moved by an overlapping `copy` |
| `broken/b1_reserved_name.hlir` | refused, category 13: a local named by a reserved word |
| `broken/b2_if_without_else.hlir` | refused, category 16: an `if` with one branch |
| `broken/b3_for_variable.hlir` | refused, category 15: a `for` whose variable is an f64, not an integer |

## Running them

```
node examples/run.mjs                       all checks; uses build/mosaic-compiler.exe if it exists
node examples/run.mjs path\to\compiler.exe  the same with another compiler
```

The two programs in `pi/` have their own test, `node tests/pi_streams.mjs`, which needs the native compiler.

Without a compiler the script checks everything it can with the JS target alone (Node 22, no
other dependency): output, halt code and fuel of every case, the host calls of the platform
example, and that the broken sources are refused. With a compiler it also requires the
compiler's WebAssembly output to equal the JS target's byte for byte, compiles each example to a
Windows program and runs it (output on stdout, halt code as exit code), and checks what
`tools/explain.mjs` says about the broken sources. It ends with `RESULT PASS n checks`.

To build the compiler first: `node tools/bootstrap.mjs . build/mosaic-compiler.exe`.

One example by hand, with Node:

```js
const fs = require("fs");
const W = require("./wasm/sh2-wasm-f64-strict.js");
const compiled = W.compile(fs.readFileSync("examples/02_bytes.hlir", "latin1"));
const run = W.instantiate(compiled).run(Buffer.from("abc"));
console.log(run.halt, Buffer.from(run.output).toString(), run.used);   // 0 cba 13n
```

and natively (in `cmd`; `in.txt` holds the input bytes):

```
cmd /c "build\mosaic-compiler.exe < examples\02_bytes.hlir > reverse.exe"
cmd /c ".\reverse.exe < in.txt > out.txt"
```

The platform examples (14 and 23) need a host. In WebAssembly that is `14_platform.host.mjs` or
`23_multi_bind.host.mjs` (a few small functions; see `run.mjs` for how one is attached). Run by
itself as a native program an example has no host, so its first host call halts 11; the script
checks exactly that. A native host is a C table of functions: `native/host_demo.c` is the C
form of the two JavaScript hosts and runs the compiled program inside itself, on Windows and on
Linux (GCC builds it; `DESIGN-NOTES.md` section J). This script does not build it;
`tests/r009_bindings.mjs` and `tools/linux-check.sh` do, and compare what it prints with the
JavaScript host's calls.

To see a refusal explained:

```
node tools/explain.mjs examples/broken/b1_reserved_name.hlir
```

The language reference is `LANGUAGE.md`.
