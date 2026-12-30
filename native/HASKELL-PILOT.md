# Native restricted Haskell profile pilot

`native/haskell_profile_frontend.hlir` is a Tessera-authored first stage for a
bounded part of the retained Mosaic Polyglot Haskell view. It lowers that view's
canonical checked-integer source to exact Calima text. Native Calima then lowers
to Tessera, and the existing Native compiler builds Windows, Linux or WebAssembly
output. Node and GHC are qualification references, not build dependencies.
The [shared Native step check](CALIMA-PILOT.md#checked-integer-profile-mode)
also runs on this loop-free profile.

The admitted spelling is the retained profile's LF-separated, strict evaluation
projection with one function, zero to twelve parameters of homogeneous `Int32` or
`Word64` type, up to sixteen requirement comments, `effects none`, up to thirty-two
strict scalar `let` bindings, bounded checked arithmetic expressions and nested
total `if` expressions with returning arms. Numeric atoms require parentheses;
names are bare. Boolean literals use `True` and `False`. The stage refuses
`true` and `false` operands at the start of the word and preserves longer
identifiers such as `true_value` and `false1`. It accepts at most 4,096
input bytes and emits at most 65,536 Calima bytes. Parentheses around a
numeric atom count toward the 48-level expression limit. A direct numeric
atom in `mosaic_neg` loses the operation when Calima reparses it. The
stage refuses it at the atom's opening parenthesis. Write a signed atom
such as `(-1)` directly. Native Calima supplies further
grammar, type and resource checks. This is a bounded pilot, not general Haskell
or the complete retained Haskell profile. Imperative samples have no editable
Haskell projection. Its CLI Inspect has original-Haskell line anchors for
the admitted source units. Generated wrapper instructions report source line
zero. Explain maps downstream Calima refusals to the original header,
requirement, effects or local line, or to a single expression-body line. An
unknown name retains its original column when ordered occurrences of that name
match across the source unit and generated Calima, including repeated names in
the single-line body and its multi-line generated branch. An out-of-range
`Int32` or `Word64` decimal literal retains its original column, including a
leading minus, when ordered token counts match across the source expression
and its complete generated branch. The shared Tessera mapper in
`profile_origin.hlir` also handles repeated literals. The Tessera diagnostic
generated from the first-stage grammar locates code-13 refusals from the bounded
Haskell profile stage at the original source line and column. The admitted
Haskell body occupies one source line, although its generated Calima branches
can span many lines. An unknown name in a final branch return without LF now
retains its original-source column. Other downstream fault columns,
non-13 stage failures and statement ranges remain open. Inspect also supports
[direct expression spans](../LANGUAGE-COVERAGE.md#native-profile-expression-spans).

Windows: `native/build-haskell.ps1 -Source FILE.hs -Output OUT.exe`.
Ubuntu: `bash native/build-haskell.sh FILE.hs OUT`.
The scripts also support check, Calima and Tessera lowering, WebAssembly and
cross-target builds. They need an already built Native compiler and invoke
neither Node nor GHC. The Native CLI accepts `.hs` for build, check, host run
and Inspect on all three targets. Inspect composes the Calima byte map with
the admitted Haskell source layout. Explain supports the bounded mapping above.

`tests/haskell_native_frontend.mjs` checks exact lowering, defined-input native
products and refusals for the six editable retained samples, plus maximum
parameter, local and requirement counts, a fifteen-level total branch case and
48 nested checked helpers. Both stages independently refuse 49 levels.
The original Haskell diagnostic points at the first child beyond the limit
in arithmetic, comparison and Boolean expressions. The frontend passed 234
checks on Windows and 236 on Ubuntu with pinned GHC 9.4.7. The Ubuntu run
compares 24 defined inputs with GHC, the evaluator, the Hosted route and the
Native executable built from the actual two-stage output. These include a
3,131-byte Haskell source that expands to 26,241 Calima bytes across 408 lines.
`tests/native_haskell_pipeline.mjs` adds 94 Node-free build, check, run,
cross-target, CLI, original-source Inspect and bounded Explain checks per host.
`tests/haskell_native_admission.mjs` compares four deterministic seeds of
3,600 edits each with retained canonical admission and exact Calima lowering.
All 14,400 edits, including 195 canonical sources, matched on both hosts.
In the shared generated-profile seed, all 189 editable Haskell projections
admit and lower exactly; 311 carry the retained restriction notice.
The focused tests are in the CI suite lists;
the separate reference job builds Native and runs the pinned GHC comparison.
GitHub CI awaits publication of this local branch.

`tests/haskell_native_diagnostic.mjs` adds 3,716 focused checks per host for
the profile-stage diagnostic, including native/WebAssembly exact source
locations at eleven refusals and 3,600 deterministic replacements, insertions
and deletions compared with the primary stage's accept/refuse result. It is
included in both CI suite lists.
