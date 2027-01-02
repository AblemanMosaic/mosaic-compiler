# AGENTS.md

For coding agents that work in this repository or write Tessera for it.

## Native recovery

For production changes follow [the recovery checks](production/README.md). Preserve ordinary standalone builds and verify the exact companion revision before changing the evidence.

## What this is

- Mosaic Compiler is a self-hosted compiler for **Tessera** (profile
  `sh2`), the S-expression core of the Mosaic HLIR family. Sources end in `.hlir`.
- One source compiles to a Windows x64 program or to a WebAssembly module with the same
  observable behaviour: output bytes, halt code, fuel spent, platform calls. A Linux x64 build
  of the compiler comes from the same source (`tools/make-linux.mjs`).
- `--target armv7-linux` writes ARMv7 Linux programs (`ARMV7-TARGET.md`). Its compiler source is
  generated: edit `source/armv7-backend.hlir`, then run `node tools/make-armv7.mjs`, also after any
  change to `source/growable-compiler-v1.hlir`.
- `--target riscv32-linux` writes RV32IM Linux programs (`RISCV32-TARGET.md`), stream modules
  only. In the same way: `source/riscv32-backend.hlir`, `node tools/make-riscv32.mjs`.
- `--target riscv64-linux` writes 64-bit RISC-V Linux programs from the whole language
  (`RISCV64-TARGET.md`): `source/riscv64-backend.hlir`, `node tools/make-riscv64.mjs`.
- `--target xtensa-linux` writes Xtensa LX6 Linux programs (`XTENSA-TARGET.md`), stream modules
  only. In the same way: `source/xtensa-backend.hlir`, `node tools/make-xtensa.mjs`.
- `--target esp32` writes ESP32 firmware images (`ESP32-TARGET.md`), stream modules only:
  `source/esp32-backend.hlir` on top of the Xtensa one, `node tools/make-esp32.mjs`, also after any
  change to `source/xtensa-backend.hlir`. Never write an image to the flash of a board without its
  owner's word: load it into RAM.
- `node tools/mosaic.mjs mxw2 PIPELINE.json -o FILE` writes unsigned MXW2 modules for a runtime on the
  ESP32 (`ESP32-MXW2.md`): pipelines of one to ten byte operations, not Tessera programs. The emitter is
  `source/esp32-mxw2.hlir`; test: `node tests/esp32/mxw2.mjs`. It does not sign, and has no access to a board.
- `--target pico2` writes Raspberry Pi Pico 2 firmware (`PICO2-TARGET.md`), stream modules only:
  `source/thumb-backend.hlir` and `source/pico2-backend.hlir` on top of the ARMv7 one,
  `node tools/make-pico2.mjs`, also after any change to `source/armv7-backend.hlir`. Its images go to RAM.
- `f64` on those four targets is `source/f64-library.hlir`, compiled into each program that needs it
  (`source/softfloat-backend.hlir`). After a change to either, run the four tools again.
- `--target arm64-linux`, `arm64-macos`, `arm64-windows` and `arm64-android` write ARM64 programs and
  shared libraries (`ARM64-TARGET.md`): `source/arm64-linux-backend.hlir` and the layers
  `source/arm64-macos-backend.hlir`, `source/arm64-windows-backend.hlir` and
  `source/arm64-android-backend.hlir`, `node tools/make-arm64.mjs`.
- `--target arm64-object` writes an object file with one routine for a C program or a kernel
  (`ARM64-OBJECT-TARGET.md`): `source/arm64-object-backend.hlir`, the same tool; `--header FILE` writes its C header.
- `node tools/device-kit.mjs --target T -o DIR` makes a folder that checks a target on a device (`DEVICE-CHECK.md`);
  test: `bash tests/device/run.sh COMPILER OUT`. Only a record from a device changes a level to Device.
- `TARGETS.md` says for every target where its programs have really run. Change it, and the target's own
  page, when a CI job or a device gives new evidence; never raise a level for a run under emulation.
- A new refusal category goes in `tools/refusals.json`, `native/refusal-categories.tsv`,
  `LANGUAGE.json` and `LANGUAGE.md`; then run `node tools/make_playground.mjs`.
- `polyglot/` holds a front end for a bounded subset of C, through Mosaic Polyglot's typed model
  (MCIR).
- The compiler is written in Tessera (`source/growable-compiler-v1.hlir`) and can be rebuilt
  from source with Node alone.
- `wasm/sh2-wasm-f64-strict.js` (the "JS target") is a second implementation in JavaScript and
  the executable specification of the language.
- `calima/` holds Calima, an indented surface language that lowers to Tessera.
- `polyglot/profiles/` holds the bounded Go, Python and Rust checked-integer source profiles and
  the restricted strict Haskell profile. Their retained Polyglot parser projects canonically to
  Calima, which lowers to Tessera. See `LANGUAGE-COVERAGE.md` for the exact support boundary.
- `polyglot/scheme/` holds the R025-style Scheme modular-u64 subset, lowered directly to Tessera.
- `polyglot/basic/` holds the R025-style numbered BASIC modular-u64 subset, lowered through the
  Scheme expression IR to Tessera. It is distinct from Polyglot's QBASIC checked-integer view.
- `polyglot/forth/` holds the COMP20D modular-u64 stack subset, lowered directly to Tessera.
- `polyglot/cobol/` holds the COMP20C modular-u64 storage/add/display slice, lowered to Tessera.

