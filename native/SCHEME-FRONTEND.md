# Native Scheme bounded frontend

`scheme_frontend.hlir` is a Tessera-authored parser and lowerer for the modular-u64
expression profile in `polyglot/scheme/README.md`. It admits the one-function `define`
and `let` shape, sequential bindings, decimal values, arithmetic, unsigned comparisons
and selected-branch `if`. It preserves source order and wraps values modulo 2^64.
The current Native entry accepts ASCII source up to 2 MiB, at most 8192 tokens, at most
120 generated locals and the adapter's 64-level syntax nesting bound. It uses an
explicit emission stack for deep expressions.

For admitted source, it writes byte-identical Tessera text to
`polyglot/scheme/compile.mjs`. A leading byte `0x01` selects a compact map with entries
of `[generatedLine, sourceLine, sourceColumn]`. `build-scheme.ps1` and
`build-scheme.sh` use an existing Native compiler to build host, cross-native and
WebAssembly programs without Node, Python, GCC or a linker. The Native CLI accepts
`.scm` for build, check, run and three-target Inspect. Its test carrier compares
lowering, maps, refusals and execution on Windows, Linux and WebAssembly.

A leading byte `0x02` requests a located diagnostic on refused source. The record
contains `code`, `line` and `column`; the Node-free CLI exposes it through Explain.
Codes are 1 source size (host preflight), 2 non-ASCII, 3 token or node capacity,
4 expected syntax, 5 invalid or duplicate binding, 6 unknown name or operator,
7 expression type, 8 generated-local capacity and 9 expression depth. Normal and
map modes still halt 13 without output on these refusals.
Generated-local capacity refusals identify the expression operator whose temporary
cannot be reserved.

The retained Node adapter now enforces the same 2 MiB source budget.
Seven defined sources built by this Native lane also match pinned Guile 3.0.9
under explicit modular-u64 operators and sequential `let*` bindings on Linux.
The frontend passed 948 checks on each native host, including generated valid
and refused forms with varied ASCII whitespace, exact Tessera and line maps,
and profile resource boundaries. One Mosaic-built WebAssembly instance
also matched 399 fresh Native process requests per host, including maps,
refusals and recovery after a halt.
The admitted Scheme syntax is a bounded subset,
not general Scheme.
