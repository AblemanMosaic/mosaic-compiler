# Mosaic Compiler

**r041** reads the number of a window message in x64 Windows programs as the 32 bits it is. r040 also writes small native modules for a runtime on the ESP32 ([MXW2](ESP32-MXW2.md)): byte pipelines only, an experiment. r039 makes x64 Windows programs check what Windows returns correctly: only the 32 bits that Windows defines, and no standard handle of -1. Compile programs again to get this. r038 writes programs for [64-bit RISC-V Linux](RISCV64-TARGET.md), and the compiler itself runs there, tested under an emulator. r037 writes programs for [Windows on ARM](ARM64-TARGET.md); like the macOS ones, they are tested with a stand-in for the system's libraries, not yet on such a computer. r036 writes firmware for the [Raspberry Pi Pico 2](PICO2-TARGET.md), loaded into RAM without changing the flash. r035 writes signed programs for [macOS on Apple silicon](ARM64-TARGET.md), with no Xcode; they are tested with a stand-in for the system library, not yet on a Mac. r034 writes `f64` programs for processors without a floating-point unit: 32-bit RISC-V, Xtensa and ESP32 firmware, with the same bits as on x64. r033 writes the whole language for [ARM64](ARM64-TARGET.md): static Linux programs and Android libraries, and the compiler itself runs on ARM64 Linux, tested on an ARM64 computer. r032 writes [ESP32 firmware](ESP32-TARGET.md): complete images with no SDK that can be loaded into RAM without changing the flash. The RISC-V, Xtensa, ESP32, Pico 2 and Android targets are tested under emulation, not yet on a board or phone. [CHANGELOG.md](CHANGELOG.md) has the earlier releases, and [production/README.md](production/README.md) the optional native recovery with Mosaic Meta Compiler (MoMeCom).

