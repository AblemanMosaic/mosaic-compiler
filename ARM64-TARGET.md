# The ARM64 targets (`arm64-linux`, `arm64-android`, `arm64-macos`, `arm64-windows`)

The Mosaic Compiler writes ARM64 (AArch64) machine code for the whole of Tessera, with no assembler,
linker or C library: static programs for Linux (64-bit Raspberry Pi systems, servers), signed
programs for macOS on Apple silicon, programs for Windows on ARM, and shared libraries for Android. Object
files for C programs and kernels have [a page of their own](ARM64-OBJECT-TARGET.md). The
compiler itself is such a program, so it also runs on ARM64.

```
node tools/mosaic.mjs build examples/12_f64.hlir   --target arm64-linux -o float64
node tools/mosaic.mjs run   examples/02_bytes.hlir --target arm64-linux --input FILE     (Linux, needs qemu-aarch64 on x64)
node tools/mosaic.mjs build examples/02_bytes.hlir --target arm64-android -o libbytes.so
node tools/mosaic.mjs build examples/12_f64.hlir   --target arm64-macos -o float64
node tools/mosaic.mjs build examples/12_f64.hlir   --target arm64-windows -o float64.exe
```

The targets build on Windows and Linux, x64 and ARM64, and on a Mac, with the native compiler
(`--engine native`) or the hosted one (the default), and give the same bytes. `--refusal-exit N`
works for `arm64-linux` as for `armv7-linux` ([ARMV7-TARGET.md](ARMV7-TARGET.md)).

**What has been tested:** everything below, under `qemu-aarch64`; and in CI on real computers of three kinds.
On ARM64 Linux (`tests/arm64/examples.mjs`) the compiler rebuilds itself, and the examples and the
floating-point records give the recorded results. On a Mac with Apple silicon and on Windows on ARM
(`tests/arm64/replay.mjs`) the compiler rebuilds itself and the runs of x86-64 are repeated, with the
system's own loader and libraries; the first such run was that of r041. No Android system has loaded a library.

## What is compiled

| | `arm64-linux`, `arm64-macos`, `arm64-windows` | `arm64-android` |
|---|---|---|
| Accepted | every type and form of the language, `f64` included; `(effects bounded_stream)`; `(effects platform)` | the same |
| `(effects system)` | `console_read`, `console_write`, `clock_ms`, `file_read`, `arg_read`, `file_write` | refused |
| Refused, category 22 | `window_io`, `native_exec` | every system binding |
| The same as the other targets | every other refusal, with the same category; the halts and their codes; fuel and loop limits | the same |

## The compiler on ARM64 Linux, on a Mac and on Windows on ARM

```
node tools/mosaic.mjs build source/arm64-linux-growable-compiler-v1.hlir --target arm64-linux -o build/mosaic-compiler-linux
./mosaic-compiler-linux < program.hlir > program
```

The program is the whole compiler: source on standard input, an ARM64 program on standard output, and
refusals as the x64 Linux compiler gives them. It compiles its own source to the same bytes. On an
ARM64 computer the command line uses it as the native compiler in `build/`. On a Mac it is the same with
`arm64-macos` in both places and the name `build/mosaic-compiler-macos`; on Windows on ARM, with
`arm64-windows` and `build/mosaic-compiler.exe`. There the exit code of a refusal is the category and 256
times the source offset, as with the x64 Windows compiler.

## The Linux program

| Item | Value |
|---|---|
| Instruction set | ARMv8.0-A, A64, little-endian, with the scalar floating-point unit |
| File | ELF64, `EM_AARCH64`; one `PT_LOAD` (read, execute) that holds the whole file at `0x400000`, aligned to 64 KiB, and `PT_GNU_STACK` (read, write) |
| Entry | `0x401000` (file offset 4096) |
| System calls | `mmap` (222) once, `read` (63), `write` (64), `exit_group` (94); the system bindings also `openat`, `close` and `clock_gettime` |
| Exit status | 0 with the output written; a halt code (4 to 32) with nothing written; 2 for more than `(input N)` bytes; 3 when a system call fails |

