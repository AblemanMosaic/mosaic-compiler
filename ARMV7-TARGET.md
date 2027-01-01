# The ARMv7 Linux target (`armv7-linux`)

The Mosaic Compiler writes static ARMv7-A Linux programs from Tessera, with no assembler,
linker or C library: integer and floating-point programs, from standard input to standard
output, and system programs that use files, arguments and a clock. It was written for a router (Cortex-A15 class, OpenWrt) and is tested under
`qemu-arm -cpu cortex-a15`.

```
node tools/mosaic.mjs build apps/router/observe1.hlir --target armv7-linux --refusal-exit 2 -o observe1
node tools/mosaic.mjs run   examples/02_bytes.hlir   --target armv7-linux --input FILE     (Linux, needs qemu-arm)
node tools/mosaic.mjs check examples/06_loops.hlir   --target armv7-linux --engine compare
```

The target builds on Windows and Linux x64 hosts, with the native compiler (`--engine native`)
or the hosted WebAssembly one (the default). Both give the same bytes.

## What is compiled

| | |
|---|---|
| Accepted | every type, `f64` with all its operations included; every form of the language; `(effects bounded_stream)`; `(effects system)` with `console_read`, `console_write`, `clock_ms`, `file_read`, `arg_read` and `file_write`; `(effects platform)` (see Host calls) |
| Refused, category 22 | the system bindings `window_io` and `native_exec`; the compiler's own module `native_compiler` |
| The same as the other targets | the front end: every other refusal, with the same category; the halts and their codes; fuel and loop limits |

A program gives the same output bytes and the same exit code as the x86-64 Linux program built
from the same source. `tests/armv7/` holds the target to that (see Tests).

## The program

| Item | Value |
|---|---|
| Instruction set | ARMv7-A, A32 (no Thumb), little-endian; `movw`/`movt`, `umull`, `mla`. No divide instruction and no NEON. A program without `f64` uses no VFP (a platform program reads and writes FPSCR); `f64` needs VFPv4 (`vfma`), which Cortex-A7, A15 and A17 have and Cortex-A8 and A9 do not |
| File | ELF32, `EM_ARM`, `e_flags` `0x05000400`; two program headers: one `PT_LOAD` (read, execute) that holds the whole file at `0x10000`, and `PT_GNU_STACK` (read, write). No section headers, no interpreter, no dynamic section |
| Entry | `0x11000` (file offset 4096) |
| System calls | `mmap2` (192) once, for the arenas; `read` (3) on descriptor 0; `write` (4) on descriptor 1; `exit_group` (248). Nothing else |
| Memory | the stack, and one anonymous private mapping: 8 bytes for each cell of the input, the output and the arenas, and the raw input and output bytes |
| Exit status | 0 with the output written; a halt code (4..11, 32, or a `require` code 12..31) with nothing written; 2 when standard input holds more than `(input N)` bytes; 3 when a system call fails |

`--refusal-exit N` (build and run): the halts of the program's own `require` codes (12..31)
exit with status N instead. The router programs refuse malformed input with exit status 2, and
Tessera has no form for an exit status, so this is a build option and not a language change.
Only the twenty `mov r0, #code` instructions of those halt entries differ.

## How values are held

Every value is 64 bits, as on the other native targets, in a pair of registers:

| Registers | Use |
|---|---|
| `r0`, `r1` | the value of an expression (low word, high word) |
| `r2`, `r3` | the second operand |
| `r4`, `r5` | a third value (a count, a remainder) |
| `r6`, `r7`, `r12`, `lr` | scratch inside one operation |
| `r8` | bytes of input read |
| `r9` | fuel |
| `r10` | the first cell of the arenas |
| `r11` | the frame |

`u8`, `u32` and `bool` are kept zero-extended and `i32` sign-extended to 64 bits, exactly as the
x86-64 compiler keeps them, so a bound, an overflow check or a comparison is the same rule on
the same 64-bit value. Locals are 8 bytes each below `r11`. Arguments are pushed by the caller,
8 bytes each (a region parameter is two), and removed by the caller.

Four routines are written once into every program and called with `bl`: unsigned 64-bit divide
and remainder (one bit a step), the signed divide that wraps it, and unsigned and signed
multiply that report an exact product that does not fit 64 bits (for `cmul`).

## Floating point

