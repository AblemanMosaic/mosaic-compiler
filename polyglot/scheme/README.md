# R025-style Scheme subset

This front end reads one ASCII source form:

```scheme
(define (mosaic-main)
  (let ((x 6) (y 7))
    (if (< x y) (+ (* x y) 2) 0)))
```

Bindings are sequential and immutable. A binding may refer only to earlier bindings. The
admitted expressions are decimal nonnegative literals, bound variables, two-operand `+`, `-`,
`*`, `<`, `=` and `>`, and `(if COMPARISON U64-EXPRESSION U64-EXPRESSION)`. Arithmetic and literals
wrap modulo 2^64; comparisons are unsigned. Only the selected branch runs. The function has no
arguments or effects and returns one u64 as eight little-endian output bytes. Unsupported source
is refused, including extra forms, comments, unknown variables, duplicate bindings and other
Scheme constructs. This is a language-shaped subset, not R7RS Scheme.

The source shape and modular semantics follow the retained successor R025 Scheme profile
`MOSAIC_COMP20R_SCHEME_SUBSET_V2`. `examples/r025.scm` is byte-for-byte the 78-byte source in its
`language-fixtures/comp20c/scheme.scm`, SHA-256
`578081dcf33086faa7201f8c4038a7eeef767a0966275908d46538f6abc70fe5`. The original R025
frontend targets MCCT; this implementation independently lowers a compatible, narrower subset
to Tessera. The R025 receipt and its runtime are not imported as execution evidence here.

The profile admits at most 2 MiB of ASCII source, 8192 tokens, nesting at most 64 and at most
120 Tessera locals including generated temporaries. Both frontends enforce these resource
limits. The lowering evaluates subexpressions and bindings in source order. Tessera's wrapping
`u64` arithmetic preserves the declared modular computation; conditional branches lower to
statement `if` so the unselected branch does not run.

```text
node polyglot/scheme/compile.mjs tessera polyglot/scheme/examples/r025.scm > build/scheme.hlir
node polyglot/scheme/compile.mjs run polyglot/scheme/examples/r025.scm
node tests/scheme_profile.mjs build/mosaic-compiler.exe
python tests/r025_archive_reference.py PATH_TO_R025_HANDOFF_ZIP
node tests/scheme_guile_reference.mjs
```

The native test checks the exact R025 fixture, modular boundaries, source-order bindings, both
branches, Windows/Linux execution, WebAssembly parity and refusals. The optional archive test
compares five source cases with the exact archived R025 Python frontend evaluator. That is an
independent implementation for the declared subset, not a general Scheme runtime comparison.
The pinned Guile 3.0.9 test compares seven defined sources with the Hosted route
and Linux executables built by the Node-free Native Scheme lane. It supplies
modular-u64 operators and sequential `let*` bindings for the declared profile.
