# Native restricted Python profile pilot

`native/python_profile_frontend.hlir` is a Tessera-authored first stage for a bounded
part of the retained Mosaic Polyglot Python view. It rewrites the profile's canonical
`def`, `I32` and `U64` annotations, Mosaic requirement and effect comments, typed
locals, Python `True` and `False` tokens, and bounded `while` spelling to canonical Calima. The Native Calima frontend
then lowers to Tessera, and the existing Native compiler builds Windows, Linux or
WebAssembly output. Node is a qualification reference, not a build step for this route.
The [shared Native step check](CALIMA-PILOT.md#checked-integer-profile-mode)
refuses programs over 100,000 worst-case semantic steps before code generation.

The admitted spelling is the retained profile's LF-separated projection with one
function, zero to twelve parameters, `I32` or `U64` scalar values, Mosaic requirement
and `effects none` comments, typed locals, assignments, bounded loops, final
branches and a return. The signature uses `def name(x: I32, y: I32) -> I32:`
or the corresponding `U64` spelling. The empty list is `()`. Each annotation
requires the space after the colon, including on unused parameters. The
frontend checks declaration names and types before emitting Calima. Calima
checks that the integer widths agree. The expression parser checks
requirements, local values, assignments, conditions and returns. Each binary
operator needs one pair of parentheses, as in `((x + 1) * y)`. A negative
literal is written `-1`, a negated variable `(-x)`. Calls use
`quotient(x, y)` or `remainder(x, y)`. The parser allows 48 nested operations.
Canonical operator and comma spacing is required, with no trailing spaces.
Loop limits use one to five decimal digits without leading zeros. A nondigit
is located in Python. Calima checks the numeric range from 1 through 10,000.
The stage refuses bytes outside printable ASCII except LF, with the
original byte position. The file reader permits one final LF. The stage accepts
at most 4,096 input bytes, indentation up to 64 spaces, and emits at
most 8,192 Calima bytes. The Native Calima stage supplies further grammar, type and
resource checks. The Native CLI offers original-Python line and column anchors
for admitted source units. Generated wrappers report source line zero. A
Tessera diagnostic companion generated from the primary Python stage records
the first code-13 refusal at its original source position. Explain also locates
downstream unknown-name refusals, mixed `I32`
and `U64` annotations at the original name, and out-of-range loop limits at
the original `# @mosaic limit` number. The Tessera mapper in
`profile_origin.hlir` matches whole names and signed decimal tokens in order
when their occurrence counts agree. This preserves original columns even
after a rewritten `True` or `False`. Comparison operators also match by
occurrence. An arithmetic type error can point to the unique direct
Boolean operand. Other punctuation requires a matching prefix.
An unmatched token falls back to the first nonspace column of its source
unit. Unmapped generated rows use zero coordinates. Inspect also supports
[direct expression spans](../LANGUAGE-COVERAGE.md#native-profile-expression-spans).
The wider Python profile remains Hybrid. Check admission through the composed pipeline.

Windows: `native/build-python.ps1 -Source FILE.py -Output OUT.exe`.
Ubuntu: `bash native/build-python.sh FILE.py OUT`.
The scripts also support check, Calima and Tessera lowering, WebAssembly and cross-target builds.
They require an already built Native compiler, and do not invoke Node or Python.
The Native Python stage preserves one source line per Calima line. The Node-free
CLI composes that line layout with the Calima byte map and anchors statement
rows at the original line start. It accepts admitted `.py` files for build,
check, host run and Inspect on all three targets. Explain reports bounded
locations for the cases above.

`tests/python_native_frontend.mjs` compares the nine retained samples and
deeply nested control cases with canonical Calima and Tessera, runs native
products on defined inputs against both the retained evaluator and a
separate Python interpreter, and checks stage refusals including indentation
beyond 64 spaces on Windows and Ubuntu. A 133-line program exercises the
4,096-byte input bound without the former 128-line cap. A Boolean control case
checks `True` and `False` conversion, an identifier boundary and malformed
header spacing and noncanonical layout and expression punctuation. Canonical
negation of `quotient` and `remainder` calls matches CPython on signed inputs.
It passes 398 checks
per host. `tests/native_python_pipeline.mjs` adds 227 Node-free build, check,
run, cross-target, CLI, Inspect and bounded Explain checks per host, including
original-Python line anchors for that program and the Boolean control case.
`tests/python_native_admission.mjs` compares four deterministic seeds of 3,600
edits each with retained canonical admission and exact Calima lowering. All
14,400 edits, including 906 canonical sources, matched on Windows and Ubuntu.
`tests/python_native_diagnostic.mjs` compares the generated companion against
the primary stage over those 14,400 edits and 10,000 arbitrary bounded inputs,
plus native/WebAssembly records for nineteen fixed cases. It passed 168,575 checks
per host. Explain now runs the stage once and invokes the companion only after
a code-13 refusal; it no longer searches by rebuilding source prefixes.
The shared generated-profile seed admits all 500 retained Python projections.
These seeds do not establish the wider profile. All four tests are in the CI suite
lists. Clean `9861a60` copies passed 36/36 Windows and 45/45 Ubuntu suite
lists. The preceding `7b52fce` tree passed the same suite totals.
The local Ubuntu run used Node 18.19.1; CI on Node 22 awaits publication.
