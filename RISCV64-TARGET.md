# The 64-bit RISC-V Linux target (`riscv64-linux`)

The Mosaic Compiler writes static 64-bit RISC-V Linux programs from the whole of Tessera, with no
assembler, linker or C library: for single-board computers and servers whose processor has the
instruction sets that every RISC-V Linux distribution asks for (RV64GC), or less. The compiler itself
is such a program, so it also runs on RISC-V.

```
node tools/mosaic.mjs build examples/12_f64.hlir   --target riscv64-linux -o float64
node tools/mosaic.mjs run   examples/02_bytes.hlir --target riscv64-linux --input FILE     (Linux, needs qemu-riscv64 on x64)
```

The target builds on every host, with the native compiler (`--engine native`) or the hosted one (the
default), and both give the same bytes. `--refusal-exit N` works as for `armv7-linux`
([ARMV7-TARGET.md](ARMV7-TARGET.md)).

**What has been tested:** everything below, under `qemu-riscv64`. No program of this target has run on a
RISC-V processor yet.

## What is compiled

| | |
|---|---|
| Accepted | every type and form of the language, `f64` included; `(effects bounded_stream)`; `(effects platform)`; `(effects system)` with `console_read`, `console_write`, `clock_ms`, `file_read`, `arg_read`, `file_write` |
| Refused, category 22 | `window_io`, `native_exec` |
| The same as the other targets | every other refusal, with the same category; the halts and their codes; fuel and loop limits |

## The compiler on RISC-V Linux

```
node tools/mosaic.mjs build source/riscv64-growable-compiler-v1.hlir --target riscv64-linux -o build/mosaic-compiler-linux
./mosaic-compiler-linux < program.hlir > program
```

The program is the whole compiler: source on standard input, a RISC-V program on standard output, and
refusals as the x64 Linux compiler gives them. It compiles its own source to the same bytes. On such a
computer the command line uses it as the native compiler in `build/`.

## The program

| Item | Value |
|---|---|
| Instruction set | RV64IMFD, little-endian: the base, multiply and floating-point instructions; no compressed or atomic ones |
| File | ELF64, `EM_RISCV`, `e_flags` 4 (the LP64D ABI); one `PT_LOAD` (read, execute) that holds the whole file at `0x400000`, and `PT_GNU_STACK` (read, write) |
| Entry | `0x401000` (file offset 4096) |
| System calls | `mmap` (222) once, `read` (63), `write` (64), `exit_group` (94); the system bindings also `openat`, `close` and `clock_gettime` |
| Exit status | 0 with the output written; a halt code (4 to 32) with nothing written; 2 for more than `(input N)` bytes; 3 when a system call fails |

## How values are held

A value is one 64-bit register: `u8`, `u32` and `bool` zero-extended, `i32` sign-extended, as the x86-64
compiler keeps them.

| Registers | Use |
|---|---|
| `a0`, `a1`, `a2` | the value of an expression, the second operand, a third value |
| `t0`, `t1`, `t2`, `a3`, `a4`, `t3` to `t6` | scratch inside one operation |
| `s0`, `s2`, `s3`, `s4` | the frame, the bytes of input read, the fuel, the first cell of the arenas |
| `s5`, `s6` | the stack pointer and the function during a host call |

Locals are 8 bytes each below `s0`. Arguments are pushed by the caller, 16 bytes each, because the
calling convention wants a stack pointer that is a multiple of 16.

RISC-V has no condition flags: a comparison is part of the branch that uses it. A conditional branch
reaches 4 KiB, so one that leaves a short operation is the opposite branch over a jump. A jump or a call
is one `jal` up to about 1 MB and two instructions beyond that, so the size of the code is not limited by them.

An `f64` rests in a general register as its bits; `f0` to `f14` are used inside one operation. Every
operation is the processor's own and names its rounding, to nearest, so a rounding mode that a host
function leaves set changes nothing. The rounding functions go through an integer below 2^52, and `fsin`
and `fcos` are the operations of the other targets in the same order. A NaN result is replaced by the one
the other targets give: the first NaN operand, made quiet, or `0xFFF8000000000000`.

A host call follows the LP64D calling convention: integers, pointers and lengths in `a0` to `a7`, `f64` in
`fa0` to `fa7` and then in what is left of `a0` to `a7`, the others on the stack in order, 8 bytes each;
the result in `a0` or `fa0`. The host table holds one 8-byte address for each `bind`; without a table, or
with 0 in it, a host call halts with 11.

## How the compiler is made

`node tools/make-riscv64.mjs` (`--check` compares) joins `source/growable-compiler-v1.hlir`, the x86-64
compiler, with `source/riscv64-backend.hlir` into `source/riscv64-growable-compiler-v1.hlir`. The backend
is Tessera; the reader, the type rules and the refusals are the x86-64 compiler's.

## Tests

```
node tests/armv7/prepare.mjs OUT                      any host with Node
bash tests/riscv64/run.sh X86_64_COMPILER OUT         Linux x86-64 with qemu-riscv64 and Node
```

Compared with x86-64 on the same inputs, on an emulated processor without the compressed, atomic and
later instructions:

- the compiler, run on RISC-V, compiles its own source to the same bytes;
- the example programs, the cases of the other targets and a jump over more than 1 MiB: output and exit
  code;
- the 32,440 arithmetic records and the 260,000 floating-point records, bit for bit;
- the system programs with their files and exit codes;
- host calls (`tests/riscv64/hostcall.mjs`): where the arguments are, and a host that changes every
  register it may and the rounding mode.

## Not in this target

Firmware for 64-bit microcontrollers, windows and the execution of x86-64 code.
