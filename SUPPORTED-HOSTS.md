# Tested hosts and stack budgets

The Core v1 conformance suite and `tests/stack_budget.mjs` make the supported
surface measurable. This table reports observed results for the fixed sources,
not a proof about every program or every WebAssembly engine. It covers x64
only; [TARGETS.md](TARGETS.md) has the other targets.

| Target | Measured host | Core v1 | Fixed stack probes | Varied-environment rebuild |
|---|---|---|---|---|
| Windows x64 PE | Windows build 10.0.26300.10251, Node 22.16.0 | 7 source cases, 4 native/WebAssembly runs pass | 3 sources halt 32 with the PE stack reserve set to 2 MiB; their WebAssembly runs halt 32 with V8 `--stack-size=1024` | two source paths and two environment sets give identical Windows compiler, Linux compiler and Core WebAssembly hashes |
| Linux x64 ELF | Ubuntu 24.04.4 under WSL, Node 18.19.1 | 7 source cases, 4 native/WebAssembly runs pass | the same 3 sources halt 32 with `RLIMIT_STACK` set to 2 MiB; their WebAssembly runs halt 32 with V8 `--stack-size=1024` | the same two variants give the same three hashes as Windows |

The Core probe declares 131,072 cells, including 131,070 arena records. Its
`core_near` variant adds 92 assignments in each recursive function, passes the
512 KiB call-frame estimate, and is refused by the profile checker with one
more assignment. The raw `sh2` probe declares 3,600,000 cells and reaches the
500-call bound. All three sources stop with halt 32 before a deeper call.
The Windows Core probe overflowed a deliberately reduced **1 MiB** PE stack;
it passed with 2 MiB. Do not infer a 1 MiB host requirement from the 512 KiB
call-frame estimate: declared storage and runtime overhead are separate.

The generated Windows PE currently declares a 1 TiB virtual stack reserve,
committed on demand. The probe changes only that header field in a temporary
copy under `build/` to test a 2 MiB reserve. It does not alter compiler output.
The Linux probe starts the native program with a 2 MiB process stack limit.
`--stack-size=1024` sets V8's stack flag; it is not a universal WebAssembly
stack guarantee. Other engines, embedded hosts and constrained address spaces
require their own qualification.

The r025 CI workflow also schedules these fixed cases on
`windows-2022` and `ubuntu-22.04` to test distinct hosted runner images.
Those results become evidence only when that workflow passes; the local table above
does not prestate their outcome.

The CLI accepts `--pe-stack-mib N` for an explicit Windows PE build or run. The option changes
only the `SizeOfStackReserve` header field and leaves default compiler bytes unchanged.
`tests/pe_stack.mjs` checks that a selected 2 MiB reserve preserves program code and behavior
for a fixed program on Windows. The fixed stack-budget probes above use the same reserve;
other programs must be measured against their own declared storage and call paths.

The Node-hosted compiler allows 655,360 input bytes and 1,507,328 output
bytes. `tests/hosted_headroom.mjs` measures the space remaining for the
current compiler and its fine map. It also adds a 65,536-byte trailing
comment and checks that the compiler program bytes stay identical.

The CLI's Native engine uses an existing host executable, while Hosted uses the source-only
JavaScript/WebAssembly bootstrap. `node tools/build-native.mjs` produces a native compiler and
checks its byte-identical self-rebuild on the current Windows or Linux host. `--engine compare`
checks program bytes, refusal categories and available offsets against Hosted. The current
Linux compiler writes a refusal's byte offset in a 16-byte `MCDIAG01` stderr frame because process
status carries only the category. Early runtime failures and older Linux binaries may not
provide that frame. The Node CLI (`tools/mosaic.mjs`) uses the JavaScript
WebAssembly source map after checking exact native program bytes. The
Node-free scripts (`native/mosaic.ps1` and `native/mosaic.sh`) request
WebAssembly ranges directly from the compiler with `(target mapw2)`.

`node tools/repro-check.mjs` copies the source tree into a short and a longer
path, then builds with different `TZ`, `LANG`, `LC_ALL` and `SOURCE_DATE_EPOCH`
values. Compare the SHA-256 results for both executables and the Core
WebAssembly fixture across all four builds. The checks cover these
environment variations on the measured hosts.

Run the fixed checks from the repository root:

```text
node conformance/core-v1/run.mjs NATIVE_COMPILER
node tests/stack_budget.mjs NATIVE_COMPILER
node tools/repro-check.mjs
node tests/hosted_headroom.mjs
```

For comparisons on additional machines, use the artifacts from the
[CI run](https://github.com/AblemanMosaic/mosaic-compiler/actions/workflows/ci.yml)
for the exact revision being reviewed.
