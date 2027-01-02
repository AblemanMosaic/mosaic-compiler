# Mosaic Compiler changelog

## r047

- The compilers and everything they write are those of r046.
- **New `tools/device-kit.mjs`:** makes a folder that checks a target on a real device. It repeats there what x64 did, about 800
  runs on a Linux system and 1,550 on Android, compares exit codes and bytes, and writes a record that can be
  passed on. Boards are checked over their serial port, from RAM. See [DEVICE-CHECK.md](DEVICE-CHECK.md).
- New in the CI: the kits of `arm64-linux`, `arm64-object` and `arm64-android` run on an ARM64 Linux computer.
- No device has given a record yet.

## r046

- The compilers and everything they write for the earlier targets are those of r041.
- **New target `arm64-object`:** an ELF64 object file with one routine that a C program or a kernel calls, without an operating
  system, a library or relocations. The caller gives the memory. The compiler works out the stack a call
  needs, and `--header FILE` writes a C header with the declaration and the sizes. See [ARM64-OBJECT-TARGET.md](ARM64-OBJECT-TARGET.md).
- Its tests run the cases and records of the other targets, and a C kernel on an emulated Cortex-A72 with the
  floating-point unit off. It has not run on a board.
- New examples `examples/pi/`: a row of a display, and key events with their times. Test: `tests/pi_streams.mjs`.

## r045

- The compilers and everything they write for Tessera are those of r041.
- **Native Calima joins the functions of a file itself.** `native/calima_pilot.hlir` takes the whole file and writes the
  Tessera text or a map in one run. The scripts ran it several times for each function and joined the parts.
  `native/build-calima-multi.sh` and `native/build-calima-multi.ps1` are gone; `native/build-calima.*` takes every file, as before.
- The joined Tessera may be longer than 262,144 bytes, so every file up to 65,536 bytes that the Node front end
  accepts can be built.
- Fix: in a nested block, `check` and `build` accepted an `else` line with another sign in its indentation. `explain` refused it.
- Fix: the line map of a long function could run out of steps.
- `tools/calima-diagnostic-differential.mjs` also checks the front end on files with several functions, its line maps, and
  every one-character edit of a nested program.
- Fix: the comparison of the two native recoveries in the CI expected the number of sources before r044.

## r044

- The compilers and everything they write for Tessera are those of r041.
- **Native Calima, the front end without Node, reads the whole language.** In 12,000 random files and at every limit it
  accepts the same files as the Node front end, and `explain` gives the same line and column for every
  refusal. Before, about one place in ten was different or unknown in random edits.
- The places come from a new Tessera program in `native/calima_diagnostic.hlir`, which reads the whole file. It replaces
  the earlier locator, `native/calima_diagnostic_lines.hlir` and the retries in the scripts.
