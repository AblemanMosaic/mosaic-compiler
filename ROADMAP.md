# Roadmap

Nothing here is promised. The order is the order of intent.

## Independence position

- **A, no assembler around the body:** done. The compiler writes complete native programs;
  the optional C host loader emits its ABI bridge as bytes.
- **B, whole applications with no C:** the console and save-file path is done for small
  standalone programs. r016 lets them declare only the system effects they use, so later
  window and input effects need no artificial prefix. The compiler now accepts a
  bounded `window_io` binding and emits a standalone Windows program using
  USER32/GDI32 directly. Its open, wait, poll, fill, label and close operations
  run without a C host. Independent tests read key, character, pointer, paint
  and close events, an RGB red pixel and a drawn label. The compiler-owned
  `apps/window_counter.hlir` app handles paint, Down, click and close on Windows
  and Linux, and its WebAssembly replay agrees on effect calls and final count.
  The Linux binary talks raw X11 over an abstract or filesystem Unix socket,
  reads MIT cookies from Xauthority, and passed independent input and pixel
  checks under Ubuntu/Xvfb, including a normal `WM_DELETE_WINDOW` close.
  Wayland-only systems and text composition beyond the tested keyboard
  and character set remain outside the portable contract.
- **C, qualification without GCC:** done on Windows and Linux, including the
  loader refusal check. The Python carrier remains an independent reference;
  Tessera now validates, projects and executes the accepted native carrier jobs
  and the typed demo through `native_exec`. The validator
  `native/body_validator.hlir` reads compiler-built ELF and PE envelopes and their
  binding lists, then checks the x64 body before execution. Its decisions and refusal classes
  match the Python loader for 50 unchanged and 345 altered Linux-kit bodies as a Windows
  program, a Linux program and a reusable WebAssembly instance. It also accepts 31 compiler-built
  Windows PE bodies and refuses an HLT mutation of each, including raw PE input. The PE set now
  includes large allocation wrappers, long binding signatures, 300 constant-data regions and
  a 1.5-MiB generated body. The sixth native callback form replays zero to
  1024 ordered calls, 256 scalar arguments, four readable and four writable
  regions, and a packed payload of up to one million bytes. The standalone
  Tessera carrier keeps body cells across up to 400 frames. GCC-free Windows
  qualification replays each accepted corpus chunk through it before the
  worker folder is reused. WebAssembly records callback tapes; the retained
  Python carrier supplies independent expected results. The typed demo uses
  the same path for all 200 frames and 994 callbacks. The full GCC-free run
  matched 5,453 jobs, 14,942 frames, 146,374 callbacks and 14,603 final arena
  digests. The shims check extents
  but do not validate instructions or computed memory addresses; callers must
  validate before execution.

## Targets

Thirteen targets are written; [TARGETS.md](TARGETS.md) has their state. A target is finished when it gives what
x64 gives on the whole test set, its CI passes, and its programs have run on a real device.

- **Left for that:** runs on an ESP32 and a Pico 2 board, an Android phone, and ARMv7, RISC-V and Xtensa
  Linux computers.
- **Later, in no fixed order:** a compiler for a small part of Tessera that fits on a microcontroller, other
  Cortex-M chips on top of `pico2`, and iOS on top of `arm64-macos`.
- **Not planned:** 32-bit x86, MIPS and PowerPC.

## Next

The [Native qualification guide](NATIVE-CLOSURE.md) separates the working
compiler from the remaining parity and execution questions.

1. Complete Native Calima comparisons against the published grammar.
   Compare the generated Tessera bytes, refusal category and original
   position for each construct and its boundaries. Include multi-function
   calls and stream effects.
2. Close source-location gaps in the Native CLI. Preserve the distinction
   between a direct source expression and a generated wrapper. Check all
   three output formats from both hosts.
3. Finish admission and diagnostic parity for the five checked-integer
   profiles against their declared subsets. Retain independent execution
   comparisons for all nine routes. Keep the C-to-MCIR frontend separate.