## The macOS program

| Item | Value |
|---|---|
| File | Mach-O, `arm64`, position-independent; `__TEXT` with the head, the code (from file offset 4096) and the constant bytes, `__DATA` with eight addresses, `__LINKEDIT`; pages of 16 KiB |
| macOS | 11.0 or later, on Apple silicon |
| System library | `/usr/lib/libSystem.B.dylib`, eight functions: `read`, `write`, `open`, `close`, `clock_gettime`, `_exit`, `mmap`, `munmap` |
| Signature | ad hoc, in the file: a SHA-256 for every 4096 bytes. Apple silicon runs no program without one |
| Exit status | as for Linux |

macOS keeps its system-call numbers to itself, so the program calls the system library, whose addresses
`dyld` writes into `__DATA` at the start. The compiler writes the signature too, so neither Xcode nor
`codesign` is needed, and the same source gives the same file on every host. An ad-hoc signature names no
one: a program that arrives through a browser is still quarantined by macOS. Changing a byte of the file
makes the signature wrong; sign it again with `codesign -f -s - FILE`.

## The Windows program

| Item | Value |
|---|---|
| File | PE32+, `ARM64`, console; `.text` from file offset 4096, at the same place in memory (the code and the constant bytes), `.rdata` with the imports, `.reloc` with one empty block; no C runtime |
| Windows | 10 or later on ARM64; the image has no fixed address |
| `KERNEL32.dll` | `ReadFile`, `WriteFile`, `CreateFileA`, `CloseHandle`, `GetTickCount64`, `ExitProcess`, `VirtualAlloc`, `VirtualFree`, `GetStdHandle`, `GetLastError`, `GetCommandLineW`, `WideCharToMultiByte` |
| `SHELL32.dll` | `CommandLineToArgvW`, only in a program that reads its arguments |
| Stack | 8 MiB, reserved and committed, so that no function has to probe it |
| Exit status | as for Linux; a refusal of the compiler also carries its source offset |

The code is that of the Linux target. In place of each system call there is a small function that puts the
arguments where Windows wants them, in `x0` to `x7`, and calls the system's library. `x18`, which belongs to
Windows, is never used. Arguments reach the program as UTF-8. Paths go to `CreateFileA` as their bytes, as
on x64. The file carries no signature, so a program that arrives through a browser meets SmartScreen's
question.

## The Android library

| Item | Value |
|---|---|
| File | ELF64, `ET_DYN`, soname `libmosaiccompiler.so`; no imports, relocations or constructors |
| Android | arm64-v8a, API 29 or later; segments aligned to 16 KiB |
| C entry | `int64_t mosaic_compile(const uint8_t *source, uint64_t size, uint8_t *result, uint64_t capacity)` |
| C entry with a host table | `int64_t mosaic_run(source, size, result, capacity, void *const *table)`, for `(effects platform)` modules |
| JNI entry | `Java_com_mosaic_genesis_CompilerBridge_compile`: `static native long compile(ByteBuffer source, long size, ByteBuffer result)` of class `com.mosaic.genesis.CompilerBridge` |
| Process entry | standard input to standard output with the exit codes above, for Linux and `qemu-aarch64` |

Every library has the same soname and entry names, whatever program it holds: `source` is the
program's input and `result` its output. A result of 0 or more is the number of output bytes. A
negative one is a halt code: -2 for a missing buffer or an input above `(input N)`, -3 when the output
is larger than `capacity` or there is no memory, otherwise the codes of the language (-4 an index, -5 a
value that does not fit, -8 fuel, -11 an output above `(output N)`, -12 to -31 a `require`, -32 a call
too deep). Both JNI buffers must be direct; position and limit are ignored.

