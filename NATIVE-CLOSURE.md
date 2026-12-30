# Native qualification for r025

Mosaic can rebuild an existing compiler from the checked-in Tessera sources.
Starting with source alone uses the independent JavaScript and WebAssembly
seed. See [compiler engines](README.md#compiler-engines) for both workflows.

## What the release checks

| Area | What is checked | Limit |
|---|---|---|
| Bootstrap | Both host compilers rebuild themselves byte for byte. The Windows build is compared across hosts. | A fresh source-only bootstrap needs Node. |
| Native CLI | PowerShell and Bash drive build, check, run, inspect and explain. Build and inspect use Windows, Linux and WebAssembly writers. | Run executes a host program. The Node CLI has a separate adapter path. |
| Calima | The admitted grammar is compared with the reference frontend for Tessera bytes, execution, refusals and locations. | The [Native subset](native/CALIMA-PILOT.md) has narrower coverage than the [Calima language](calima/README.md). |
| Nine additional source profiles | The [profile matrix](LANGUAGE-COVERAGE.md) lists exact dialects, mappings and comparison runtimes. | C, Go, Python, Rust and Haskell still have admission and diagnostic gaps. No profile implies support for an entire language. |
| Portable effects | The [counter tests](WINDOW-ABI.md#portable-window-qualification) check input, drawing, close and failure handling on private Win32 and X11 displays and in WebAssembly replay. | Wayland-only displays and broader text composition are outside the tested surface. |
| Execution trust | The [ordinary corpus](SECURITY.md#ordinary-module-checks) compares results, halts, fuel, calls and arena contents. The CLI also checks trusted binding requests. | The loader does not track arbitrary computed addresses. [Raw machine code requires trust](SECURITY.md#trusted-native-body-execution). |

## Reproduce the checks

Run from the repository root. Build the current host compiler before
running individual suites. Full and GCC-free Windows qualifications use
the same output paths and should run sequentially or in separate copies.

| Purpose | Command |
|---|---|
| Bootstrap and verify the host compiler | `node tools/build-native.mjs` |
| Rebuild without the seed on Windows | `powershell -File native/check-fixedpoint.ps1` |
| Rebuild without the seed on Linux | `bash native/check-fixedpoint.sh` |
| Windows release qualification | `python -B qualify.py` and `python -B qualify.py --no-gcc` |
| Ubuntu ordinary corpus | `python3 -B qualify.py --ordinary` |
| Host suite list | `node tools/ci.mjs suites windows` or `node tools/ci.mjs suites linux` |
| Calima admission and source positions | `node tools/calima-admission-differential.mjs` and `node tools/calima-diagnostic-differential.mjs` |
| Multi-function capacity and original call locations | `node tests/calima_multi_capacity.mjs --ceiling` and `node tests/calima_multi_call_type_diagnostic.mjs` |
| Five checked-integer profiles | `node tests/profile_native_admission.mjs` and `node tests/profile_native_limits.mjs` |
| Source locations and expression ranges | `node tests/profile_origin_diagnostic.mjs` and `node tests/profile_origin_spans.mjs` |
| Ordinary modules and binding guard | `node tests/native_runtime_contract.mjs` and `node tests/native_trust_guard.mjs` |
| Window behavior | `node tests/window_contract.mjs` on each host |

The [workflow](.github/workflows/ci.yml) lists the remaining Linux kit,
language references, platform checks and compiler hash comparison.
The [qualification summary](README.md#qualification) distinguishes local
results from results produced on GitHub.

## Reading the evidence

A profile check compares the actual source with the retained parser and
its canonical projection. Identical Calima inputs can share a lowering
within the same mode. Each original input still needs its own admission
decision and source map. The [shared semantic check](polyglot/profiles/README.md#shared-semantic-check)
also reparses scalar HLIR and compares the program before execution.

The compiler emits direct expression locations for the admitted Calima
forms and five checked-integer views. Some generated wrappers have no
source range. A statement location can cover an ambiguous token.
Some multi-function preflight errors have unknown coordinates.
The remaining work is tracked in the [roadmap](ROADMAP.md#next).

Treat a result as evidence for the source and test inputs it actually
covered. Rerun affected comparisons when those inputs change. The release
checks establish bounded behavior on the [tested hosts](SUPPORTED-HOSTS.md).
They do not establish full language parity or safety of arbitrary native code.