4. Keep the [ordinary runtime checks](SECURITY.md#ordinary-module-checks)
   and [portable window checks](WINDOW-ABI.md#portable-window-qualification)
   independent. Raw native bindings still require an explicit trust decision.

For host maturity, the Win64 CLI can select a PE stack reserve without changing the default
compiler bytes; fixed 2 MiB probes pass, while other constrained hosts need qualification.
The CI workflow also schedules these probes on Windows Server 2022 and Ubuntu 22.04.
Linux Native compiler refusals now carry a framed source offset, checked against 79 pinned
kit cases. The CLI rejects empty or wrongly framed Native compiler output before use.
This checks the compiler process boundary, not arbitrary machine-code safety. The loader's
computed-address limitation and trusted `native_exec` capability remain the main
execution-safety boundary below.

- **Finish the native application surface.** Keep the Windows, Linux and
  WebAssembly contracts for declared console, clock, file and process argument
  effects explicit. The [portable window check](WINDOW-ABI.md#portable-window-qualification)
  covers the counter's common events, label rendering, close behavior and
  failure handling on both native targets and WebAssembly.
  The Linux X11 path uses the server's core keyboard
  map for basic key and Latin-1 character events. Dynamic layout changes,
  composition and non-Latin-1 text remain open.
  `apps/reaction_timer.hlir` already supplies a complete no-C-host console
  application. Window acceptance uses compiler-owned fixtures. The counter's
  sealed Native replay checks failures in open, fill, label, wait and close.
  Linux checks that an unavailable display halts cleanly.
  TCP and Wayland-only displays, composition and non-Latin-1 text remain open.
- **Calima: more of the language.** Fixed arrays, ordered initializer lists, bytes in and out,
  and `f64` now have runnable examples. A bounded Base64 stream adds a larger program checked
  against an independent encoder on both native hosts and WebAssembly. Richer records remain
  open. The Tessera-authored Native Calima pilot proves exact lowering for its bounded
  one-integer-width `u64`, `u32`, `u8`, `i32` and `i64` subset with optional `f64` values,
  conversions, fixed arrays, comments, blank lines, CRLF and bounded raw input and output,
  plus `f64` arithmetic, maths forms and control flow across the normal decimal exponent
  range -308..308 with exact rounding midpoint checks at both edges,
  with line and direct expression-origin maps and optional direct expression source spans.
  Generated-wrapper spans and full grammar parity remain open.
  A broader Native frontend still
  needs grammar, refusal and source-span parity beyond that slice.
- **The C front end, further.** File-level scalar-field struct initialization now has a GCC
  comparison on Windows and Linux. A bounded `putchar` decimal formatter has GCC comparison
  cases, including maximum `uint64_t`. Pointers as indexes into arenas and a reusable
  formatting library remain open.
- **Further language coverage.** The bounded Go, Python, Rust and strict Haskell paths now lower
  through Calima to Tessera; [Language coverage](LANGUAGE-COVERAGE.md) records their limits and
  three-target checks. The R025-style Scheme and BASIC modular-u64 subsets now lower through
  Tessera and have local archived-evaluator comparisons. The bounded COMP20D Forth stack
  and COMP20C COBOL value slices now have direct Tessera paths and separate Python comparisons.
  The Forth slice adds `OVER` and `ROT` with independent Python comparisons. Locate the wider
  R013/R020 catalog manifests and reconcile remaining successor receipts before claiming
  further historical profiles.
  Expand a profile only with executable cases and independent comparisons where its adapted
  semantics permit them. Haskell now has a pinned defined-input GHC/helper comparison;
  Scheme has a Guile comparison under explicit modular-u64 helpers. C statement and direct
  expression origins are covered across all three targets. Character-level C spans and the
  wider historical catalog manifests remain open.

## Known differences to close

The release check in `qualify.py` pins three cases where the raw native
and WebAssembly writers disagree about accepting a program. Two legacy
base-profile programs (`bytes_not_sh2` and `bytes_not_sh2_max`) compile only
through the raw native writer. The unified CLI requires the supported
profile on all targets. The third case (`bytes_native_compiler`) uses a
name reserved by the native writer and compiles only to WebAssembly.

See `LANGUAGE.md` sections 12.1 and 17 for stack limits and the differences
between one process and one instance, including fuel reporting, retained
arenas and a platform module running without its host.
The checked Maturity I conformance profiles give new modules a bounded call,
declared-storage and conservative stack envelope. Raw `sh2` now refuses call cycles without `(depth N)` and
paths whose conservative stack estimate exceeds 512 KiB. Runtime stack sizes outside
the tested Windows, Ubuntu and Node environments remain host constraints.
The estimate covers call frames only. A fixed Core case with 131,072 declared
cells overflowed a reduced 1 MiB Windows stack and passed under 2 MiB on both
native hosts. `SUPPORTED-HOSTS.md` records the measured floor and the remaining
host qualification boundary. Core v1 now has fixed conformance cases and a
two-environment reproducibility check; wider host coverage remains open.

## Around the native host

- The loader (`native/mosaic-loader.c`) reads a body instruction by instruction before it runs
  it (r010), but does not follow computed memory addresses (stores through registers, a return
  address overwritten). A proof of memory safety for hand-written bodies would need address
  bounds checks or a verified store discipline. `native_exec` stays an explicitly
  trusted capability, excluded from conformance profiles and gated in the CLI.
- The Windows PE header reserves 1 TiB of virtual stack address space, committed
  on demand. Its behavior under constrained address spaces needs separate testing.
- The projector route's test carrier (`native/carrier.c`) drives one region each way.
- The hosted compiler used by the playground and `tools/explain.mjs` remains bounded by the
  language's four-million-cell limit. Its current header has 157,676 input bytes and 317,424
  fine-map output bytes free for the present source; `tests/hosted_headroom.mjs` checks both
  margins and a 65,536-byte source expansion. Larger growth still requires rebalancing tables
  or a language-limit revision.

## Deliberately not planned

- Unbounded loops, unbounded allocation, or effects a module does not declare.
- Undefined behaviour: every form either has one result or halts with a stated code.
- An optimiser. The output is meant to be predictable from the source, form by form.
- Dependence on a C toolchain for the compiler's own output.