- Fix: the Native front end accepted `for` with an array as its variable. It now refuses it, as the Node one does.
- Fix: a CR without an LF is a line end for the Native front end too.
- Some refusals have another code. [native/CALIMA-PILOT.md](native/CALIMA-PILOT.md#where-a-source-is-refused) lists the codes.
- `tools/calima-diagnostic-differential.mjs` now compares whole files and is a strict test in the CI.
- The places in Go, C, Rust, Python and Haskell files are also right when a word such as `i32` stands where a value
  belongs.
- The built playground page no longer counts in the language bar of GitHub.

## r043

- The compilers and everything they write are those of r041.
- New [UPGRADING.md](UPGRADING.md): how to pin a revision, what may change between revisions and what may not, and how fixes
  reach a project.
- New `tools/upgrade-check.mjs`: compiles a project's sources with two revisions, for the targets you name, and
  lists what changed, what is refused now and, on inputs you give, what behaves differently. Test:
  `tests/upgrade_check.mjs`.

## r042

- Documents only: the compilers and everything they write are those of r041.
- New [TARGETS.md](TARGETS.md): every target, what it accepts, and where its programs have really run.
- The macOS and Windows on ARM programs of r041 ran on real computers of those systems in the CI, which the
  documents now say. [ROADMAP.md](ROADMAP.md) has a section on the targets.

## r041

- Fix: x64 Windows programs with a window read the number of a message as the 32 bits it is, without the padding
  after it, which can hold anything. Console programs are unchanged. Compile window programs again to get this.
- `tests/win64_returns.mjs --windows` gives the program each kind of message, with the padding clear and not.

## r040

- New command `mxw2`: unsigned native modules for a runtime on the ESP32 (windowed Xtensa LX6), from
  pipelines of one to ten byte operations. An experiment, separate from the `esp32` target and from
  Tessera programs. The emitter is a Tessera module, `source/esp32-mxw2.hlir`; as WebAssembly it has 3,289 bytes
  and no imports. No assembler is needed. [ESP32-MXW2.md](ESP32-MXW2.md).
- `tests/esp32/mxw2.mjs`: the bytes are those of the GNU assembler for 80 pipelines. Its owner ran the sample on an
  ESP32 board.

## r039

- Fix: x64 Windows programs now look only at the low 32 bits of a `BOOL`, `DWORD` or `int` that Windows
  returns; the upper bits of `rax` are undefined. With such bits set, a failed read passed for the end
  of the input, a failed save for a saved file, and the end of a pipe for an error. This covers console,
  file, argument and window calls. No failure from this cause is known outside the tests.
- Fix: a standard handle of -1 is refused like a missing one, with exit code 80 or 81.
- Every x64 Windows program therefore has other bytes. In a console program exactly five bytes
  change, and no address. Programs for the other targets and WebAssembly are unchanged.
- New `tests/win64_returns.mjs`. The tests that pin older programs keep their pins and allow for the
  five bytes and nothing else (`tests/win64_before.mjs`).

## r038

- New target `riscv64-linux`: static 64-bit RISC-V Linux programs from the whole language, `f64`, system
  programs and host calls included. The compiler itself runs on RISC-V and compiles its own source to
  the same bytes. Tested under `qemu-riscv64`, not yet on a processor. See
  [RISCV64-TARGET.md](RISCV64-TARGET.md).
- On RISC-V Linux the command line builds for it by default; `--refusal-exit N` covers it.

## r037

- New target `arm64-windows`: PE programs for Windows on ARM, system programs included, with imports of
  `KERNEL32` and `SHELL32` alone. The compiler itself is such a program, and gives the source offset of
  a refusal in its exit code, as on x64. Tested with a stand-in for the system's libraries, not yet on
  Windows on ARM. See [ARM64-TARGET.md](ARM64-TARGET.md).
- On Windows on ARM the command line builds for `arm64-windows` by default.
- `tests/arm64/replay.mjs`, before `mac.mjs`, now for both systems. It runs the cases in the root of the
  repository, where one of them reads a file.

## r036

- Add the `pico2` target: complete firmware for the Raspberry Pi Pico 2 (RP2350, Arm Cortex-M33) from
  Tessera stream modules, `f64` included, as a UF2 file that the board's loader puts into RAM. It is
  tested in a model of the chip and, as Linux programs, under emulation, not yet on a board. See
  [PICO2-TARGET.md](PICO2-TARGET.md).
- `source/thumb-backend.hlir` writes the ARMv7 target's instructions as Thumb-2, for this and later
  Cortex-M targets.
- `tests/firmware.mjs`: the firmware tests of the ESP32, now for both chips.

## r035

- New target `arm64-macos`: Mach-O programs for Apple silicon, system programs included. The compiler
  writes the whole file, its ad-hoc signature too, so the same source gives the same file on every
  host. The compiler itself is such a program.
- On a Mac with Apple silicon the command line builds for `arm64-macos` by default.

## r034

- `f64` on `riscv32-linux`, `xtensa-linux` and `esp32`, with the bits of the other targets. The
  operations are a library in Tessera, `source/f64-library.hlir`; the compiler puts the functions a
  program uses after the program's own (`source/softfloat-backend.hlir`). They take no fuel and no
  call depth. Programs without `f64` are unchanged on these targets.
- The ARM64 Linux compiler and its programs have now run on an ARM64 computer, in CI.
- The tests of these targets now include the floating-point records, and all targets get
  `tests/armv7/cases/float_rules.hlir`: fuel to the unit, call depth and domain halts around `f64`.

## r033

- Add the `arm64-linux` target: static ARM64 Linux programs from the whole language, `f64`, system
  programs and host calls included. The compiler itself runs on ARM64 Linux and compiles its own
  source to the same bytes; the command line uses it there. Tested under `qemu-aarch64`, not on a
  processor. See [ARM64-TARGET.md](ARM64-TARGET.md).
- `arm64-android` is now a layer on that code and covers the whole language except system programs. It
  gains `mosaic_run`, an entry with a host table, and keeps its C and JNI entries. The first line
  `;arm64` is no longer needed. `source/arm64-backend.hlir` and `tools/arm64-image.mjs` are replaced.
- `tests/arm64/` tests both targets; the floating-point, system and host-call tests now cover ARM64.
- Fix a rare failure of `native/build-calima-multi.sh` on Ubuntu 26.04 (status 141, about once in 3,500
  pipes): `tail` there writes in two parts when a byte 10 is near the end, and the reader of two pipes
  had already stopped.
- `inspect` says so when a target has no source map. The other targets' outputs are unchanged.

## r032

- Add the `esp32` target: complete firmware images for the original ESP32 from integer Tessera
  modules, without an SDK or the chip's ROM. An image lies in RAM, so a board can run it with its
  flash unchanged, and serves runs over the serial port. Tested in a model of the chip, not yet on
  a board. See [ESP32-TARGET.md](ESP32-TARGET.md).
- `tests/esp32/`: the model, in Tessera, and the programs and records of the other targets as
  serial sessions. `tools/esp32-run.mjs` gives a program on a board its input.
- `tools/make-target.mjs` can put one backend on top of another. The other targets' outputs are
  unchanged.

## r031

- Add the `xtensa-linux` target: static Xtensa Linux programs, in LX6 instructions, from integer
  Tessera modules that read standard input and write standard output. Tested under `qemu-xtensa`,
  not on a processor; it does not write ESP32 firmware. See [XTENSA-TARGET.md](XTENSA-TARGET.md).
- `tests/xtensa/`: the same programs and records as x86-64, under `qemu-xtensa` and in a strict
  interpreter written in Tessera.
- `--refusal-exit N` covers the new target. The other targets' outputs are unchanged.

## r030

- Add the `arm64-android` target: ARM64 shared libraries without imports, with a C entry and a JNI
  entry. It covers a part of the language, which includes the compiler itself: the compiler can be
  built as a library that rebuilds itself on ARM64. Tested under `qemu-aarch64`, not on a phone. See
  [ARM64-TARGET.md](ARM64-TARGET.md).
- `tests/arm64/`: self-rebuild, the JNI entry, and the same programs and records as x86-64.
- The other targets' outputs are unchanged.

## r029

- Add the `riscv32-linux` target: static RV32IM Linux programs from integer Tessera modules that
  read standard input and write standard output. See [RISCV32-TARGET.md](RISCV32-TARGET.md).
- `tests/riscv32/`: the same programs and records as x86-64, under `qemu-riscv32` and in a strict
  RV32IM interpreter.
- `--refusal-exit N` covers both small targets. The other targets' outputs are unchanged.

## r028

- `armv7-linux`, Stage B: `f64` and all its operations, with the same bits as the other targets,
  NaNs included (needs VFPv4); `(effects system)` with the console, clock, file and argument
  bindings; `(effects platform)`, with host calls by AAPCS-VFP. Integer programs keep the bytes
  r027 gave them. `window_io` and `native_exec` stay refused (22).
- `tests/armv7/`: 260,000 floating-point records, system programs and host calls against x86-64.
- The language and the Windows, Linux x64 and WebAssembly outputs are unchanged.

## r027

- Add the `armv7-linux` target, Stage A: static ARMv7-A Linux programs from integer Tessera modules
  that read standard input and write standard output. See [ARMV7-TARGET.md](ARMV7-TARGET.md).
- Add `--refusal-exit N` for that target, refusal category 22 (not in this target), and the
  cross-target tests in `tests/armv7/`.
- The Windows and Linux x86-64 compiler sources are unchanged.

## r026

- Rebuild the compiler and two MoMeCom machine editions from public source inputs on Windows and Linux x64.
- Add a Tessera recipe reader and constructor, 51 recipes and independent hosted checks for 25 SH2 inputs per host.
- Preserve the r025 compiler bytes. Full constitutional derivation remains open.

## r025

This snapshot extends the workflow available after the first compiler
bootstrap. It keeps the three output formats from r024.

- Build, check, run, inspect and explain programs with the Windows and
  Linux scripts in `native/`. The scripts use an existing Mosaic compiler
  and the checked-in Tessera sources. Native fixed-point checks also run
  without Node or Python.
- On Windows, relative build outputs now follow the current PowerShell
  directory even after `Set-Location`.
- Compile bounded Calima programs with multiple functions, checked calls
  to earlier functions, requirements, fixed arrays, stream effects, loops,
  integers and floating point. The three-line pilot from r024 remains a
  valid input. See the [Native Calima contract](native/CALIMA-PILOT.md).
- Use nine bounded source profiles through the Native scripts. C, Go,
  Python, Rust and strict Haskell project to Calima. Forth, COBOL, Scheme
  and numbered BASIC use dedicated Tessera frontends. The Native C view
  is distinct from the Node-based C-to-MCIR frontend.
- Trace compiled byte ranges back to source expressions, including
  WebAssembly ranges emitted by the compiler. Explain reports original
  source positions for supported refusals. Some generated ranges and
  ambiguous errors still have limited locations.
- Run the window counter on Win32 and Linux X11 with matching event and
  drawing checks. WebAssembly replay exercises the same declared effects.
  The [window contract](WINDOW-ABI.md) describes display and text limits.
- Check ordinary modules, fixed stack limits and trusted binding use
  separately. Raw `native_exec` still requires explicit trust.
- Explore programs and target bytes offline with the new
  [Compiler Explorer](explorer/README.md).

See [language coverage](LANGUAGE-COVERAGE.md) and
[Native qualification](NATIVE-CLOSURE.md) for the tested boundaries.
Full Native Calima and diagnostic parity remain open.

## r024: bounded Native Calima lane and language depth

The Tessera-authored Native Calima pilot now accepts nine exact return expressions and emits
a two-entry source-location map. Windows and Linux host scripts build this admitted slice
into native or WebAssembly programs without Node. Its text, map and refusals are checked
against the Node frontend, and the compiled programs run on both native hosts.
The Native compiler engine rejects empty output, unexpected output formats and malformed
diagnostic frames. The compiler-owned window counter has fixed failure responses in the
WebAssembly contract, with a native Linux missing-display check.
CI now schedules fixed 2 MiB stack probes on Windows Server 2022 and Ubuntu 22.04 as
additional host measurements.
The Windows Node-free Calima script uses temporary binary files and `cmd` redirection for
compiler input and output, and labels every build stage; CI checks that lane separately before the long
qualification job.
A bounded Calima Base64 stream matches an independent encoder; the C subset gains a
`getchar`/`putchar` decimal formatter compared with GCC on 120 inputs per host. The Forth
subset adds `OVER` and `ROT`, compared with a separate Python evaluator. The compiler source
and the previously compiled program bytes are unchanged. Full qualification passed from a
clean local copy in 867.2 seconds, including 5,453 native programs, 14,942 runs and 120 GCC
C comparisons. The Windows and Linux suite lists passed 13/13 and 21/21. GitHub CI is
scheduled by publication and is not included in these local results.

## r023: native compiler engine and bootstrap evidence

The unified CLI can select a Native, Hosted or Compare compiler engine. Native compilation uses
the self-hosted executable on Windows or Linux and builds a temporary native cross-target writer
when requested. The clean source-only bootstrap remains available, and host-specific fixed-point
records can be joined across CI systems. Native source maps and original-language locations use
the same compiled output as the CLI; WebAssembly map provenance remains explicitly Hybrid.
The Linux compiler now emits a binary source-offset frame on stderr for refusals, allowing
Native mode to explain source locations without a Hosted compiler run. Ordinary Linux programs
retain empty stderr on halt; the diagnostic frame is limited to the compiler executable.
The CLI can select a Windows PE stack reserve explicitly, with a fixed test that checks the
header-only difference and executes the selected binary on Windows.
A narrowly defined Calima frontend written in Tessera now lowers selected two-argument u64
arithmetic forms to the exact output of the existing Calima frontend on both native hosts and
WebAssembly. Its grammar and missing source-location sidecar remain explicit pilot limits.

## r022: unified frontend workflow

The unified CLI now recognizes all ten bounded source frontends by extension or explicit
language. Build, check, run, inspect and explain share the same frontend routes; Inspect
reports original-source locations, and frontend refusals retain source coordinates where
available. Calima and the checked-integer profiles accept source-level run arguments. The C
sidecar now retains direct expression origins as well as statement and function origins.
The hosted compiler has measured input and fine-map output headroom. A bounded Forth stack
profile and a COMP20C COBOL value slice now lower to all three targets and are checked against
separate Python interpreters.
The compiler's Tessera source and previously compiled program bytes are unchanged.

## r021: C statement source locations

Mosaic Compiler r021 keeps the r020 compiler bytes. The C reader retains statement and function origins in memory while leaving canonical MCIR JSON
unchanged. The C lowering records generated Tessera spans without changing its text or compiled
bytes. `tools/source-locations.mjs` joins those spans to the three targets' map2 byte ranges and
marks generated helper code separately. Nested loops, branches, switches and multiple statements
on one line are covered by the source-location suite.

## r020: language coverage and source locations

Mosaic Compiler r020 keeps the r019 compiler bytes. Calima gained ordered fixed-array initializer
lists and a byte-to-hex stream example. The C front end gained file-level scalar-field struct
initialization, exercised by a CSV shape counter against GCC on Windows and Linux.
Source-language locations now join selected
frontend semantic units to Tessera map2 byte ranges on all three targets; C currently joins
at function granularity. Defined-input comparisons with pinned GHC 9.4.7 and Guile 3.0.9
are retained as runnable suites. The historical 50/73-profile catalogs are still unverified
without their manifests. Full local qualification passed in 1,183 seconds, including 44 Calima
examples, 107 GCC C comparisons, the regenerated playground, 5,453 native programs and 13
end-to-end checks. The compiler's Tessera source and existing output bytes are unchanged.

## r019: bounded language paths

Mosaic Compiler r019 keeps the r018 compiler bytes and adds six bounded source paths to Tessera:
Go, Python, Rust, restricted Haskell, Scheme and numbered BASIC. The direct language-coverage
matrix distinguishes these from the separate Polyglot and R025 successor evidence.

The retained Mosaic Polyglot checked-integer parser now admits bounded Go, Python and Rust
source fragments and restricted strict Haskell forms in this repository. It checks canonical
identity, projects to Calima and lowers through the existing Tessera compiler. A new suite
checks native Windows, native Linux and WebAssembly execution, refusal behavior and compiler
WebAssembly bytes; separate defined-input cases compare Go, Python and Rust with their own
toolchains. The compiler's Tessera source and output bytes for existing programs are unchanged.
An R025-style Scheme subset now lowers modular-u64 `let`, arithmetic, comparison and `if` forms
directly to Tessera. Its exact predecessor fixture and additional positive/refusal cases pass on
Windows, Linux and WebAssembly. The R025 MCCT target remains a separate lineage.
The R025-style numbered BASIC subset also lowers through Tessera, with exact fixture and
modular-u64 checks on both native hosts and WebAssembly. Ten local Scheme/BASIC comparisons
agree with the archived R025 evaluator; that archive is not included in this repository.

## r018: Core v1 and explicit host boundaries

Mosaic Compiler r018 keeps the r017 compiler bytes and adds Core v1 conformance,
measured host boundaries and varied-environment rebuild checks.

Core v1 now has a fixed source and execution suite, a tested-host matrix and
rebuild checks under varied paths and environment values. Fixed Core and raw
`sh2` stack probes pass with a 2 MiB native stack budget on the measured hosts;
the call-frame estimate excludes storage, and a 1 MiB Windows Core probe
overflowed. All conformance profiles exclude the trusted `native_exec` binding;
the unified CLI requires an explicit flag to compile a source that declares it.
The self-hosted compiler and accepted program bytes are unchanged.

## r017

Mosaic Compiler r017 compiled Tessera to
standalone Windows x64 and Linux x64 programs and to WebAssembly. The compiler
is written in Tessera, bootstraps with Node alone and rebuilds itself to the
same bytes. Calima and a bounded C front end lower to Tessera.

## Maturity I

The compiler now checks a conservative 512 KiB call-stack envelope for every
`sh2` module. It refuses call cycles without `(depth N)` and oversized call
paths in category 18. Programs that pass retain their existing output bytes;
the pinned r005 set still passes all 210 compatibility checks.
The Linux GCC-free qualification now replays the typed native demo for 200 frames
and 994 callbacks, checking four final arenas against WebAssembly. Windows
continues to check those frames against both Python and WebAssembly.

Four checked conformance profiles (`core`, `core-f64`, `platform`, `system`) give
new `sh2` modules an explicit call-depth and declared-resource envelope. A
boundary program reaches 131,072 declared cells, 128 locals and halt 32 on
Windows, Linux and WebAssembly. The profile checker also rejects an estimated
call stack above 512 KiB. The profile check is available through the
unified CLI; the call-stack refusal also applies to raw `sh2`.

The CLI now builds, checks, runs, inspects and explains on both native systems.
Seeded differential checks compare native execution with the compiler's
WebAssembly output and the JavaScript target; they reduce failing programs and
input bytes. CI runs them on both systems. A fixed benchmark emits one JSON
record of compiler identity, output hashes, timings and source-capacity checks
per system.

## Native applications

Declared system effects provide console input and output, a monotonic clock,
bounded file input and output, and process arguments without a C host. A
compiler-owned window effect opens, draws, receives input and closes a window
through USER32/GDI32 on Windows or raw X11 on Linux. The same bounded binding
is available as a WebAssembly import. `apps/window_counter.hlir` exercises the
whole window path on both native targets and in WebAssembly. `WINDOW-ABI.md`
lists the current contract and its remaining limits.

## GCC-free qualification

The compiler writes complete native programs without a linker or assembler.
The optional C loader emits its ABI bridge as bytes. In the GCC-free
qualification, Tessera validates and projects native bodies, then executes
the accepted carrier jobs and typed demo through the trusted `native_exec`
effect. Python and WebAssembly provide independent expected results; the C
carrier and GCC remain independent comparisons when available.

The current Windows GCC-free result matched 5,453 jobs, 14,942 frames,
146,374 callbacks and 14,603 final arena digests. The typed demo matched
200 frames and 994 callbacks. The Linux path checked compiler-built ELF
programs, the native carrier, the loader refusal set and a complete X11
window application. `python -B qualify.py` and `python -B qualify.py --no-gcc`
produce the detailed reports; GitHub CI runs both paths and compares the
compiler built on Windows and Linux.

## Compatibility and boundaries

The compatibility suite checks the pinned r005 program bytes. `LANGUAGE.md`
and `LANGUAGE.json` define the current language, while `ROADMAP.md` records
known differences and future work. The trusted native execution shim checks
extents but is not a proof of memory safety; a body must pass validation before
execution.
