# Native checked-integer Go expression pilot

`native/go_expr_frontend.hlir` is a Tessera-authored first stage for a narrow part of the
retained Mosaic Polyglot Go view. An existing Native compiler builds the stage, which reads
Go profile source and writes canonical Calima. The Native Calima frontend then writes Tessera;
the Native compiler writes the final Windows, Linux or WebAssembly program. Node and Go are
independent qualification references, not build steps for this admitted route.

The pilot admits exactly one `func` with the `// @mosaic checked-integer.v0.1` marker,
zero to twelve parameters, one `int32` or `uint64` width throughout, up to sixteen
requirements with up to 48 levels of Boolean conditions,
`// effects: none`, up to thirty-two scalar local initializers, and recursively nested
`if`/`else`, bounded loops, assignments and returns. Branch and loop conditions
have the same depth bound. A left-associated chain admits 48 comparisons.
A balanced tree of 256 comparisons also lowers exactly within this depth and
the file limit. Control nesting is capped at sixteen statement
indentation levels.
Comparison operands and value expressions may be names, literals, or nested
`mosaic_add`, `mosaic_sub`, `mosaic_mul`, `mosaic_div`, `mosaic_mod` and
`mosaic_neg` calls. A direct literal in `mosaic_neg` loses the operation
when Calima reparses it, so the stage refuses it at the operand. Write
a signed literal directly. Conditions also admit canonical Boolean literals and
`!` negation, grouped combinations and equality of Boolean conditions.
The Boolean and arithmetic parsers use explicit stacks. Both count enclosing
operators and the comparison toward the same 48-level expression limit.
The diagnostic companion points at the first operand beyond that limit.
The tested combination of
fifteen nested `if`/`else` levels and 48 helpers lowers through both Native
stages, matches retained Tessera, and executes on both hosts. An added 49th
helper is refused with its original Go source location.
Bounded `for (A OP B)` loops, each with an explicit
`// @mosaic limit N` from 1 to 10,000, lower to bounded Calima
`while`. Loop fuel exhaustion remains a checked halt.
The [shared Native step check](CALIMA-PILOT.md#checked-integer-profile-mode)
refuses programs over 100,000 worst-case semantic steps before code generation.
The accepted line spelling and spacing match the retained Polyglot projection. Other
checked-integer Go constructs outside this canonical subset
remain on the Hybrid route. The CLI provides line-level original-Go Inspect
anchors for admitted source units; generated wrappers report source line zero.
The generated Tessera diagnostic companion reports original-source line and
column for bounded code-13 Go-stage refusals. Other stage categories remain open.
Input is capped at 4,096 bytes and the stage emits at most 8,192 Calima bytes.
The pilot expects the retained projection's LF line endings and
spacing; CRLF and arbitrary Go formatting are outside its admission contract.
The statement counters allow up to 512 statements per block, 512 assignments and
128 loops; the canonical 4,096-byte source bound is tighter for the latter two.

`native/build-go.ps1` and `native/build-go.sh` compose the two Native frontends and
compiler. They support a host build, cross-target builds, WebAssembly, check,
Calima and Tessera lowering without Node, Python or Go.
The Node-free Native CLI (`native/mosaic.ps1` and `native/mosaic.sh`) also accepts admitted
`.go` files for build, check, host run, Inspect and Explain. Inspect composes
the Calima byte map with canonical Go source units on all three targets.
Explain maps downstream Calima refusals by source-unit order. It retains an
exact column when the generated prefix through that column matches Go, or for
a code-6 name or code-5 decimal integer literal whose ordered occurrence
matches the mapped original source line and whose occurrence counts agree.
Other cases report the original source unit's first column. Go-stage
refusals use the generated companion for code-13 original-source locations.
Inspect also supports [direct expression spans](../LANGUAGE-COVERAGE.md#native-profile-expression-spans).

`tests/go_native_expr_pilot.mjs` checks exact canonical Calima and Tessera output against
the retained Polyglot route, Native and WebAssembly stage parity, defined-input
native executions and a fuel halt against the retained evaluator, profile refusals,
combined Boolean/arithmetic depth, admitted deep control and depth
refusals, including execution of the combined deep-control and 48-helper
expression and refusal of 49 helpers. It passes 712 checks on each of Windows
and Ubuntu WSL.
`tests/go_native_diagnostic.mjs` passes 80,112 focused checks per host, including
native/WebAssembly agreement on located faults, a deep accepted control
case, combined deep-control admission and an exact 49-helper refusal location,
20,000 edited admission decisions, 10,000 arbitrary bounded inputs and
10,000 malformed canonical prefixes.
The shared `tests/profile_native_admission.mjs` also compares the complete
Native-to-Calima path against nine retained canonical Go projections and
3,600 deterministic source edits per host, plus 500 generated retained-accepted
programs per route, including 500 Python and 189 editable Haskell projections.
`tests/native_go_pipeline.mjs` adds
587 checks per host
for the Node-free build scripts, CLI, a nested-loop execution and
original-source Inspect. The 12-parameter, 32-local, 300-assignment and 40-loop cases match retained
Calima and Tessera, execute to the retained evaluator's result, and retain
original-Go Inspect anchors on both hosts. Their 13th-parameter and 33rd-local
refusals are source-located. `tests/go_native_capacity_reference.mjs` compares
these four capacity programs and four Boolean-equality cases with stock Go
1.27.5, Native Mosaic, WebAssembly and the retained evaluator. All 74 checks
passed on each host. These tests are in the local CI workflow. This pilot is not a
complete Native route for the advertised checked-integer Go profile.