Memory comes from `mmap` in each call and is returned after it, also after a halt, so calls do not
share state. Code and tables are addressed relative to the code. The registers a caller keeps, `d8` to
`d15` and FPCR included, are restored. Call from a thread with at least 2 MiB of stack.

The compiler for Android is such a library:

```
node tools/mosaic.mjs build source/arm64-android-growable-compiler-v1.hlir --target arm64-android -o libmosaiccompiler.so
```

`mosaic_compile` then takes a Tessera source and gives an Android library, and WebAssembly after
`(target wasm)`. The source has no fixed limit; 1,572,864 bytes hold the result for the compiler's own.
(In r030 this library covered a part of the language, had limits of its own, and compiled for ARM64 only
after a first line `;arm64`. That line is now a comment like any other.)

## How values are held

A value is one 64-bit register: `u8`, `u32` and `bool` zero-extended, `i32` sign-extended, as the x86-64
compiler keeps them.

| Registers | Use |
|---|---|
| `x0`, `x1`, `x2` | the value of an expression, the second operand, a third value |
| `x3` to `x11`, `x16`, `x17` | scratch inside one operation |
| `x19` to `x21` | the stack pointer, the function and FPCR during a host call |
| `x26`, `x27`, `x28` | fuel; bytes of input; the first cell of the arenas |
| `x29` | the frame |

Locals are 8 bytes each below `x29`. Arguments are pushed by the caller, 16 bytes each, because the
processor wants a stack pointer that is a multiple of 16. A conditional jump over 1 MiB or more goes by
way of an unconditional one (128 MiB).

An `f64` rests in a general register as its bits; `d0` to `d14` are used inside one operation. Every
operation is the processor's own, except `fsin` and `fcos`, which are the operations of the other
targets in the same order. A NaN result is replaced by the one the other targets give: the first NaN
operand, made quiet, or `0xFFF8000000000000`.

A host call follows AAPCS64: integers, pointers and lengths in `x0` to `x7`, `f64` in `d0` to `d7`, the
others on the stack in order, 8 bytes each; the result in `x0` or `d0`. The host table holds one 8-byte
address for each `bind`; without a table, or with 0 in it, a host call halts with 11.

## How the compilers are made

`node tools/make-arm64.mjs` (`--check` compares) joins `source/growable-compiler-v1.hlir`, the x86-64
compiler, with `source/arm64-linux-backend.hlir` into `source/arm64-linux-growable-compiler-v1.hlir`, and
with a layer on top, `source/arm64-android-backend.hlir`, `source/arm64-macos-backend.hlir`,
`source/arm64-windows-backend.hlir` or `source/arm64-object-backend.hlir`, into the other four. The backends are Tessera, the SHA-256 of the signature included; the reader, the type rules and the refusals are the x86-64 compiler's.

## Tests

```
node tests/armv7/prepare.mjs OUT                      any host with Node
bash tests/arm64/run.sh X86_64_COMPILER OUT           Linux x86-64 with qemu-aarch64 and Node
```

For each target, compared with x86-64 on the same inputs:

- the compiler, run on ARM64, compiles its own source to the same bytes;
- the example programs, the cases of the other targets and `tests/arm64/make-cases.mjs`: output and exit
  code;
- the 32,440 arithmetic records and the 260,000 floating-point records, bit for bit;
- Linux, macOS and Windows: the system programs with their files and exit codes; Linux: where the
  arguments of host calls are;
- macOS: a check of the file (`tests/arm64/macho.mjs`: load commands, symbols, the hash of every page), and
  the same runs as a Linux program with a stand-in for the system library;
- Windows: a check of the file (`tests/arm64/winpe.mjs`: head, sections, imports, relocations), and the same
  runs with a stand-in for `KERNEL32` and `SHELL32`, which stops the program on a wrong argument;
- `tests/arm64/replay.mjs` repeats the macOS and the Windows runs on a computer of that system;
- Android: the JNI entry with two simulated direct buffers, buffers it must refuse, the registers a
  caller keeps, and a host table.
