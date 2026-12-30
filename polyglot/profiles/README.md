# Checked-integer source profiles

`core.cjs` is the retained `src/core.js` from `Mosaic-Polyglot-R018.zip`, SHA-256
`4d492cd06b7a784533ca5ad80180afe0d2cfebd741193fc503be0fdba980a166`. The R006 release
receipt in that archive records 415/415 checks for the Polyglot release and names eight editable
views plus conditionally editable Haskell. The file is preserved verbatim so its admission and
projection rules can be compared with that receipt. Its `blake3.js` dependency is likewise
preserved verbatim, SHA-256 `c237f74a5966b6d1dd2057752e6e72e904148f4b153db7a778a617eff67bd89f`.

`compile.mjs` adds a direct route from the admitted Go, Python, Rust and Haskell source views to
this compiler: source -> Polyglot canonical checked-integer program -> canonical Calima ->
Tessera. It checks canonical identity across the Polyglot projection before invoking this
repository's Calima front end. The result is a standalone Tessera module, compilable on Windows
x64, Linux x64 and WebAssembly. These are source fragments with Mosaic profile markers and
helpers, not unrestricted implementations of the four languages. Haskell admits only the pure,
total, strict forms defined by the retained profile; mutable loops are refused. The adapter also
refuses a program whose conservative worst-case semantic charge count exceeds 100,000, since
Polyglot's evaluator and Tessera use different fuel units. This keeps Polyglot global-fuel
exhaustion outside the admitted translated subset.

```text
node polyglot/profiles/compile.mjs tessera Go FILE.go > FILE.hlir
node polyglot/profiles/compile.mjs run Python FILE.py 21
node polyglot/profiles/compile.mjs semantic Haskell FILE.hs
node polyglot/profiles/compile.mjs run Rust polyglot/profiles/examples/scale.rs 21
node polyglot/profiles/compile.mjs views Go polyglot/profiles/examples/scale.go
```

The `run` command uses the WebAssembly target and prints a decimal result or `halt N`. For native
execution, pass the generated `.hlir` to `tools/mosaic.mjs`. The release qualification is
`node tests/language_profiles.mjs NATIVE_COMPILER`; it compares admitted and refused sources,
generated target bytes and results. `node tests/profile_references.mjs --compiler NATIVE_COMPILER`
requires Go, Python and Rust and compares every defined-input case with the original toolchain,
Mosaic native and Mosaic WebAssembly. These checks do not turn an adapted Mosaic profile into
stock-language support.

## Native profile files

The Node-free C, Go, Python, Rust and Haskell file readers accept the canonical
projection with or without one final LF. The LF counts toward the 4,096-byte
file limit. A second LF, CRLF or trailing space is not a valid terminator.
The raw Tessera frontends still consume canonical bytes without a final LF.
The examples under `examples/` can be passed directly to the Native CLI.

## Shared semantic check

Use `views` or the exported `inspectProfile(source, language)` to see the
canonical checked-integer program, its BLAKE3 semantic ID, Calima and HLIR
projections, and the executable Tessera module in one JSON record. The
inspector reparses both projections and requires the same canonical program.
The HLIR view is a scalar function with requirements and effects. Tessera
includes the entry wrapper and byte streams. A semantic ID covers the
canonical program only. Keep original source and target hashes for diagnostics,
source maps and builds.

The inspector handles the retained Calima, Python, QBASIC, HLIR, C, Go, Rust,
Lisp and conditional Haskell scalar views under the shared step bound.
Inspection leaves normal build and run admission unchanged. General Tessera,
multi-function Calima, floating point, arrays and whole-project MCIR are
outside this scalar model.

Run `node tests/polyglot_semantic_bridge.mjs` after building the Native
compiler. The test checks every editable view of each sample, compares
Native C, Go, Python, Rust and Haskell projections with Calima, then builds
each agreed module once per target and checks host and WebAssembly execution.
The IDE checkout is optional.

`node tests/profile_native_admission.mjs` also exercises 500 generated
programs through the scalar HLIR view. Each admitted source view must parse
to the same canonical program and its Native frontend must emit the exact
Calima projection. The test then lowers those bytes once per program and
mode. C uses plain Calima. Go, Rust, Python and restricted Haskell share the
step-checked mode. This takes 1,000 Native Calima requests for 2,189 source
views. Each edited input, diagnostic and source map is still checked against
its own source.

For the independent IDE lowering, append
`--r027 PATH_TO_R027/native/frontend.hlir`. The test verifies the original
source SHA-256 `0a4b8a8593add1b8f6ec875c1043809acea72240445e06824efe7ed38a332eb6`
and adds `(depth 32)` in memory for this compiler's recursion check.
Mosaic compiles the adapted frontend locally. The test compares canonical
JSON and reparsed projections, then checks the IDE module's result or refusal,
step count and iterations against the evaluator. The Calima wrapper returns
one word or halts. The IDE wrapper returns a 32-byte result record. Each
wrapper must agree byte for byte between its own host and WebAssembly runs.
The same command also reads the adjacent `labs.hlir` (SHA-256
`a01e591b182a98413da20a3e00c718380b8bb1c6b8e31d02a9bf9d5e98330826`)
with the same in-memory depth declaration. It checks one named module
and a one-literal edit across all nine views. The fixture maps its three
stages to three Calima locals and calls the Native multi-function composer.
It checks the IDE's four-byte input and 40-byte result against Calima's
eight-byte input and return or halt. This explicit mapping covers just
that graph. Both optional checks cover inputs within the adapted depth bound.
