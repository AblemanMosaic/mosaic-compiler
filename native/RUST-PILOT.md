# Native restricted Rust profile pilot

`native/rust_profile_frontend.hlir` is a Tessera-authored first stage for a bounded
part of the retained Mosaic Polyglot Rust view. It lowers that view's canonical
checked-integer source to exact Calima text. Native Calima then lowers to Tessera,
and the existing Native compiler builds Windows, Linux or WebAssembly output.
Node and `rustc` are qualification references, not build dependencies for this route.
The [shared Native step check](CALIMA-PILOT.md#checked-integer-profile-mode)
refuses programs over 100,000 worst-case semantic steps before code generation.

The admitted spelling is the retained profile's LF-separated single-function
projection with `i32` or `u64` values, `// @mosaic checked-integer.v0.1`,
zero to twelve same-width parameters, up to 16 `mosaic_require` declarations,
`// effects: none`,
`let mut` scalar locals (up to 32), assignments, bounded `while` loops, and nested
`if`/`else` and return statements. The block parser permits up to 16 control
levels, 512 assignments and 128 loops. Checked arithmetic helpers including
remainder, comparisons, Boolean combinations and Boolean equality share a
48-level expression limit. Each operator on a path to a leaf consumes one
level. A direct literal in `mosaic_neg` loses the operation when Calima
reparses it, so the stage refuses it at the operand. Write a signed literal
directly. The stage accepts at most 4,096 input bytes
and emits at most 8,192 Calima bytes. Native Calima supplies further grammar,
type and resource checks. This is a bounded pilot, not general Rust or the complete retained Rust
profile. The CLI has line-level original-Rust Inspect anchors for admitted source
units. Generated wrappers report source line zero. Explain maps downstream
Calima refusals by source-unit order, retaining an exact column through a
matching source prefix or for an ordered code-6 name or code-5 decimal integer
literal when source and generated occurrence counts agree on the mapped original
line. Other cases retain the line's first column. A generated Tessera
diagnostic companion locates the first code-13 Rust-stage refusal at an
original-source line and column. Other
stage categories remain open. Inspect also supports
[direct expression spans](../LANGUAGE-COVERAGE.md#native-profile-expression-spans).

Windows: `native/build-rust.ps1 -Source FILE.rs -Output OUT.exe`.
Ubuntu: `bash native/build-rust.sh FILE.rs OUT`.
The scripts also support check, Calima and Tessera lowering, WebAssembly and cross-target
builds. They need an already built Native compiler and invoke neither Node nor
`rustc`. The Native CLI accepts `.rs` for build, check, host run, Inspect and
Explain. Inspect matches semantic source roles in generated Calima to canonical
Rust lines on all three targets.

`tests/rust_native_frontend.mjs` compares nine retained projections with canonical
Calima, checks defined-input products against both the retained evaluator and
an independent `rustc` build, and tests stage refusals on Windows and Ubuntu. It
passes 253 checks per host, including noncanonical signed-atom refusals and
a 48-level checked-negation product matched with rustc on defined input.
`tests/profile_native_admission.mjs` adds a shared five-profile
two-stage differential per host over canonical bases, 3,600 edits per route,
and 500 generated retained-accepted programs. All 500 lower exactly on C,
Rust, Go and Python; all 189 editable Haskell projections do likewise.
The first stage counts enclosing Boolean operators and the comparison
toward the 48-level expression limit. It uses an explicit stack for helpers.
The diagnostic companion points at the first operand beyond the limit.
The admission test also checks the Calima refusal independently.
`tests/c_rust_native_diagnostic.mjs` checks exact code-13 positions on native
and WebAssembly, plus 3,600 edited admission decisions and 10,000 arbitrary
bounded inputs per language on WebAssembly per host.
`tests/native_rust_pipeline.mjs` adds 70
Node-free build, check, run, cross-target, CLI and original-source Inspect
checks per host, including deep cross-target and WebAssembly bytes. These tests are in the CI
suite lists; GitHub CI awaits publication of this local branch.
