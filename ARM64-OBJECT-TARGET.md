# The ARM64 object target (`arm64-object`)

An ELF64 relocatable object (`.o`) with one routine, for a program in C or assembly that may have no
operating system under it: a kernel or firmware on a 64-bit Raspberry Pi, or a part of a larger program.
The routine makes no system call, needs no library and no relocation, and uses the memory the caller gives it.

```
node tools/mosaic.mjs build examples/pi/pi_display.hlir --target arm64-object -o display.o --header display.h
```

The compiler writes the object itself, without an assembler. Your own linker puts it into your program.

**What has been tested:** the programs, arithmetic records and floating-point records of the other targets,
under `qemu-aarch64`, against x86-64; and a small C kernel without an operating system, linked by an ordinary
linker, on an emulated Cortex-A72, the processor of the Raspberry Pi 4. No board has run an object.

## Calling it

The module `pi_display` gives the function `mosaic_pi_display`. The header declares it, with its sizes:

```c
#include "display.h"

static uint8_t workspace[MOSAIC_PI_DISPLAY_WORKSPACE] __attribute__((aligned(16)));

int64_t n = mosaic_pi_display(pixels, 5120, line, 640, workspace, sizeof workspace);
if (n < 0) { /* nothing was written to line */ }
```

| Argument | Meaning |
|---|---|
| `input`, `size` | the program's input, at most `(input N)` bytes |
| `output`, `capacity` | where the output goes, and how many bytes may be written there |
| `workspace`, `workspace_size` | the program's cells, 8 bytes each: `MOSAIC_NAME_WORKSPACE` bytes at a multiple of 16. The routine clears them in each call, so nothing is left from an earlier one |
| `host` | only for `(effects platform)`: one function for each `bind`, in order |

The result is the number of output bytes. A negative result is a code, and then the output is as it was:

| Result | Reason |
|---|---|
| -2 | an address of 0; more than `(input N)` bytes; a workspace that is not at a multiple of 16; a span that goes past the end of the addresses; or two of the three spans overlap |
| -3 | the workspace is smaller than `MOSAIC_NAME_WORKSPACE` (found before the program runs), or the output is longer than `capacity` |
| -4 to -32 | the halt code of the program, as on the other targets ([LANGUAGE.md](LANGUAGE.md)) |

The three spans are checked at their full stated sizes, before any of them is written. An empty input still
needs an address that is not 0.

## What the caller must provide

- **Stack.** `MOSAIC_NAME_STACK` bytes of the caller's stack, which the compiler works out from the calls of
  the program. With `(depth N)` it counts N calls of the largest function. Host functions need their own on top.
- **Real memory.** Addresses must be mapped, ordinary memory that nothing else changes during the call. The
  routine cannot find out whether they are. Do not pass device registers.
- **One call at a time for each workspace.** Calls with different workspaces may run at the same time.
- **Time.** A call may take as long as `(fuel N)` allows. Interrupts may come in during a call, on the
  same stack or another.

## What the routine does to the processor

- It follows AAPCS64: `x19` to `x29`, the stack pointer and, where they are used, `d8` to `d15` and FPCR are
  as before. `x18` is never used.
- A program without `f64` has no floating-point instruction and does not touch FPCR, so it runs where the
  floating-point unit is switched off. A program with `f64` needs it switched on.
- Every load and store is aligned to its size, so the MMU may be off.
- The code may be placed at any multiple of 16. It is not written to.

## What is compiled

Every type and form of the language, `f64` included, with `(effects bounded_stream)` or `(effects platform)`.
Refused with category 22: `(effects system)`, `window_io` and `native_exec`, which need an operating system, and
the compiler itself. `mosaic run` does not take this target.

## The file

| Section | Contents |
|---|---|
| `.text` | the halts, the routine, the program's functions, its constant bytes; aligned to 16 |
| `.rodata` | `mosaic_NAME_info`, five `uint64_t`: the bytes of workspace, the bytes of stack, `(input N)`, `(output N)`, the number of host functions |
| `.symtab` | the two names, and the marks `$x` and `$d` for disassemblers |

Objects of several modules can be linked together when the modules have different names. `--header` reads the
same numbers from the object.

The compiler for this target is `source/arm64-object-backend.hlir`, in Tessera, on top of
`source/arm64-linux-backend.hlir` ([how the compilers are made](ARM64-TARGET.md#how-the-compilers-are-made)).

## Tests

```
node tests/armv7/prepare.mjs OUT
bash tests/arm64/run.sh X86_64_COMPILER OUT object    Linux x86-64 with qemu-aarch64 and Node
bash tests/arm64/kernel.sh OUT                        a C compiler and linker for ARM64, qemu-system-aarch64
```

The first two link every object with a caller that fills the workspace and the stack with a pattern and marks
the registers (`tests/arm64/objlink.mjs`). After each call it checks the registers, the bytes around the
output and the workspace, the depth of the stack against the stated number, and the output after a halt.
`tests/arm64/object/arguments.txt` lists arguments to accept and refuse. The third one is the kernel: the MMU and
the floating-point unit are off, and an access that is not aligned is an exception.