An `f64` rests in a register pair as its 64 bits; `d0` to `d15` are used only inside one
operation. The results are those of the other targets bit for bit:

- `add sub mul fdiv fsqrt ffma` are the VFP instructions. A NaN result is then replaced by the one
  the other targets give: the first NaN operand, made quiet, or `0xFFF8000000000000`.
- `itof` and `utof` convert the two halves exactly and add them, so they round once. `ftoi` and
  the four roundings are integer and VFP code (ARMv7 has no instruction for them).
- `fsin` and `fcos` are the operations of the other targets in the same order, not fused.

## System programs

The bindings are system calls: `read`, `write`, `clock_gettime(CLOCK_MONOTONIC)`, `openat` with
`O_LARGEFILE`, `close`. Their rules are those of `LANGUAGE.md` section 14.1.

## Host calls

An `(effects platform)` program compiles, and run by itself halts 11 at its first host call, as on
the other native targets. A host finds the address of its table in the host cell; a table entry is
a 4-byte function address, in the order of the `bind` forms. A function is called by the procedure
call standard with floating-point registers (AAPCS-VFP), every argument 64 bits wide, a region's
address and length too:

```
uint64_t fetch(uint64_t limit, uint64_t bytes, uint64_t length);
```

FPSCR is kept across the call to a host. The loader for C hosts (`native/mosaic-loader.h`) is for x64 only:
there is none for ARMv7 yet.

## How the compiler is made

`source/armv7-growable-compiler-v1.hlir` is the ARMv7 compiler: a Tessera program like the other
two compiler sources. It is generated:

```
node tools/make-armv7.mjs            writes it
node tools/make-armv7.mjs --check    compares the file with what the sources give
                                     (tools/make-target.mjs does the work, for riscv32-linux too)
```

from `source/growable-compiler-v1.hlir` (the x86-64 Linux compiler) and
`source/armv7-backend.hlir`. The reader, the type rules and the refusals are the x86-64
compiler's functions unchanged. The backend file replaces the 41 functions that write machine
code, patches 9 places inside 5 others and adds 34 of its own; its header describes the format. The
helpers the front end calls (`rr`, `mem`, `imm`, `branch`, ...) keep their names and arguments
and write the ARM code of the same operation; a shape the front end never uses is refused.

Any Mosaic compiler builds it: the Windows compiler gives a Windows program that writes ARM
programs, the Linux compiler a Linux one, and the hosted engine runs it as WebAssembly.

## Tests

```
node tests/armv7/prepare.mjs OUT                 any host with Node
bash tests/armv7/run.sh X86_64_COMPILER OUT      Linux x86-64 with qemu-arm
```

- `difftest.sh`: each program is compiled for x86-64 and for ARMv7 and run on the same inputs;
  stdout and the exit code must be equal. The cases are the 24 examples with the inputs of
  `examples/EXPECTED.json`, and `tests/armv7/cases` (copies between all kinds of region,
  overlapping both ways; word access; one halt of each kind), and `apps/router/observe1.hlir`
  with 308 lines.
- `arith.sh`: 32,440 records, one operation each on two 64-bit values cast to one of the five
  integer types: `add sub mul cadd csub cmul band bor bxor bnot shl eq lt`, divide, remainder,
  right shift (signed forms for the signed types) and `cast`. The values are the edges (0, 1,
  the powers of two around 8, 32 and 64 bits, the least and greatest signed values) and a fixed
  pseudo-random set. `--full` on `prepare.mjs` takes every pair of edge values (90,240 records).

- `float.sh`: 260,000 records, one of 21 `f64` operations each: every pair of 74 edge values
  (signed zeros, subnormals, infinities, quiet and signalling NaNs, the limits of `ftoi` and of
  the sine), then a fixed pseudo-random set with near-cancellations for `ffma`.
- `system.sh`: 32 runs of six system programs on both targets: arguments that are empty, missing
  or too long, files that are absent, closed, short or long, a directory as a file; the output, the
  exit code and the files written must be equal. The clock is checked against the host's.
- `hostcall.mjs`: where the arguments of a host call are, its results, and FPSCR.

These run under an emulator. Floating-point and system programs have not run on an ARM machine yet.

## Not in this target

Windows, executing x64 code, a C host loader, Thumb-2, the source map and inspector for this
target, and the compiler running on ARM itself.
