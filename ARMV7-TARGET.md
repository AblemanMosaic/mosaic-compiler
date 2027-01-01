# The ARMv7 Linux target (`armv7-linux`), Stage A

The Mosaic Compiler writes static ARMv7-A Linux programs from Tessera, with no assembler,
linker or C library. Stage A covers integer programs that read standard input and write
standard output. It was written for a router (Cortex-A15 class, OpenWrt) and is tested under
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
| Accepted | every module with `(effects bounded_stream)` that uses the integer types (`u8 u32 u64 i32 i64 bool`): all arithmetic, checked arithmetic, shifts, comparisons, arenas, byte arenas, data, array fields, `copy`, region parameters, `for`, `(depth N)` |
| Refused, category 22 | the type `f64` and its operations; `(effects platform)` and `(effects system)`, and with them `bind` and `host` |
| The same as the other targets | the front end: every other refusal, with the same category; the halts and their codes; fuel and loop limits |

A program gives the same output bytes and the same exit code as the x86-64 Linux program built
from the same source. `tests/armv7/` holds the target to that (see Tests).

## The program

| Item | Value |
|---|---|
| Instruction set | ARMv7-A, A32 (no Thumb), little-endian; `movw`/`movt`, `umull`, `mla`. No divide instruction and no VFP or NEON is used |
| File | ELF32, `EM_ARM`, `e_flags` `0x05000400`; two program headers: one `PT_LOAD` (read, execute) that holds the whole file at `0x10000`, and `PT_GNU_STACK` (read, write). No section headers, no interpreter, no dynamic section |
| Entry | `0x11000` (file offset 4096) |
| System calls | `mmap2` (192) once, for the arenas; `read` (3) on descriptor 0; `write` (4) on descriptor 1; `exit_group` (248). Nothing else |
| Memory | the stack, and one anonymous private mapping: 8 bytes for each cell of the input, the output and the arenas, and the raw input and output bytes |
| Exit status | 0 with the output written; a halt code (4..11, 32, or a `require` code 12..31) with nothing written; 2 when standard input holds more than `(input N)` bytes; 3 when a system call fails |

`--refusal-exit N` (build and run): the halts of the program's own `require` codes (12..31)
exit with status N instead. Stage A programs refuse malformed input with exit status 2, and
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

## How the compiler is made

`source/armv7-growable-compiler-v1.hlir` is the ARMv7 compiler: a Tessera program like the other
two compiler sources. It is generated:

```
node tools/make-armv7.mjs            writes it
node tools/make-armv7.mjs --check    compares the file with what the sources give
```

from `source/growable-compiler-v1.hlir` (the x86-64 Linux compiler) and
`source/armv7-backend.hlir`. The reader, the type rules and the refusals are the x86-64
compiler's functions unchanged. The backend file replaces the 41 functions that write machine
code, patches 11 places inside 6 others and adds 24 of its own; its header describes the format. The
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

## Not in Stage A

f64 (VFP), the platform and system effects, a host, Thumb-2, the source map and inspector for
this target, and the compiler running on ARM itself.