## Commands

Run from the repository root. Node 22 and Python 3.12 are used for qualification.
The retained C carrier route needs GCC; `qualify.py --no-gcc` does not. GCC, where
present, is also the reference of `tests/r010_polyglot.mjs`.

| Task | Command |
|---|---|
| Build the compiler from source (about a second) | `node tools/bootstrap.mjs . build/mosaic-compiler.exe` |
| Build and self-check this host's native compiler | `node tools/build-native.mjs`; `node tools/native-fixedpoint.mjs` checks an existing binary without invoking the JavaScript seed |
| Check an existing compiler's fixed point without Node | Windows: `powershell -File native/check-fixedpoint.ps1`; Linux: `bash native/check-fixedpoint.sh`; both rebuild with the existing compiler and compare the complete bytes |
| Select the compiler engine | `node tools/mosaic.mjs check FILE --engine hosted\|native\|compare [--compiler PATH]`; Native requires an existing compiler and builds a temporary cross-target writer where needed |
| Select a Win64 PE stack reserve for one build | `node tools/mosaic.mjs build FILE --target win64 --pe-stack-mib 2`; modifies only the header reserve field and leaves the default output unchanged |
| Qualify the bounded Tessera-authored Calima frontend pilot | `node tests/calima_native_pilot.mjs` (exact lowering, native/WebAssembly runs and refusals; see `native/CALIMA-PILOT.md`) |
| Probe Calima refusal-location parity | `node tools/calima-diagnostic-differential.mjs [SEED] [CASES]` compares whole files with the reference front end: what is accepted, the Tessera and line map, and the line and column of every refusal. It takes about 30 seconds and ends with `RESULT PASS`. |
| Probe Calima admission parity | `node tools/calima-admission-differential.mjs [SEED]` checks exact lowering of accepted edits and halt 13 with no output on refused edits. Both comparisons need the existing host Mosaic compiler. |
| Build an admitted Calima source without Node | Windows: `native/build-calima.ps1 -Source FILE.calima -Output OUT.exe` (`-Mode linux` for cross output); Linux: `bash native/build-calima.sh FILE.calima OUT` (`--win64` for cross output); each also supports WebAssembly, check and Explain modes. Explain gives the line and column of the reference front end for every refusal (see `native/CALIMA-PILOT.md`) |
| Build the Native Go expression pilot without Node | Windows: `native/build-go.ps1 -Source FILE.go -Output OUT.exe` (`-Mode linux` for cross output); Linux: `bash native/build-go.sh FILE.go OUT` (`--win64` for cross output); see `native/GO-EXPR-PILOT.md` for its narrow checked-integer admission contract and generated-Calima map boundary |
| Native Go CLI | `native/mosaic.ps1` and `native/mosaic.sh` accept admitted `.go` files for build, check, host run and line-level Inspect. Generated wrappers have source line zero; bounded Explain maps some downstream Calima refusals and code-13 profile-stage refusals to original source locations. `tests/go_native_expr_pilot.mjs`, `tests/go_native_diagnostic.mjs` and `tests/native_go_pipeline.mjs` check the route on both hosts. |
| Build the Native Python profile pilot without Node | Windows: `native/build-python.ps1 -Source FILE.py -Output OUT.exe`; Linux: `bash native/build-python.sh FILE.py OUT`. The Native CLI accepts `.py` for build, check, host run and line-level Inspect; generated wrappers have source line zero. The generated diagnostic companion locates code-13 profile-stage refusals; `node tests/python_native_diagnostic.mjs` checks its admission and locations. Other downstream locations remain bounded. See `native/PYTHON-PILOT.md`. |
| Build the Native Rust profile pilot without Node | Windows: `native/build-rust.ps1 -Source FILE.rs -Output OUT.exe`; Linux: `bash native/build-rust.sh FILE.rs OUT`. The Native CLI accepts `.rs` for build, check, host run, line-level Inspect and bounded Explain. Code-13 profile-stage refusals have original-source locations. See `native/RUST-PILOT.md`. |
| Build the Native C profile pilot without Node | Windows: `native/build-c.ps1 -Source FILE.c -Output OUT.exe`; Linux: `bash native/build-c.sh FILE.c OUT`. The Native CLI accepts `.c` for build, check, host run, line-level Inspect and bounded Explain. Code-13 profile-stage refusals have original-source locations. See `native/C-PILOT.md`. |
| Check profile source coordinates | `node tests/profile_origin_diagnostic.mjs` builds `native/profile_origin.hlir` with Mosaic for the current host and WebAssembly. It checks all five checked-integer mappings, including repeated names and signed literals, and exercises Go, Rust and C CLI Explain. |
| Build the Native Haskell profile pilot without Node | Windows: `native/build-haskell.ps1 -Source FILE.hs -Output OUT.exe`; Linux: `bash native/build-haskell.sh FILE.hs OUT`. The Native CLI accepts `.hs` for build, check, host run, line-level Inspect and bounded Explain. Canonical Haskell-stage code-13 refusals have original-source locations; multi-line downstream and non-13 stage locations remain open. See `native/HASKELL-PILOT.md`; test with `node tests/haskell_native_diagnostic.mjs`. |
| Native CLI | Windows: `powershell -File native/mosaic.ps1 build\|check\|run\|inspect\|explain FILE.hlir [-Target win64\|linux\|wasm] [-Output PATH]`; Linux: `bash native/mosaic.sh build\|check\|run\|inspect\|explain FILE.hlir [--target linux\|win64\|wasm] [-o PATH]`. `run` is host-only; `inspect` covers all three targets with compiler-owned fine maps. The admitted Calima pilot supports build, check, run, direct expression-origin Inspect, optional `-Spans` / `--spans` for direct source ranges, and bounded diagnostic Explain. An existing Native compiler is required. |
| Check the Native trusted-binding guard | `node tests/native_trust_guard.mjs` compares the Tessera scanner with the Hosted parser, native execution and WebAssembly, then checks both Node-free host CLIs. It tests actual `native_exec` declarations and harmless occurrences in comments, byte strings and longer names. |
| Native bounded Forth candidate | The same Native CLI scripts accept `.forth` for build, check, run, Inspect and Explain. `native/build-forth.ps1` and `native/build-forth.sh` expose the lowerer and its compact source map directly. `tests/forth_native_frontend.mjs` checks exact lowering, refusals and independent execution; `tests/native_forth_pipeline.mjs` checks the Node-free build path. See `native/FORTH-FRONTEND.md`. |
| Native bounded COBOL candidate | The same Native CLI scripts accept `.cob` for build, check, run, Inspect and Explain. `native/build-cobol.ps1` and `native/build-cobol.sh` expose the lowerer and its compact source map directly. `tests/cobol_native_frontend.mjs` checks exact lowering, refusals and independent execution; `tests/native_cobol_pipeline.mjs` checks the Node-free build path. See `native/COBOL-FRONTEND.md`. |
| Native bounded Scheme candidate | The same Native CLI scripts accept `.scm` for build, check, run, all-target Inspect and source-located Explain. `native/build-scheme.ps1` and `native/build-scheme.sh` expose the lowerer, compact source map and diagnostic record directly. Sources longer than 2 MiB remain outside this Native path. See `native/SCHEME-FRONTEND.md`. |
| Native bounded BASIC candidate | The same Native CLI scripts accept `.bas` for build, check, run, all-target Inspect and source-located Explain. `native/build-basic.ps1` and `native/build-basic.sh` compose the BASIC and Scheme Native stages, maps and refusal records. Mapped Scheme capacity and depth refusals locate a BASIC expression origin; other downstream refusals locate the BASIC statement. See `native/BASIC-FRONTEND.md`. |
| Unified local CLI | `node tools/mosaic.mjs build\|check\|run\|inspect\|explain\|test FILE`; detects Tessera, Calima, C, Go, Python, Rust, Haskell, Scheme, BASIC, Forth and COBOL by extension, or use `--language NAME`; use `--target win64\|linux\|wasm` where applicable |
| Check an adopted conformance profile | `node tools/mosaic.mjs check FILE.hlir --profile core\|core-f64\|platform\|system`; the source header remains `(profile sh2)` |
| Check the portable Core resource boundary | `node tests/resource_envelope.mjs NATIVE_COMPILER` (storage, locals, estimated stack, and depth halt 32 on native and WebAssembly) |
| Run the versioned Core v1 cases | `node conformance/core-v1/run.mjs NATIVE_COMPILER` |
| Measure fixed stack budgets | `node tests/stack_budget.mjs NATIVE_COMPILER` (temporary 2 MiB PE reserve or Linux process stack, and WebAssembly with V8's 1024 KiB stack flag) |
| Rebuild under varied paths and environment | `node tools/repro-check.mjs` (one JSON record; compare Windows compiler, Linux compiler and Core WebAssembly hashes) |
| Seeded three-way differential check | `node tools/differential.mjs --cases 100 --seed N` (`--self-test` checks reduction) |
| Performance and capacity sample | `node tools/bench.mjs --iterations 5 --native-compiler NATIVE_COMPILER` (one JSON object) |
| Compile to a Windows program | `cmd /c "build\mosaic-compiler.exe < FILE.hlir > FILE.exe"` |
| Compile to WebAssembly | the same, with `(target wasm)` as the first line of the source |
| Compile and run with Node only | `W.compile(text)`, then `W.instantiate(compiled).run(inputBytes)` gives `{halt, output, used}`; `W` is `require("./wasm/sh2-wasm-f64-strict.js")`. `compiled.bytes` is the module, `compiled.haltNames` the names of its require codes |
| Run a compiled program | `cmd /c ".\FILE.exe < input.bin > output.bin"`; the exit code is the halt code (0 = ok) |
| Explain a refusal | `node tools/explain.mjs FILE.hlir` (`--json` for one JSON object, `--code N` for an exit code you already have) |
| Source map: bytes of each function and statement (with `--fine`: of each expression too) | `node tools/sourcemap.mjs [--target wasm\|win64\|linux] [--fine] [--json] FILE.hlir` |
| Source-language locations for bounded frontends | `node tools/source-locations.mjs Calima\|Go\|Python\|Rust\|Haskell\|Scheme\|BASIC\|Forth\|COBOL\|C FILE [--target wasm\|win64\|linux]` (C reports expression, statement and function origins; generated helper code is marked) |
| Run the examples | `node examples/run.mjs` |
| Check the language tables | `node tools/check_language_json.mjs` |
| Test the explain tool | `node tests/explain_test.mjs build/mosaic-compiler.exe` |
| See what an upgrade does to a project's programs ([UPGRADING.md](UPGRADING.md)) | `node tools/upgrade-check.mjs --old CHECKOUT [--target NAME ...] FILE\|FOLDER ...`; its test: `node tests/upgrade_check.mjs` |
| Check r005 compatibility | `node tests/r005_compat.mjs build/mosaic-compiler.exe` |
| Test failed calls, short reads and writes, bad handles and undefined upper bits in x64 Windows programs | `node tests/win64_returns.mjs build/mosaic-compiler.exe`; window calls: `python -B tools/run_window_test_isolated.py node tests/win64_returns.mjs build/mosaic-compiler.exe --windows` |
| Test the r008 forms (`for`, named require codes, f64 spellings) | Windows: `node tests/r008_kit.mjs build/mosaic-compiler.exe`; Linux: `node tests/r008_kit.mjs build/mosaic-compiler-linux` |
| Test `for` over every integer type (r009) | `node tests/r009_for_types.mjs build/mosaic-compiler.exe` |
| Test the nesting limit, the runner's halts 2 and 11, the base profile (r009) | `node tests/r009_differences.mjs build/mosaic-compiler.exe` |
| Test the bound on call depth, `(depth N)` (r009) | `node tests/r009_depth.mjs build/mosaic-compiler.exe` |
| Test region parameters (r009) | `node tests/r009_regions.mjs build/mosaic-compiler.exe` |
| Test array fields, `geta`, `puta` and `copy` (r009) | `node tests/r009_records.mjs build/mosaic-compiler.exe` |
| Test binds with several regions, record and replay, native host runs (r009) | `node tests/r009_bindings.mjs build/mosaic-compiler.exe` |
| Test a standalone system console program without GCC | `node tests/r011_system.mjs build/mosaic-compiler.exe` (Linux: pass the Linux compiler path) |
| Test a standalone monotonic clock without GCC | `node tests/r012_system_clock.mjs build/mosaic-compiler.exe` (Linux: pass the Linux compiler path) |
| Test a complete console application without GCC | `node tests/r012_reaction_timer.mjs build/mosaic-compiler.exe` (Linux: pass the Linux compiler path) |
| Test a bounded file read without GCC | `node tests/r013_system_file.mjs build/mosaic-compiler.exe` (Linux: pass the Linux compiler path) |
| Test bounded process arguments without GCC | `node tests/r014_system_args.mjs build/mosaic-compiler.exe` (Linux: pass the Linux compiler path) |
| Test a bounded save and readback without GCC | `node tests/r015_system_save.mjs build/mosaic-compiler.exe` (Linux: pass the Linux compiler path) |
| Test sparse named system effects without GCC | `node tests/r016_system_sparse.mjs build/mosaic-compiler.exe` (Linux: pass the Linux compiler path) |
| Check ordinary Tessera limits, declared effects and trust opt-in | `node tests/native_runtime_contract.mjs`, `node tests/profile.mjs`, `node tests/native_trust_guard.mjs` |
| Compare the ordinary execution corpus at a runtime milestone | Ubuntu `python3 -B qualify.py --ordinary` or Windows `python -B qualify.py --ordinary` with an existing host compiler. Skip the separate Windows run when running `--no-gcc`. |
| Check portable windows on each host, including Native replay and real drawing | `node tests/window_contract.mjs [HOST_COMPILER]` uses a private Windows desktop or Xvfb on Linux |
| Run all six Win32 window checks together | `python -B tools/run_window_test_isolated.py --suite build/mosaic-compiler.exe` verifies private desktop inheritance before running the tests. Use `--probe` to check inheritance alone. |
| Test compiler-built Win32 window input and drawing without GCC | `python -B tools/run_window_test_isolated.py python -B tests/win_window_binding.py build/mosaic-compiler.exe` and `python -B tools/run_window_test_isolated.py python -B tests/win_window_draw.py build/mosaic-compiler.exe` |
| Test key, character and signed pointer event fields | Windows: run `tests/win_window_keychar.py` and `tests/win_window_binding.py` through `tools/run_window_test_isolated.py`; Linux: `python3 -B tests/linux_window_keychar.py build/mosaic-compiler-linux` under Xvfb |
| Test the bounded window binding shape and WASM parity | `node tests/system_window_shapes.mjs build/mosaic-compiler.exe` (Linux: pass the Linux compiler path) |
| Test hidden window-open dimensions, lifecycle and portable command trace, including 64-bit invalid values and X11 disconnect | Windows: `python -B tools/run_window_test_isolated.py node tests/window_open_bounds.mjs build/mosaic-compiler.exe`; Ubuntu with Xvfb: `python3 -B tests/linux_window_open_bounds.py build/mosaic-compiler-linux`; WebAssembly import: `node tests/window_failure_contract.mjs` |
| Test a whole compiler-owned window application | `node tests/window_counter_wasm.mjs` and `python -B tools/run_window_test_isolated.py python -B tests/window_counter.py build/mosaic-compiler.exe`; on Linux, `python3 -B tests/linux_window_counter.py build/linux-kit/mosaic-compiler-linux` under Xvfb |
| Test Linux native window transport, drawing and authorization | Under Ubuntu with Xvfb: `python3 -B tests/linux_window_open.py build/linux-kit/mosaic-compiler-linux`, repeat with `--auth` and `--home-auth`, then `python3 -B tests/linux_window_draw.py build/linux-kit/mosaic-compiler-linux` and repeat with `--long-text` |
| Test the current Ubuntu desktop transport | `python3 -B tests/linux_window_open.py build/linux-kit/mosaic-compiler-linux --current` (requires `DISPLAY`; opens a hidden window) |
| Test the user-provided native Chads title in a real window | `python -B tools/run_window_test_isolated.py python -B tests/chads_title_window_local.py TITLE.hlir build/mosaic-compiler.exe` (Windows; source stays in the game workspace) |
| Compare a local Chads browser game with this compiler, without copying or modifying game files | `node tools/check_chads_web_modules.mjs WEB_GAME_ROOT build/mosaic-compiler.exe` |
| Stage the complete Chads browser game under this repository's ignored build folder | `node tools/stage_chads_web_game.mjs WEB_GAME_ROOT build/chads-web-r015 build/mosaic-compiler.exe` |
| Compare the actual Chads title as a headless native Tessera program with its WebAssembly module | `node tests/chads_title_system.mjs TITLE_SOURCE build/mosaic-compiler.exe` (Linux: pass the Linux compiler path) |
| Compare the persistent native Tessera title event loop with its WebAssembly module | `node tests/chads_title_loop.mjs TITLE_SOURCE build/mosaic-compiler.exe` (Linux: pass the Linux compiler path) |
| Test the expression-level source maps, `(target map2)` (r009) | `node tests/r009_finemap.mjs build/mosaic-compiler.exe` |
| Build the demonstration C host for a platform program (GCC; in `native/`) | Linux: `gcc -O2 -std=c11 host_demo.c mosaic-loader.c -o host_demo`; Windows: the same with `-o host_demo.exe`. The loader writes its ABI bridge as bytes; no assembly file is linked. |
| Full qualification (minutes) | `python -B qualify.py` (`--build` for the bootstrap steps only) |
| Full qualification without GCC or objdump | `python -B qualify.py --no-gcc` (Tessera validates, projects and executes every accepted native corpus job and the 200-frame typed demo; WebAssembly supplies callback tapes, Python supplies independent expected results; includes standalone native/wasm runs) |
| Build and test the Tessera native checker on Windows | `python -B tests/build_body_validator.py build/mosaic-compiler.exe build/body-validator.exe` then `python -B tests/tessera_body_validator_pe.py build/mosaic-compiler.exe build/body-validator.exe --raw-pe --wasm`; with a Linux kit, also `python -B tests/tessera_body_validator.py build/body-validator.exe KIT --raw-elf` and `python -B tests/tessera_body_validator_wasm.py KIT --raw-elf` |
| Compare Tessera image projection with the retained loader | Build `native/body_projector.hlir` with `python -B tests/build_body_projector.py build/mosaic-compiler.exe build/body-projector.exe`; compare ELF with `python -B tests/tessera_body_projector.py build/body-validator.exe build/body-projector.exe --elf KIT --wasm`; compare PE with the C loader using `gcc -O2 -std=c11 -I native tests/dump_loader_image.c native/mosaic-loader.c -o build/dump-loader-image.exe` then `python -B tests/tessera_body_projector.py build/body-validator.exe build/body-projector.exe --pe build/mosaic-compiler.exe build/dump-loader-image.exe --wasm` |
| Exercise the Windows host path over Tessera-projected bytes | `python -B tests/windows_native_tessera.py build/mosaic-compiler.exe build/body-validator.exe build/body-projector.exe` (80 runs, no GCC) |
| Calima | `node calima/calima.mjs run FILE.calima ARG ...` (also `compile`, `print`, `eval`) |
| Go, Python, Rust or restricted Haskell to Tessera | `node polyglot/profiles/compile.mjs tessera LANGUAGE FILE > FILE.hlir` (also `run`, `semantic`) |
| Test the bounded language profiles on this host | `node tests/language_profiles.mjs NATIVE_COMPILER` |
| Compare defined inputs with Go, Python and Rust | `node tests/profile_references.mjs --compiler NATIVE_COMPILER` (all three toolchains required) |
| Scheme modular-u64 subset | `node polyglot/scheme/compile.mjs tessera|run FILE.scm`; test with `node tests/scheme_profile.mjs NATIVE_COMPILER` |
| BASIC numbered modular-u64 subset | `node polyglot/basic/compile.mjs tessera|run FILE.bas`; test with `node tests/basic_profile.mjs NATIVE_COMPILER` |
| Compare Scheme and BASIC with the retained R025 evaluator | `python tests/r025_archive_reference.py PATH_TO_R025_HANDOFF_ZIP` (optional local archive) |
| Compare restricted Haskell with pinned GHC and modular Scheme with pinned Guile | On Ubuntu 24.04 with GHC 9.4.7 and Guile 3.0.9: `node tests/haskell_ghc_reference.mjs` and `node tests/scheme_guile_reference.mjs` |
| C (bounded subset) to Tessera, through Polyglot's MCIR | `node polyglot/pgc.mjs tessera FILE.c` (also `mcir`, and `run` with stdin to stdout) |
| Test the C front end (Node only) | `node polyglot/test.mjs` |
| Test the C front end through the compiler and against GCC (the GCC part skips without `gcc`) | `node tests/r010_polyglot.mjs build/mosaic-compiler.exe` |
| Continuous integration's suite lists, run locally | `node tools/ci.mjs suites linux` (or `windows`) |

Bytes in, bytes out: use `cmd` redirection, not a PowerShell pipe. Each checking script prints
`RESULT PASS n checks` or `RESULT FAIL` and exits 0 or 1.

## Writing Tessera that compiles first time

Start from `examples/`: twenty-four small programs, one feature each. The reference is
`LANGUAGE.md`. The traps, each with its fix:

| Trap | Fix |
|---|---|
| A reserved word used as a name (`len`, `get`, `add`, `block`, `input`, `i32`, `call`, `true`, `for` ...) | pick another name (`length`, `n`); the list is in `LANGUAGE.json`. `for` is reserved since r008: an older source that used it as a name is refused (13) |
| A function body that does not end with `return` | the last statement of the block is `(return EXPR)`; a `return` inside an `if` does not count |
| `(if C (block ...))` with no else | both branches are compulsory: `(if C (block ...) (block))` |
| `(and A B)` used as a guard | `and`/`or` evaluate both sides; use `(andthen A B)` / `(orelse A B)` when B can halt |
| Mixed types: `(add i (u8 1))` with `i` a u64 | nothing converts implicitly: `(add i (cast u64 x))`; `itof`/`utof`/`ftoi` between integers and f64 |
| A bare number: `(add i 1)` | every literal names its type: `(u64 1)`, `(u8 1)`, `(i32 -1)`, `(f64 1.5)` |
| An index that is not a u64 | `(get a f (cast u64 k))` |
| A loop limit that is a define or an expression | the limit is a plain number: `(while 64 COND (block ...))`, `(for 64 i FROM TO (block ...))` |
| A `for` whose variable is not declared, is a define, or is a bool or an f64 | `(for LIMIT VAR FROM TO (block ...))`: VAR is a local or parameter of an integer type (u8, u32, u64, i32, i64), declared in `(locals (i u64))`; FROM and TO have exactly VAR's type. For f64 count in an integer and `(itof i)` in the body |
| A `for` over a u8 or u32 that should reach the greatest value | The test `(lt VAR TO)` is false at the type's greatest value: `(for 300 b (u8 0) (u8 255) ...)` visits 0..254. Count in a wider type and cast in the body |
| Recursion that may run deep, in code meant for WebAssembly too | Give the module `(depth N)`, N 1..500, directly after `(output N)`: one call more than N active halts 32 on every target. A call cycle without it is refused (18), as is a call path whose conservative stack estimate exceeds 512 KiB. Every `(call F ...)` counts, a helper's too; the entry does not. See `LANGUAGE.md` section 12.1 |
| A source that declares `native_exec` | This is a trusted machine-code capability. Keep it outside conformance profiles and untrusted runs. The CLI requires `--trusted-native-exec`; invoking the compiler directly remains a trusted low-level operation. See `SECURITY.md` |
| `(depth N)` after an arena or a define, twice, or with a define as N | It is a header form: directly after `(output N)`, once, N a plain number |
| One routine copied for each arena it works on | Give it a region parameter (r009): `(dst (bytes))` for the output or a byte arena, `(src (bytes read))` for those and the input and data forms, `(t (record (FIELD TYPE) ...))` for a record arena with exactly those fields. Call it with the region's name: `(call fill names c)` |
| A region parameter used as a value, or `(len P)` | It is a name for a region, not a value: only `get`, `put`, `getword`, `putword`, `get32`, `put32`, `geta`, `puta`, `copy`, `cap` and passing it on in a `call`. Pass a count as a `u64` beside it; `(cap P)` works for `(bytes)` and record parameters only |
| Writing through a `(bytes read)` parameter, or passing `input` or a data form as `(bytes)` | Refused (15) at compile time. Declare the parameter `(bytes)` only if the function writes |
| `copy`, `geta` or `puta` as a name | Reserved since r009: an older source that used one as a name is refused (13). Rename it (`copy_bytes`, `dup`) |
| A loop that moves a record field by field, or bytes one by one | `(copy DST DI SRC SI)` moves one whole record between record regions with exactly the same fields (the same arena too); `(copy DST DI SRC SI COUNT)` moves COUNT bytes between byte regions, overlapping or not. Both places are checked before anything moves (halt 4); fuel 1, plus 1 for each full 64 bytes |
| Several numbered fields: `(x0 f64) (x1 f64) (x2 f64)` | An array field (r009): `(x f64 3)`, read with `(geta R x INDEX SUB)` and written with `(puta R x INDEX SUB VALUE)`; SUB is a u64 below the count, or the form halts 4 |
| `get` or `put` on an array field, `geta` or `puta` on a plain one | Refused (15): a field declared `(FIELD TYPE COUNT)` takes `geta` and `puta` only, a field `(FIELD TYPE)` `get` and `put` only. `(f u64 1)` is an array |
| Reading the result of a bind with two or more `writes` regions as a byte count | It is a plain u64, not checked (r009): with several regions the host may write any byte of each. Only a bind with exactly one `writes` region returns a count, checked against that region (halt 11) |
| Several regions in one bind, written loosely | One `(reads ...)` and one `(writes ...)` list, 1 to 4 regions each, each region once in a list (more: 18, twice: 19); no data form, `input` or `output` in `writes` (15); a region parameter cannot be named in a bind |
| A new form whose evaluated operands are not parts 1, 2, 3 in order | Add a line for it to `OPERANDS` in both JavaScript target files, or the expression map is wrong; `tests/r009_finemap.mjs` catches it. `(target map2)` is 14 bytes before the module, like `(target wasm)`; `(target map)` is 13 |
| A new instruction form in the compiler's output | Add it to the loader's table (`native/mosaic-loader.c`, `decode`), or every program using it is refused at load; `tests/r009_bindings.mjs` and `tools/linux-check.sh` step 6 show it |
| A C loop or recursion without a stated bound for `polyglot/` | `/* bound N */` directly before the loop; `/* mosaic: depth=N */` for recursion (main and getchar/putchar calls count) |
| A record inside a record | There are none. Write the inner fields flat with a prefix (`pos_x`, `pos_y`), use an array field, or keep the inner records in their own arena and store an index |
| A `copy` between arenas whose records only look alike | The field lists must be equal: names, types, counts and order. Declare both arenas with the same `(record ...)` text |
| Forms nested more than 4095 deep | Refused (12) on every target. Generated code that chains thousands of operands in one expression must be split into statements |
| Reading `run(...).output` without looking at `halt` | `halt` 2: the input was longer than `(input N)` and nothing ran; `halt` 11: the entry returned more than `(output N)`. Both give an empty output, as the native program's exit codes 2 and 11 |
| Writing `(assign i (add i (u64 1)))` at the end of a `for` body | the `for` adds 1 itself after the body: a second increment skips every other value |
| Expecting TO of a `for` to be fixed, or VAR to be untouched after the loop | TO is evaluated before every pass; after the loop VAR holds the value that failed the test. `for` only counts up by 1: use `while` to count down or by another step |
| A `for` or `while` as the last statement of a function | a `return` inside a loop does not count: end the block with `(return EXPR)` |
| `(require C 5)` | codes are 12..31 (below 12 are the language's own halts); `(require C)` halts 10 |
| A require code that is a local, a parameter, an expression or a define of another type: `(require C n)`, `(require C (u64 12))` | the code is a number 12..31 or the name of a define that holds `(u64 N)`, N 12..31: `(define too_long (u64 12))` ... `(require C too_long)` |
| An entry function with parameters, or returning anything but u64 | `(fn main (params) (locals ...) (returns u64) ...)`; the result is the output length |
| Names with upper case, a dash or a leading digit or underscore | names are `[a-z][a-z0-9_]*` |
| `(u64 -1)` | unsigned literals have no sign: `(sub (u64 0) (u64 1))`, or use `i32`/`i64` |
| More than 12 parameters | pass the rest through an arena |
| A call as a statement: `(call f x)` | a call is an expression: `(assign unused (call f x))` |
| `(len a)` of an arena | `len` is for `input` and data forms; an arena's size is `(cap a)` |
| An arena or define after the first function | header forms in order, then arenas and defines, then functions (only `data` and `bind` may stand anywhere) |
| A header form missing or out of order | `(profile sh2) (entry F) (fuel N) (effects E) (input N) (output N)`, exactly so |
| `udiv`/`lshr` on `i32`, `sdiv`/`ashr` on `u64` | unsigned types take `udiv urem lshr`, signed take `sdiv srem ashr` |
| A shift count of another type | the count has the value's type: `(shl x (u32 4))` for a u32 `x` |
| `(f64 .5)`, `(f64 1E5)`, `(f64 +1)` | a number starts with a digit or `-` and has a lower-case `e`: `0.5`, `1e5`, `1`. `1.` and `-.5` are numbers (in every implementation since r008); at most 40 digits |
| Comparing with `gt`/`le`/`ne` | only `eq` and `lt` exist: `(lt b a)`, `(not (lt b a))`, `(not (eq a b))` |
| A quote or non-ASCII character anywhere | quotes only inside `(data NAME (bytes "..."))`; the source is ASCII, comments too |
| Reading `input` past `(len input)` | halt 4 at run time: test `(lt i (len input))` first, with `andthen` |
| Expecting output after a halt | a halted run has no output |

A refusal's exit code is `category + 256 * byte offset`: category = `exit & 255`, offset =
`exit >> 8`. Read the full 32-bit status (`%errorlevel%` in cmd); a shell that keeps 8 bits
shows the category only.

## Reading a refusal

```
node tools/explain.mjs examples/broken/b1_reserved_name.hlir
```

prints the category, the line and column, the source line with a caret, the form at that place
and the likely causes; `--json` gives `{ok, exit, category, offset, line, column, form, message,
hints}`. The offset is the compiler's last recorded position: exact for names, numbers and part
counts, often one token early for type errors (category 15): then read the whole statement.
The causes are heuristics. `tools/refusals.json` holds the categories and their causes. The JS
target refuses the same sources with a message instead of a code:
`try { W.compile(text) } catch (e) { e.message }`.

## Naming a halt

A halt is a number: `run(...).halt`, or the exit code of a native program. For the codes a
module raises itself with `(require COND NAME)`, `W.compile(text).haltNames` is an object from
the code to the list of define names the source used for it, for example
`{"12":["too_short"],"13":["bad_magic"]}` for `examples/18_named_codes.hlir`; it is `{}` when
every code is written as a number. The codes 4 to 11 and 32 are the language's own
(`LANGUAGE.md` section 13). The names are not in the compiled program: keep the source, or this object, to
print them.

## Where the specification lives

1. `wasm/sh2-wasm-f64-strict.js`: `strictFrontEnd` is every refusal rule, `compile` is the
   typing and meaning of every form, the header comment is the history by revision.
2. `LANGUAGE.json`: the same facts as data (types, reserved words, every form with part count,
   operand types, result, halts and the revision it came in, limits, halt codes, refusal
   categories, known differences). `LANGUAGE.md` is the reference for people.
3. `tools/refusals.json`: refusal categories, causes, forms and part counts, for the explain
   tool.
4. `DESIGN-NOTES.md`: platform bindings, data forms, the native host contract, open points.

`node tools/check_language_json.mjs` fails when the reserved words, the types or the form names
in `LANGUAGE.json` or `tools/refusals.json` drift from the JS target. When you change the
language, change those files in the same commit.

## Changing the compiler

1. **The JS target changes first.** Add the rule or the form to
   `wasm/sh2-wasm-f64-strict.js` (and to `wasm/sh2-wasm-f64.js`, the same target without the
   strict front end). It is the specification.
2. Then the self-hosted source: `source/growable-compiler-v1.hlir`. Do not edit
   `source/win64-growable-compiler-v1.hlir` by hand.
3. Regenerate the Win64 source from it: `source/make_win64_compiler_source.py` (it pins the
   hash of the base source; `qualify.py` checks that the generated file is what it derives).
4. Rebuild: `node tools/bootstrap.mjs . build/mosaic-compiler.exe`.
5. The compiler's output with `(target wasm)` must stay **byte-identical** to the JS target's
   for every source both accept, and both must refuse the same sources. `node examples/run.mjs`
   checks it on the examples; `python -B qualify.py` on thousands of programs.
6. r005 outputs are pinned: `node tests/r005_compat.mjs build/mosaic-compiler.exe` requires
   every program that r005 compiled to compile to the same bytes, and every refusal to keep its
   exit code (`tests/r005-outputs.json`). A new revision adds; it does not change what an old
   source means. A newly reserved word is the one allowed break.
7. Update `LANGUAGE.md`, `LANGUAGE.json`, `tools/refusals.json` and, for a new feature, an
   example with its entry in `examples/EXPECTED.json` (values from real runs only).
8. Run `python -B qualify.py` before calling the change done.

Things that bite when editing the compiler's own source: it is Tessera, so every trap above
applies; its loops have literal limits too (a table loop sized for an old maximum halts the
compiler with code 9 when a new maximum passes it); a refusal is `(require COND CODE)` with the
category as the code.

## Conventions

- ASCII only, in sources and documents.
- Generated and scratch files go under `build/` and `qualification/` (both ignored by git).
- Do not state an output, a hash or a count you have not produced by running the thing.

## Local Native maturity workflow

- Use the existing Mosaic executable for routine builds. Compile Tessera from
  standard input and capture the binary standard output. Build the Calima
  frontend from `native/calima_pilot.hlir` with that compiler, run it on the
  Calima source, then compile the resulting Tessera with Mosaic. The native
  build scripts above also perform this sequence. Use native/check-fixedpoint
  on the host for self-checks. Reserve the Node seed for recovery from source
  and independent comparisons. The Windows source generator is a separate
  maintenance dependency when changing the backend.
- Keep the Native compiler and frontend implementation in Tessera or Calima.
  Use Python only for separate reference, maintenance and test utilities.
  Run command-line children without a visible console. Use the isolated
  desktop harness for Windows GUI tests and Xvfb for Linux GUI tests.
- Record the exact source revision, changed component paths, and command output for
  each result. Reuse earlier evidence only while its relevant inputs are unchanged.
- During development run the focused test for a changed component. For Calima
  files with many functions, use `node tests/calima_multi_capacity.mjs`; its `--ceiling`
  mode has an entry that calls 256 others. Keep the longer
  `tests/native_calima_multi.mjs` run for a Calima milestone or CI.
- When changing the Calima generator, run
  `node tools/check-calima-generator-default.mjs` before reusing default-seed evidence.
- For edits to the five checked-integer source mappings, use
  `node tests/profile_origin_diagnostic.mjs --web` during development. Omit
  `--web` to verify host bytes and the CLI at the component boundary.
- For a profile parser change, `node tests/profile_native_limits.mjs Haskell`
  checks just that parser and diagnostic on the host and WebAssembly.
  Supply any affected names from C, Go, Rust, Python and Haskell, or omit
  the names to check all five. Add `--web` for the quick development pass.
- For Calima lexical or layout changes, run the admission differential and the
  affected pilot and diagnostic tests on Windows and Ubuntu.
- Run the Windows and Ubuntu suite lists from clean source copies at milestone
  boundaries. Run full qualification for the final candidate, repeating only
  checks invalidated by later changes.
- With unchanged compiler source, refresh the local source archive and manifest
  using `node tools/refresh-local-snapshot.mjs OUT_DIR EVIDENCE_FILE CORE_BASE_REV`.
  The command refuses a dirty worktree or changed compiler source and checks
  archive reproduction and pinned compiler hashes.