![CI](https://github.com/AblemanMosaic/mosaic-compiler/actions/workflows/ci.yml/badge.svg)

A small self-hosted compiler and a language-independent back end. Its input is **Tessera**, the
typed, bounded core language of the Mosaic HLIR family (HLIR: Human-Legible / High-Level
Intermediate Representation). Tessera is meant to be written by front ends as much as by people:
any language that a front end lowers to Tessera gets the same native and WebAssembly outputs,
the same bounds and the same halts. **Calima**, the family's readable surface language, is a
front end included here: integer and `f64` functions, programs that read input bytes and write
output bytes under bounds stated in the source, fixed-size arrays and counted loops, each
lowering directly to Tessera. Bounded C, checked-integer Go/Python/Rust, restricted Haskell and
modular-u64 Scheme, BASIC, Forth and COBOL subsets are included too. See [Other languages](#other-languages)
for limits.

Every Tessera program is a bounded computation: bytes in, bytes out, a fuel limit, loops with
stated limits, tables of declared size, and no other effect unless the module declares it. One
source compiles to a Windows x64 program, a Linux x64 program, an [ARM64 Linux, macOS or Windows](ARM64-TARGET.md) or ARMv7 Linux program,
a [64-bit](RISCV64-TARGET.md) or [32-bit RISC-V](RISCV32-TARGET.md) or [Xtensa](XTENSA-TARGET.md) Linux program,
[ESP32](ESP32-TARGET.md) or [Pico 2](PICO2-TARGET.md) firmware, an
[ARM64 Android library](ARM64-TARGET.md) or a WebAssembly module, and the
targets are held to the same observable behaviour: output, halt code, fuel used and every call
to the platform.

```
(module reverse (profile sh2) (entry main)
 (fuel 1000) (effects bounded_stream) (input 64) (output 64)
 (fn main (params) (locals (n u64) (i u64)) (returns u64)
  (block
   (assign n (len input))
   (while 64 (lt i n) (block
    (put output byte i (get input byte (sub (sub n i) (u64 1))))
    (assign i (add i (u64 1)))))
   (return n))))
```

The same family, in Calima:

```
function gcd(a: u64, b: u64) -> u64:
    require a + b > 0
    effects none
    var x: u64 = a
    var y: u64 = b
    var t: u64 = 0
    while y != 0 limit 200:
        t = remainder(x, y)
        x = y
        y = t
    return x
```

**Mosaic Compiler r025** adds a Native command line for Windows and Linux,
a larger [Native Calima subset](native/CALIMA-PILOT.md) and nine bounded
[language profiles](LANGUAGE-COVERAGE.md). You can build programs for all
three targets and trace compiled bytes to source expressions. If you
already have a Mosaic compiler, this workflow uses no Node, Python, GCC
or linker. Starting from the source archive alone requires Node.

Use [Native qualification](NATIVE-CLOSURE.md) to check what is covered.
Full Native Calima and diagnostic parity remain open. The compatibility
suite continues to check the output bytes of r005 programs.

A standalone program can use declared console, argument, clock and file
effects. The compiler also implements a [bounded window](WINDOW-ABI.md)
with Win32 or raw Linux X11. The same [counter](apps/window_counter.hlir)
handles input, drawing and close events in both environments and through
a WebAssembly import. The supported text and display options are limited.

The experimental [native execution binding](SECURITY.md#trusted-native-body-execution)
is for trusted qualification code. It can run projected machine code and
requires explicit permission in the CLI. Loader checks cannot establish
the safety of arbitrary machine code.

## Quick start

### Build a host compiler

Use Node 22 to bootstrap from source. The build needs no package install
or network access. It writes the compiler under `build/` and checks that
the compiler rebuilds itself byte for byte.

```sh
node tools/build-native.mjs
```

### Compile without Node

Run these commands from the repository root after the bootstrap. Both
examples check the same Calima program and build a WebAssembly module.
On Windows, use PowerShell.

```powershell
.\native\mosaic.ps1 check calima/examples/gcd.calima
.\native\mosaic.ps1 build calima/examples/gcd.calima -Target wasm -Output build/gcd.wasm
```

On Linux, use Bash.

```bash
bash native/mosaic.sh check calima/examples/gcd.calima
bash native/mosaic.sh build calima/examples/gcd.calima --target wasm -o build/gcd.wasm
```

The Native scripts also support `run` for the current host, `explain` for
source diagnostics and `inspect` for byte ranges. The compiler supports
`win64`, `linux` and `wasm` output from either host.

### Try the hosted tools

The Node tools can run Calima with decimal arguments, compare compiler
engines and inspect Polyglot projections.

```sh
node examples/run.mjs
node calima/calima.mjs run calima/examples/gcd.calima 1071 462
node tools/explain.mjs examples/broken/b1_reserved_name.hlir
node tools/sourcemap.mjs --target win64 examples/06_loops.hlir
node tools/sourcemap.mjs --fine examples/06_loops.hlir
node tools/source-locations.mjs Go polyglot/profiles/examples/scale.go
node tools/mosaic.mjs run polyglot/profiles/examples/scale.go --target wasm --arg 7
node polyglot/profiles/compile.mjs views Go polyglot/profiles/examples/scale.go
node tools/mosaic.mjs inspect polyglot/examples/csv_shape.c --fine --json
```

Open `playground/index.html` in a browser to edit, compile and run Tessera and Calima with no
installation; it works offline. Its Inspect view shows, for the WebAssembly module or the
Windows program, the bytes each function and statement compiled to.

For [Mosaic Compiler Explorer](explorer/README.md), run `node explorer/build.mjs`
and open `build/Mosaic-Compiler-Explorer.html`. Explore Polyglot projections,
step through the Windows writer, inspect three target products and rebuild
both compilers offline. The separate Native observation command works on
Windows and Linux.

The unified local command is `node tools/mosaic.mjs`. It provides `build`, `check`,
`run`, `explain`, `inspect` and `test`. For example,
`node tools/mosaic.mjs build examples/06_loops.hlir --target wasm -o build/loops.wasm`
builds WebAssembly, while `node tools/mosaic.mjs check examples/06_loops.hlir`
checks the source and prints a source-positioned explanation on refusal.
`run` reads input bytes from standard input or `--input FILE` and writes the
program's output bytes to standard output. `test` runs `qualify.py` on Windows
or the Linux kit and Node suites on Linux; `test --no-gcc` selects the GCC-free
route on either system.

On Windows the built compiler reads a source on standard input and writes the program on
standard output:

```
build\mosaic-compiler.exe < examples\02_bytes.hlir > reverse.exe
echo hello| .\reverse.exe
```

A source whose first line is `(target wasm)` gives a WebAssembly module instead. A source the
compiler refuses gives no output and an exit code of category + 256 x the byte offset of the
form at fault; `tools/explain.mjs` turns that into a line, a column and a sentence.

## Where to read

| File | What it is |
|---|---|
| `LANGUAGE.md` | the Tessera reference: every form, type rule, halt and limit, each checked by running it |
| `LANGUAGE.json` | the same facts for tools |
| `examples/` | twenty-four small programs, from the smallest to declared file input, with expected results |
| `calima/README.md` | Calima: grammar, typing, how each form lowers to Tessera |
| [Native qualification](NATIVE-CLOSURE.md) | how to reproduce the Native checks and interpret their limits |
| [Language coverage](LANGUAGE-COVERAGE.md) | which source subsets are admitted and how they are compared |
| `AGENTS.md` | for coding agents: commands, and the traps that stop a first program compiling |
| `DESIGN-NOTES.md` | the decisions behind platform bindings, constant bytes and the byte arena (r004 and r005) |
| `CHANGELOG.md`, `ROADMAP.md` | what is in the current snapshot; what is planned and what is deliberately left out |

## What the compiler writes, and what GCC is for

- **Natively** the compiler writes a complete program by itself: a Win64 PE32+ file importing
  `KERNEL32` (and `SHELL32` for process arguments or sparse system declarations), or (the Linux build) an ELF64
  file that uses system calls directly. No
  assembler or linker is involved.
- **With `(target wasm)`** it writes a WebAssembly module, byte for byte what the JavaScript
  target in `wasm/` writes.
- **With `(effects system)`** a whole console program calls Windows `KERNEL32` or Linux system
  calls from its own executable. It declares `console_read` and `console_write`; both return
  byte counts. It may add `clock_ms` for monotonic milliseconds and `file_read` for one bounded
  file read, `arg_read` for bounded process arguments and `file_write` for bounded saves.
  These later effects can be declared in any order and only when used.
  `tests/system_console.hlir`, `tests/system_clock.hlir`, `tests/system_file.hlir`,
  `tests/system_args.hlir` and `tests/system_save.hlir`
  run with no C host or linker, and
  their test scripts compare them with WebAssembly on both native systems.
- **A host can use a compiled body without a bridge assembler.** `native/mosaic-loader.c` loads
  the complete program, checks its body and writes the small system ABI bridge as bytes in its
  executable image on Windows or Linux. A host written in C still needs a C compiler to build
  that host. The older projected test carrier and typed demo now emit their bridges and carrier
  thunks as bytes too; their C programs still need GCC. The GCC-free qualification uses a Python
  carrier with the same projected images and callback record format.
  The compiler emits a complete program by itself for a module run by itself.

Programs that use `ffloor`, `fceil`, `ftrunc`, `fround`, `fsin` or `fcos` need SSE4.1 natively,
and `ffma` needs FMA3.

## How it is built: no binary seed

The compiler is written in Tessera (`source/`, about 5,400 lines). `wasm/sh2-wasm-f64-strict.js`
is a second implementation of the language in plain JavaScript, and the executable reference
for it. `tools/bootstrap.mjs` has the JavaScript target compile the compiler's source to a
WebAssembly module, and has that module compile the same source to the Windows compiler. The
result, run natively, compiles its own source to the same bytes. So the trust root is readable
source and Node, not an executable.

`tools/make-linux.mjs` builds the Linux compiler the same way, and `tools/linux-check.sh` checks
on Linux that it rebuilds itself and that it leads to the same Windows compiler.

### Compiler engines

With a local Mosaic binary, compile the checked-in Tessera sources directly.
For example, in Windows Command Prompt from the repository root, rebuild
Mosaic and use it to build the Calima frontend and the GCD example.

```bat
build\mosaic-compiler.exe < source\win64-growable-compiler-v1.hlir > build\rebuilt.exe
build\rebuilt.exe < native\calima_pilot.hlir > build\lower.exe
build\lower.exe < calima\examples\gcd.calima > build\gcd.hlir
build\rebuilt.exe < build\gcd.hlir > build\gcd.exe
```

On Linux, `bash native/check-fixedpoint.sh` checks the compiler against
its Tessera source. Use `bash native/build-calima.sh calima/examples/gcd.calima build/gcd`
to build the example with the native compiler. These paths require no Python
or Node. Maintaining the derived Windows source from the shared compiler
source currently uses `source/make_win64_compiler_source.py`.

`node tools/build-native.mjs` builds the current host's native compiler from the source-only
JavaScript/WebAssembly seed, runs that native compiler on its own source, and checks identical
bytes. It writes `build/mosaic-compiler.exe` on Windows or `build/mosaic-compiler-linux` on Linux,
plus a host-specific bootstrap record. `node tools/native-fixedpoint.mjs` verifies an existing
native compiler using its source and that executable alone; it does not run the JavaScript seed.

The unified CLI accepts `--engine hosted|native|compare`. Hosted is the explicit default and
preserves the source-only route. Native requires an existing compiler (`--compiler PATH` can
select one) and never falls back to Hosted. Compare runs both engines and fails on different
program bytes or refusal categories. For a target other than the host's native format, Native
first builds a temporary host executable from that target compiler's Tessera source, then uses
it as a cross-target writer. The Windows and Linux native compilers both emit WebAssembly.

```
node tools/build-native.mjs
node tools/mosaic.mjs build examples/06_loops.hlir --engine native
node tools/mosaic.mjs check examples/06_loops.hlir --target wasm --engine compare
node tools/mosaic.mjs inspect examples/06_loops.hlir --fine --engine native --json
node tools/mosaic.mjs build examples/06_loops.hlir --target win64 --pe-stack-mib 2
```

The unified CLI (`tools/mosaic.mjs`) and its bounded source adapters still run in Node, so that workflow remains
Hybrid even when its compiler engine is Native. Its WebAssembly Inspect route uses the JavaScript
target's source-map decoder and checks that its program bytes equal the native compiler's output.
The separate Node-free host scripts use the compiler's `(target mapw2)` route for
WebAssembly function, statement and expression ranges.
On Linux a process exit status carries the refusal category but not the source byte offset.
The current Linux compiler emits a 16-byte `MCDIAG01` frame with that offset on stderr for a refusal,
which Native and Compare mode check. Older Linux compilers without this channel report the
category alone.
`--pe-stack-mib N` on a Windows build or run selects an explicit PE stack reserve in MiB;
the option changes only that header field. The default compiler bytes retain their existing
reserve. The fixed stack probes pass with 2 MiB, which is evidence for those sources only.

## Qualification

```
python -B qualify.py --build      a few seconds: derived files and the bootstrap
python -B qualify.py              full Windows qualification using the C reference carrier
python -B qualify.py --no-gcc     full projected corpus, typed demo and standalone runs; no GCC calls
python -B qualify.py --ordinary   ordinary corpus only, using the existing Windows or Linux compiler
```

Both full modes need Windows on x64, Python 3.12 and Node 22. The retained C carrier
mode also needs GCC (MinGW-w64) and `objdump` on the `PATH`. Qualification writes only
to `build/` and `qualification/` in the full modes.

For the [ordinary module checks](SECURITY.md#ordinary-module-checks) on x64,
build the host compiler first with `node tools/build-native.mjs`. The
`--ordinary` mode uses a temporary executable directory and prints a summary
with the compiler hash. On Ubuntu use `python3 -B qualify.py --ordinary`.
Windows `--no-gcc` already includes this corpus.

For new bounded modules, `node tools/mosaic.mjs check FILE.hlir --profile core`
enforces the Core subset, an explicit `(depth N)` of 1..32 and a 512 KiB
call-frame policy estimate before compiling. The estimate excludes declared
storage and runtime overhead. The fixed probes in `SUPPORTED-HOSTS.md` pass
under a 2 MiB native stack budget on the measured Windows and Ubuntu hosts.
The `core-f64`, `platform` and `system` profiles admit the corresponding
extensions. The same `--profile` option applies to `build` and `run`; the
source header remains `(profile sh2)`. See `LANGUAGE.md` section 19.
`conformance/core-v1/` contains a versioned, self-contained Core case manifest,
sources and runner. Run `node conformance/core-v1/run.mjs NATIVE_COMPILER` on
either native system. `node tools/repro-check.mjs` rebuilds both compilers and
a Core WebAssembly fixture from two source paths and environment settings;
CI records the compact results. `SUPPORTED-HOSTS.md` states the measured host
matrix and its limits.
`tests/resource_envelope.mjs` checks the Core storage, local and stack limits,
raw `sh2` recursion refusals, and depth halt 32 on native and
WebAssembly in both CI jobs.
The compiler also checks every raw `sh2` module's call graph. A cycle requires
`(depth N)` and an estimated call stack above 512 KiB is refused (18). Accepted
modules keep their prior output bytes; see `LANGUAGE.md` section 12.1.
The trusted `native_exec` binding is outside the conformance profiles. The
unified CLI requires `--trusted-native-exec` when a raw `sh2` source declares
it; this is an explicit opt-in, not a sandbox. See `SECURITY.md`.

For a small reproducible performance and source-capacity baseline, run
`node tools/bench.mjs --iterations 5 --native-compiler build/mosaic-compiler.exe`
on Windows, or pass the Linux compiler path on Linux. It prints one JSON object
with fixed fixture and output hashes, a 17-to-257-function capacity sweep, and
observed timings. Timings depend on the machine; the hashes check that the
benchmarked compilation has the same result.
CI records one compact benchmark JSON artifact on each native platform; its
timings are observations, while fixture byte hashes are checked invariants.

`node tools/differential.mjs --cases 100 --seed 20261226` generates bounded
integer programs and compares native results with both WebAssembly paths. Its
seed makes a failing case repeatable. A disagreement is reduced by removing
statements and zeroing input bytes while the same difference remains, then
written under ignored `build/`. CI runs seeded cases on Windows and Linux.

The GCC-free route writes `qualification/results-no-gcc.json`. It runs the same 5,453 projected
native programs and typed demo through the Tessera validator and projector, then uses Python
as an independent reference for ABI calls and host callbacks. The standalone
Tessera sequence runner also executes every accepted carrier job and the full
typed demo. WebAssembly supplies callback tapes and final arena digests;
on Windows, Python also independently checks the typed frame results and arenas.
It also compares 256 standalone Windows programs over 512 runs. Its
byte decoder needs no `objdump` or GCC. The C carrier and the GCC-built C examples remain
separate references.

`native/body_validator.hlir` is a compiler-built Tessera checker for compiler-built ELF and PE
files of up to 1.5 MiB. It reads the native envelope, binding list and x64 body; it also accepts an
extracted-body envelope for comparison. Its accept/refuse decisions and refusal classes match
the Python loader for the Linux kit's 50 unchanged and 345 altered bodies when run as a Windows
program, Linux program or reusable WebAssembly instance. It also checks 31 Windows PE bodies,
including large-arena, long-binding, many-data and long-code variants, and an HLT mutation of each.
Accepted raw programs return a checked 120-byte
run descriptor with the text base, body and entry offsets, cell count, fuel and input/output
extents; refusals return two bytes. CI runs the Tessera checker in the GCC-free jobs.

`native/body_projector.hlir` consumes an accepted descriptor and its unchanged raw file,
then writes the callable image through the entry sequence. Its output matches the Python
ELF projector for all 50 unchanged Linux kit programs and the retained C loader for 31
Windows PE programs, byte for byte, on native and WebAssembly targets. The Linux GCC-free host
path and Windows GCC-free qualification use these Tessera image bytes for execution in Python.
Executable mapping, calls and callbacks remain in Python.

### Qualification results

The release checks use two Windows compiler builds and an Ubuntu build
under WSL. These are independent source copies on one physical machine.
Each suite counts its own assertions. Several suites exercise the same
program, so their counts should be read separately.

| Check | Coverage |
|---|---|
| Native fixed points | Windows x64, 577,024 bytes. Linux x64, 429,494 bytes. Both hosts produce the same Windows executable. |
| Release suite lists | 62 Windows suites and 72 Ubuntu suites. See [Native qualification](NATIVE-CLOSURE.md) for commands. |
| Native Calima | Single and multi-function lowering, exact outputs, refusal locations, stream effects, caller metadata and source spans. See [the admitted forms](native/CALIMA-PILOT.md). |
| Checked-integer profiles | 24,958 admission checks, including 2,189 generated views of 500 programs. C uses plain Calima. Go, Rust, Python and restricted Haskell share the step-checked mode. |
| Source boundaries | 359 profile cases on each host and WebAssembly, plus 9,421 WebAssembly prefixes. Tests cover the first excess operand, truncated input and literal negation before sign folding. |
| Independent references | GCC, Go, CPython, Rust, GHC and Guile for the stated subsets, plus separate evaluator checks for numbered BASIC, Forth and COBOL. See the [comparison matrix](LANGUAGE-COVERAGE.md). |
| Portable windows | The [window contract](WINDOW-ABI.md#portable-window-qualification) checks drawing, input, close and failures on isolated native displays and with WebAssembly replay. |
| Ordinary runtime | The [runtime checks](SECURITY.md#ordinary-module-checks) cover arena bounds, declared effects, refusal cases and the separation of trusted execution. |
| Native and WebAssembly admission | [Three expected differences](ROADMAP.md#known-differences-to-close) cover two legacy inputs and one reserved name. |
| Core v1 fixed cases on Windows and Linux (`conformance/core-v1/run.mjs`) | 7 sources and 4 native/WebAssembly runs per system |
| Fixed stack-budget probes on Windows and Linux (`tests/stack_budget.mjs`) | 3 sources halt 32 per system with a 2 MiB native stack budget |
| Varied-environment rebuild (`tools/repro-check.mjs`) | 2 source paths and environment sets per system; Windows, Linux and Core WebAssembly hashes equal |
| r005's programs: the same bytes, or the same refusal (`tests/r005_compat.mjs`) | 210 checks, 0 differ |
| `(target wasm)` against the JavaScript target: fixtures, modules, edge programs, random programs, mutants, host-call programs | 7,626 sources: 3,310 the same bytes, 4,182 refused by both, 134 accepted only by the plain JavaScript target (30 listed cases and 104 mutants; the strict target refuses them as the compiler does) |
| Native runs against WebAssembly runs: every host call, output, halt, fuel left and arena | 5,453 programs, 14,942 runs, 146,374 host calls |
| GCC-free Tessera carrier replay of every accepted native job, including final arena hashes | 5,453 jobs, 14,942 frames, 146,374 calls, 14,603 arena digests |
| Linux kit | 118 cases, including 39 exact compiled outputs and 79 pinned refusals. The GCC host runs six platform programs over 33 runs. The loader accepts 50 original bodies and refuses all 345 changed bodies. |

For the detailed per-suite counts run `node tools/ci.mjs suites windows`
or `node tools/ci.mjs suites linux` after building that host's compiler.
The [CI workflow](.github/workflows/ci.yml) lists the additional compiler,
reference and platform checks. See [tested hosts](SUPPORTED-HOSTS.md) for
stack limits and [known differences](ROADMAP.md#known-differences-to-close)
for the remaining target differences.

### Continuous integration

`.github/workflows/ci.yml` re-derives this evidence on GitHub's runners on every push and pull
request. On Windows (`windows-latest`, Python 3.12, Node 22, the runner's MinGW-w64 GCC) it runs
`python -B qualify.py --build` (the bootstrap with no binary and the rebuild to the same bytes),
records the native fixed point, then runs the full `python -B qualify.py` and the Windows suites.
On Linux (`ubuntu-latest`, Node 22, the runner's GCC) it
builds the Linux kit with `tools/make-linux.mjs`, records the native fixed point,
and runs `tools/linux-check.sh` natively (fixed point,
the way to the Windows compiler, the cases and the host path), bootstraps the Windows compiler with
Node, and runs the Linux suites. A last job requires that the Windows compiler built
on both systems has the same sha256. Each run's summary lists the RESULT lines and the compiler's
sha256 and joins the two native bootstrap records; the results are kept as artifacts
(`qualification-windows`, `qualification-linux`, `native-bootstrap-pair`).
Check the run for the exact revision before relying on a CI result.

Two more jobs run without invoking GCC: the Windows full qualification with `--no-gcc`, and the
Linux kit, ELF host path and loader checks with `MOSAIC_NO_GCC=1`. The Windows job removes GCC
from `PATH` for the qualification step and sets the projector's `objdump`
path to a missing tool. Separate callback tests use GNU Binutils to build
the reference shim. The Linux job puts a detectable `gcc`
command first on `PATH` and fails if anything calls it. The Windows result is kept as
`qualification-windows-no-gcc`. Both Linux jobs also run the standalone console, clock,
reaction timer and file tests. The GCC-free Linux job also checks a complete
compiler-owned X11 window application, drawing, input and Xauthority.

## Whole console programs

`tests/system_console.hlir` declares the two `system` bindings. The compiler writes a complete
executable; with input `J` it writes `Jello` and a line feed. `console_read` receives a packed
byte arena and `console_write` reads a packed byte arena or constant data. Each returns the
number of bytes transferred, so the program can check a short write. The native runtime
leaves standard input for the program to read during `main`; the WebAssembly embedder supplies
the same two imports. The exact contract is in [LANGUAGE.md](LANGUAGE.md#141-standalone-system-console-r011).
`tests/system_clock.hlir` adds the optional `clock_ms` binding. The Windows output imports
`GetTickCount64` only for this form; the Linux output uses `clock_gettime(CLOCK_MONOTONIC)`.
The two pre-existing console bindings and all older compiled program bytes stay unchanged.

`apps/reaction_timer.hlir` is a complete console application using all three bindings. Build it
with the native compiler, then run it and press Enter. It prints elapsed milliseconds. Its
Windows and Linux runs, plus a deterministic WebAssembly run, are checked by
`tests/r012_reaction_timer.mjs` without a C host or linker.

`tests/system_file.hlir` adds a declared `file_read` over a bounded path and output arena.
The complete program reads a tracked file and prints it. Windows and Linux runs, WebAssembly
bytes and calls, path termination and refusal checks are in `tests/r013_system_file.mjs`.

`tests/system_args.hlir` adds `arg_read`, reading a UTF-8 process argument into a bounded
byte arena. The Windows and Linux executables read their own process arguments; the
WebAssembly embedder supplies the same declared call. `tests/r014_system_args.mjs` checks
spaces, non-ASCII and empty arguments, missing indices and small buffers without GCC.

`tests/system_save.hlir` uses `arg_read`, `file_write`, `file_read` and `console_write`
to save and read back a file at the path supplied by the user. Both native executables
and the WebAssembly host run the same declared sequence in `tests/r015_system_save.mjs`.

The current Chads browser game is a complete JavaScript and WebAssembly application with no
C host in its browser runtime. For a local copy of that game's workspace,
`node tools/check_chads_web_modules.mjs WEB_GAME_ROOT build/mosaic-compiler.exe` checks every
source in `build/modules` against both the strict JavaScript target and the game's shipped
`site/modules` bytes. The current 24 modules matched byte for byte. The tool reads the game
workspace without changing it or copying its source into this repository. Its native Windows
desktop still has a separate C++ renderer and host.

`node tools/stage_chads_web_game.mjs WEB_GAME_ROOT build/chads-web-r015 build/mosaic-compiler.exe`
copies the browser site into an ignored local `build/` folder and writes all 24 modules there
from this compiler. It refuses an existing output folder and changes no game workspace files.
Serve the staged directory with a local HTTP server to run the game. The staged game reached
its title screen in a headless Edge run without GCC. This is the browser game path; the
native Windows desktop still uses its separate host.

For the locally available native title source, run
`node tests/chads_title_system.mjs TITLE_SOURCE build/mosaic-compiler.exe` (on Linux,
pass the Linux compiler). The adapter in `tools/make_chads_title_system.mjs` builds the
actual title logic as a standalone Tessera executable. It reads one 2,832-byte input
packet and writes fixed-size records for `label`, `fill`, `frame`, `setting` and `ask`,
followed by the 352-byte state packet. The local Windows and Linux runs matched the
original title WebAssembly module under a reference host for draw, Enter, click,
notice and all ten panel IDs (52 checks per native system). The adapter records
settings and requests; `ask` returns zero. This
is a headless title path: a native window, live input, rendering and the rest of the
game still need implementations. The game source and generated executable stay in
the ignored `build/` folder and are not added to this repository.

`node tests/chads_title_loop.mjs TITLE_SOURCE build/mosaic-compiler.exe` tests the
`--loop` mode. A single native Tessera process now owns title menu state and accepts
48-byte event packets (operation, key, character, pointer x and y, reserved). Three
sequences of 5, 5 and 7 events matched the original module's calls and final state
on Windows and Linux, with WebAssembly bytes and behavior checked too. The current
packet builder uses local defaults for settings, replay count and LAN information;
the window backend will supply physical events and draw these records.

## Platform modules

A module is sealed (`(effects bounded_stream)`) or declares the platform functions it calls
(`(effects platform)`, `bind`, `host`). For WebAssembly:

```
node tools/make_bindings.mjs page.wasm            writes page.bindings.json, page.bindings.mjs
```

```js
import { instantiate } from "./page.bindings.mjs";
const platform = instantiate(wasmModule, profile, { mode: "record" });   // or "live", "replay"
const log = platform.takeLog();                                          // sealed record
const again = instantiate(wasmModule, null, { mode: "replay", log });    // no platform needed
```

`profile` is a table from binding name to a function. The generated file's header comment is the
full contract. A binding may read up to 4 regions and write up to 4 (r009).

Natively the same module reaches its platform through a table of function pointers:
`native/mosaic-host.h` and section J of `DESIGN-NOTES.md`. A program run by itself has no table
and halts 11 at its first host call. A C host runs the compiled program inside itself, on
Windows and on Linux:

```
gcc -O2 -std=c11 native/host_demo.c native/mosaic-loader.c -o host_demo      (Linux)
gcc -O2 -std=c11 native/host_demo.c native/mosaic-loader.c -o host_demo.exe  (Windows)
./host_demo platform.elf hello
```

`native/mosaic-loader.h` says what the loader checks. The loader embeds its bridge without an
assembly input; GCC in these commands compiles the C host and loader. The compiler writes the
program that is loaded.

## What is here

| Path | Contents |
|---|---|
| `source/` | the compiler in Tessera, the script that derives the Windows source from the base (Linux) source, and the generators of its sine/cosine and wasm library bytes |
| `wasm/` | the JavaScript target: the strict one is the reference, the plain one omits the front-end refusals |
| `tools/` | bootstrap, explain, source maps, the Linux kit, the bindings generator, the playground builder |
| `calima/` | the Calima front end, its examples and tests |
| `polyglot/` | the C front end through Mosaic Polyglot's typed model, its examples and tests |
| `polyglot/profiles/` | the bounded Go, Python, Rust and restricted Haskell source views |
| `polyglot/scheme/` | the R025-style modular-u64 Scheme subset and exact predecessor fixture |
| `polyglot/basic/` | the R025-style numbered BASIC modular-u64 subset and exact predecessor fixture |
| `examples/` | the Tessera example ladder |
| `playground/` | the offline browser playground (one generated page) |
| `lib/`, `profile/` | a text library in Tessera; a draft web vocabulary for platform modules |
| `native/` | Tessera frontends, Native CLI scripts, bridges, projectors, the host header, carriers and demo |
| `explorer/` | offline compiler and source-map explorer |
| `tests/` | fixtures, kits and the suites the qualification runs |

## Other languages

The compiler does not know which language a program was written in. A front end's whole job is
to produce a Tessera module, and from there everything in this repository applies unchanged: the
three targets, fuel and loop limits, halt codes, source maps, the explain tool.

| Front end | Where | State |
|---|---|---|
| Tessera, written directly | this repository | the compiler's own source is written this way |
| Calima | `calima/` | included, with its tests; every example is compiled and run through the compiler |
| C, a bounded subset, through Mosaic Polyglot's typed model (MCIR) | `polyglot/` | included (r010), with its tests: C is read into MCIR in Node, lowered to Tessera and compiled by the three targets, and compared with the same C built by GCC. Polyglot's Clang route and its MCIR-to-Rust/Python projection stay in Mosaic Polyglot |
| Go, Python and Rust checked-integer profiles | `polyglot/profiles/` | admitted source fragments lower through Polyglot's canonical model and Calima to Tessera; native Windows, native Linux and WebAssembly checks, plus defined-input comparisons with Go, Python and Rust |
| Haskell, restricted strict profile | `polyglot/profiles/` | Pure, total forms lower by the same route and run on all three targets. Mutable loops and unsupported forms are refused. Hosted and Native results agree with pinned GHC on 24 defined inputs using explicit checked helpers. |
| Scheme, modular-u64 expression subset | `polyglot/scheme/` | zero-argument `mosaic-main`, sequential `let`, arithmetic, comparison and `if` lower directly to Tessera; the exact R025 fixture and additional cases run on all three targets; 7 Hosted and Native-built cases agree with pinned Guile under explicit modular-u64 helpers |
| BASIC, numbered modular-u64 subset | `polyglot/basic/` | increasing line numbers, `REM`, sequential `LET`, and one `RESULT` with arithmetic expressions lower through the Scheme expression IR to Tessera; distinct from Polyglot's QBASIC profile |
| Forth, modular-u64 stack subset | `polyglot/forth/` | decimal literals, `DUP`, `SWAP`, `OVER`, `ROT`, `+`, `-` and `*` lower to Tessera; thirteen defined programs compare with a separate Python interpreter |
| COBOL, modular-u64 value slice | `polyglot/cobol/` | a narrow working-storage, `ADD TO`, `DISPLAY` and `STOP RUN` path lowers to Tessera; ten defined programs compare with a separate Python interpreter |

The [Native Calima frontend](native/CALIMA-PILOT.md) supports bounded
integer and floating-point programs, requirements, fixed arrays, streams,
loops and calls to earlier functions. The host scripts admit up to 65,536
source bytes and up to 2,048 referenced earlier functions per caller,
subject to per-function and generated-output limits. The full language
reference and the Hosted frontend remain in `calima/`.

The Native C profile uses checked integer helpers and canonical source
formatting. The C-to-MCIR route below has a different grammar. The
[language matrix](LANGUAGE-COVERAGE.md) separates both paths and describes
the remaining Native admission and source-position gaps.


The Native CLI supports [original expression spans](LANGUAGE-COVERAGE.md#native-profile-expression-spans)
in the checked-integer C, Go, Rust, Python and Haskell routes. Use `inspect` with
`-Spans` on Windows or `--spans` on Linux for Windows, Linux or WebAssembly output.

The Hosted adapters use the retained Polyglot R006 scalar model and
verify the canonical program after projection. The Native scripts
instead compile the admitted source views with Tessera frontends.
Historical Polyglot checks are reported separately from the tests in
this repository.

What a new front end has to do is small and fixed: emit one `(module ...)` form that follows
`LANGUAGE.md` (or the same rules as data in `LANGUAGE.json`), state its bounds (fuel, loop
limits, table sizes), and keep the source offsets it wants reported: `(target map)` returns a
map from output bytes back to the Tessera text (`(target map2)` down to each expression for
native output, or `(target mapw2)` for WebAssembly), which
the front end joins to its own. `tools/source-locations.mjs` performs that join for the
bounded frontends here. C resolves direct expression byte ranges to their C expression line
and column, with enclosing statement and function origins for generated subforms within them.
Compiler-generated helper code is marked `generated` with no C line or column. The other paths
resolve to a source semantic unit.
The unified `tools/mosaic.mjs` command accepts the source file extension (or `--language NAME`)
for build, check, run, inspect and explain. `--arg VALUE` on run encodes a Calima or checked-integer
profile parameter; `--input FILE` supplies raw input bytes. Inspect reports original-source
locations for these frontends, including an expression view with `--fine`.
`calima/calima.mjs` is a complete worked example in one file. This repository does not claim to
compile any language for which it holds no front end.

### C through Mosaic Polyglot's typed model (r010)

`polyglot/` compiles a bounded subset of C11: the fixed-width integer types that have the same
width on Windows and Linux, arrays (file-level arrays of one or two dimensions, arrays of
structs), array parameters passed whole (as region parameters), the usual statements including
`switch`, and `getchar`/`putchar` for bytes in and out. There are no pointers beyond array
parameters, no `long`, no floating point and no library beyond those two functions.
`polyglot/cread.mjs` reads the C into MCIR, the typed model of Mosaic Polyglot (encoding v1, every
implicit conversion explicit); for the Polyglot lab's whole-program fixture it writes the same
bytes as Polyglot's Clang route, whose file is included and compiles too. `polyglot/lower.mjs`
lowers MCIR to Tessera. Every loop states its bound (`/* bound N */`), recursion needs a stated
depth, and where C's behaviour is undefined (signed overflow, division by zero, a shift by the
width, an index out of range) the program halts with Tessera's codes. Nine programs (CRC-8,
CRC-32, Adler-32, a CSV state machine, an INI reader, AES-128, a struct sort, a recursive-descent
calculator and the Polyglot fixture) are compiled natively and to WebAssembly and compared with
the same C built by GCC. `polyglot/README.md` states the subset, the mapping of C onto Tessera
and what is not claimed.

## Where it comes from

This repository carries forward the Mosaic compiler R025 line. The current source,
language contract and qualification are described here and in [CHANGELOG.md](CHANGELOG.md).
The JavaScript target descends from the integer target of Mosaic Polyglot, and
Calima was first defined there. The native bridge and projectors originated in
the Windows build of Chads du Combat.

The sine and cosine follow fdlibm and use its constants; the exact `ffma` of the WebAssembly
target is a port of musl's `fma.c`. Their notices are in `NOTICE`.

## Licence

Apache License 2.0: see `LICENSE` and `NOTICE`.
