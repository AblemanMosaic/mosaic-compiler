# Native production recovery for r026

This profile rebuilds the r025 compiler bytes from source on Windows x64 and Linux x64. Full constitutional derivation remains open. Ordinary compiler builds do not require MoMeCom.

## Reproduce from two clean checkouts

Use Node 22, Python 3.11 or newer and either PowerShell 7 on Windows or Bash on Linux. Use the same architecture for the operating system and Node. No npm or pip packages are required. Use the r026 source snapshot and the companion commit below. Place both folders beside each other. From the compiler root run

```sh
git -C ../mosaic-meta-compiler checkout --detach 2f8dbebd3b635c39544bd9ef7eb4914a06aec480
python3 -I -B ../mosaic-meta-compiler/verify.py
node production/reproduce.mjs ../mosaic-meta-compiler
```

On Windows use python in place of python3. For source archives skip the Git checkout step. The reproducer pins the ten runtime inputs by SHA-256 and stages only those files. It builds the native seed via the hosted WebAssembly bootstrap, verifies the seed hash and checks the native results against evidence.json. No prebuilt executable, private handoff or network access is required once the sources and prerequisites are present.

To compare the native results across hosts, bring both build/recovery-win64.json and build/recovery-linux.json into one checkout under build/ and run `node production/compare.mjs`. This compiles all 25 inputs through the hosted WebAssembly route for each host and compares the output digests with the native results. Both routes share compiler algorithms.

## Native recovery

For an existing verified compiler run `python -I -B production/check.py ../mosaic-meta-compiler SEED`. An optional final argument names a new output directory to receive the compiler and reconstructed subset. The native test checks the seed hash before running it. It builds both MMC040 decoders and VMs from the pinned SDK models, with a second instruction ordering that exchanges load_const and load_var. The SDK lives in [Mosaic Meta Compiler](https://github.com/AblemanMosaic/mosaic-meta-compiler). The seed is built locally. The first pass compares packed frames with the SDK bit oracle and the native Tessera reply reader with the SDK interpreter of results.

The second pass consumes those packed inputs again using the freshly rebuilt compiler, reader, constructor, VMs and decoders. It requires the same decoded wire, response hashes, recipe values, reconstructed files and product hashes. A new SDK lowering is unnecessary during that pass. Python supplies file handling, process orchestration and slot assembly. The first pass still requires Python rule construction and SDK generation, the two Tessera bootstrap sources and a matching native seed.

The checks refuse six malformed constructor inputs and a truncated VM reply in each edition. Separate changes exercise x64 MOV, WebAssembly value type, Calima precedence, loader size, CLI mode, constructor limit and compiler whitespace. Changed executables are compared as bytes only. The whitespace trial also has an external expected product from the earlier binary review. The native CLI compiles the Calima GCD fixture for WebAssembly on each host using the rebuilt compiler.

## Coverage and boundaries

The 51 recipes include 43 function templates, four groups of SH2 operations and four parameter lists. We verified 73 matching definitions among 1,164 in the two compiler sources, 20 native modules and two new Tessera tools. This counts both host definitions when they share a rule.

- Compiler rules cover lexical predicates, type IDs, integer widths and limits, checked and signed operator membership, selected x64 encodings, argument registers and WebAssembly value types.
- Frontend rules cover selected character classes, Calima type handling, conversion targets and operator precedence. Loader rules cover descriptor layout, bounded reads and byte consumption. CLI scripts and the loader header have selected parameter substitutions.
- The constructor checks arities for 53 SH2 forms. It consumes a structural model with literal operands, ordered operations, lexical gaps and slots. The reader handles lists and printable token strings from this recipe family. Their short and word readers also have function rules.
- The SDK machine models are lifted in memory from the first generation. Re-forming those models proves reconstruction of an existing edition. It does not derive the SDK generator itself.

The compressed model retains the residual algorithms and formatting. Even for matched templates it fixes the tree shape and placement of tokens. Most of the parser, type checker, and emitters, the remaining frontend logic, shell and C glue, SDK lowering and Python orchestration still require authored inputs. The number of retained release files does not measure semantic coverage. No formal class decision for this production path follows from the earlier binary and distribution findings.

For an intentional model migration only, run python -B production/project.py ../mosaic-meta-compiler SEED, then python -B production/capture.py. This imports original syntax and checks the template matches. Normal recovery reads model.gz directly. Reassess any model change independently before replacing the baseline. The evidence file records SHA-256 of production inputs and grouped results. Each machine row lists decoder, VM and the digest of ordered recipe-name to frame and reply hash pairs.

In r027 the model was captured again because `tools/mosaic.mjs` gained the `armv7-linux` target. That file's entry is the only one of the 29 that changed, and the `sources` digest is the only result that changed, to the same value on both hosts. The ARMv7 files (`source/armv7-*`) are generated or assembled by `tools/make-armv7.mjs` and are outside this model.

In r029 it was captured again in the same way, when `tools/mosaic.mjs` gained `riscv32-linux`. The RISC-V files (`source/riscv32-*`) are outside this model too.

In r030 it was captured again for the `arm64-android` target in `tools/mosaic.mjs`. The ARM64 files (`source/arm64-*`) are outside this model.

In r031 it was captured again for the `xtensa-linux` target in `tools/mosaic.mjs`. The Xtensa files (`source/xtensa-*`) are outside this model.

In r032 it was captured again for the `esp32` target in `tools/mosaic.mjs`. The ESP32 files (`source/esp32-*`) are outside this model.

In r033 it was captured again for the `arm64-linux` target in `tools/mosaic.mjs`.

In r034 it was captured again because `production/capture.py` leaves out two new files, `source/softfloat-backend.hlir` and `source/f64-library.hlir`; the sources in the model are those of r033.

In r035 it was captured again for the `arm64-macos` target in `tools/mosaic.mjs`.

In r036 it was captured again for the `pico2` target in `tools/mosaic.mjs`.

In r037 it was captured again for the `arm64-windows` target in `tools/mosaic.mjs`.

In r038 it was captured again for the `riscv64-linux` target in `tools/mosaic.mjs`. The files of that target (`source/riscv64-*`) are outside this model.

In r039 it was captured again for the checks of Windows results in `source/win64-growable-compiler-v1.hlir`, which has three new functions (1,145 definitions, the same 73 matches). The Windows pins in `edge.py`, `project.py`, `check.py` and `evidence.json` changed with it: each of those five binaries differs from the one before in the five bytes that `tests/win64_before.mjs` lists, apart from the compiler itself, whose source changed. On Linux only the `sources` and `products` digests changed, which cover that source.

In r040 it was captured again for the `mxw2` command in `tools/mosaic.mjs`. The emitter (`source/esp32-mxw2.hlir`) is outside this model.

In r041 it was captured again for the message number in `source/win64-growable-compiler-v1.hlir`; the Windows pins in `edge.py` and `check.py` changed with it.

In r044 it was captured again for the Calima front end and its refusal locator in `native/`. It has 28 files, because `native/calima_diagnostic_lines.hlir` is gone, and the table of forms in `laws.json` has two more rows, `define` and `for`, and `bytes` with several strings, which the locator uses.

In r045 it was captured again for the Calima front end in `native/`, which now reads whole files. The laws are those of r044.

In r046 it was captured again for the `arm64-object` target in `tools/mosaic.mjs`.

This path does not change host selection. To roll back, continue using the admitted r025 paths. No registration, deployment, publication or new execution permission is implied.
