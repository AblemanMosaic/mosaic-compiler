# R025-style line BASIC subset

This front end accepts one numbered BASIC program with increasing line numbers, blank lines,
numbered `REM` comments, zero or more `LET NAME = EXPR` bindings and one final `RESULT EXPR`.
Names are case insensitive. Bindings are immutable, sequential and can refer only to preceding
bindings. Expressions admit nonnegative decimal literals, bound names, binary `+`, `-`, `*` and
parentheses. Multiplication has normal precedence; arithmetic and literals wrap modulo 2^64.
The result is one u64 written as eight little-endian bytes. All other syntax is refused.

The profile is a narrower Tessera route for the R025 source contract
`MOSAIC_COMP20R_BASIC_SUBSET_V2`. The exact predecessor fixture is
`examples/r025.bas` (46 bytes, SHA-256
`8c76f97373bfb37ff1040be2d939c2876add552e648fc3a41129f69009a5f712`).
The adapter parses BASIC expressions and translates them into the Scheme adapter's modular-u64
expression IR, which lowers to Tessera. Its result was compared on five cases with the exact
archived R025 Python frontend evaluator. The original R025 target is MCCT, not Tessera.

This is distinct from Mosaic Polyglot R006's **QBASIC** view. That view describes a `FUNCTION`
with checked i32 or adapted u64 arithmetic and a different source grammar. Neither profile is
an unrestricted BASIC or QBASIC compiler. The R025 Forth profile is a modular-u64 data stack;
its COBOL profile has decimal storage and `ADD TO` mutation. Those contracts need different
source parsers, so they are not counted as direct front ends here.

The parser accounts for every line, refuses a source over 1 MiB or 8192 expression tokens,
limits expression nesting to 64, and inherits the Scheme lowerer's 120-local budget. The limits
are specific to this adapter. No external effects or parameters are admitted.

```text
node polyglot/basic/compile.mjs tessera polyglot/basic/examples/r025.bas > build/basic.hlir
node polyglot/basic/compile.mjs run polyglot/basic/examples/r025.bas
node tests/basic_profile.mjs build/mosaic-compiler.exe
python tests/r025_archive_reference.py PATH_TO_R025_HANDOFF_ZIP
```

The native suite runs on Windows and Linux and checks WebAssembly parity, exact fixture bytes,
modular boundaries and refusals. The optional archive comparison checks both this BASIC path
and the Scheme path against the archived R025 evaluator; the handoff ZIP stays outside the repo.
