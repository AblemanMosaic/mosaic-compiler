# Native Calima front end

It reads the whole [Calima language](../calima/README.md): in every comparison made it accepts the
same files as the reference front end, writes the same Tessera and places every refusal at the same
line and column. Two limits are its own: a source has at most 65,536 bytes, and the Tessera
of a file with several functions at most 262,144. [Where a source is refused](#where-a-source-is-refused)
has the comparison. The files still carry the name `pilot` from the time when the front end read
only part of the language, and parts of this page describe the forms in the order they were added.

## Checked-integer profile mode

Go, Python, Rust and restricted Haskell use the retained Polyglot bound of
100,000 worst-case semantic steps. The Native scripts select byte 8 for
their single-function Calima lowering. After validation, the Tessera frontend
counts requirements, initializers and statements on the parsed tree. A branch
uses its more expensive arm. A loop with limit N charges one statement, N + 1
tests and N bodies. Subtotals saturate at 100,001 to bound nested products.
This check is separate from execution fuel. Direct Calima and the separate
C profile keep their own contracts.

Over-budget lowering halts with code 14 and emits no program. Explain retries
with byte 11 to locate the first top-level statement that crosses the bound.
The CLI reports resource code 7 on the original profile line. The first-stage
Calima text export alone does not certify admission. The file wrappers reject
reserved mode bytes at the start of ordinary Calima source.

`node tests/native_profile_steps.mjs` compares Mosaic-built host and WebAssembly
frontends with the retained adapter at 100,000 and 100,001 steps, in branches
and nested loops, and checks CLI refusals in all five modes.

## Calima source

The Windows scripts call Mosaic and the frontend with hidden processes
and binary pipes through `compiler-stage.ps1`. The compiler builds
`calima_pilot.hlir`, the frontend lowers the source, and Mosaic compiles
the resulting Tessera. The Windows file-cell test also runs a Calima file
with empty `PATH` and `ComSpec` in the child process and compares raw bytes.

`calima_pilot.hlir` is a standalone frontend written in Tessera. A Native Mosaic compiler
builds it as a Windows or Linux executable; the same source builds to WebAssembly. It accepts
LF, CRLF or CR line ends and a final line without a line ending, subject to the shared node and byte bounds:

```text
function NAME(first: u64, second: u64) -> u64:
    effects none
    var total: u64 = first + 1
    total = total * 2
    return total * second
```

Up to sixteen `require` lines precede `effects none`, `effects input N`,
`effects output N`, or `effects input N output M`.
An entry that reads input takes zero parameters. Each stream bound is from
1 to 2,097,168 and must fit the function's integer type. Each
requirement admits comparisons with
`<`, `<=`, `>`, `>=`, `==` or `!=` between admitted same-type arithmetic expressions over the
parameters. Comparisons may be joined with `and` and `or`; `and` binds more tightly,
both associate to the left, and evaluation short circuits. `true` and `false` are admitted
Boolean atoms. `not` may prefix a comparison or Boolean literal, including repeated negation.
Equality and inequality may compare Boolean literals, grouped Boolean
expressions and `not` of a comparison or Boolean literal. Ungrouped chained
comparisons remain refused. Spaces can surround comparison operators.
The two bytes of `<=`, `>=`, `==` and `!=` must be adjacent.
Parenthesized arithmetic groups may continue through `+`, `-`, `*` or `/`
before the comparison operator, matching the retained parser for the admitted
forms.
Boolean groups, arithmetic groups and index brackets share the retained limit
of 200 nested groups. Call delimiters are counted separately. An explicit
operator stack bounds parsing without growing the host call stack for each
Boolean group.
A Boolean requirement that is false halts with code 13.
The admitted source may write `require(EXPRESSION)`, `if(EXPRESSION):` and
`return(EXPRESSION)` with the opening parenthesis adjacent to the keyword.
It also accepts a directly adjacent unary minus, such as `if-1.0 < 0.0:`;
`require`, `while` and `return` follow the same token boundary rule.
Boolean `and`, `or` and `not` also accept an immediately adjacent `(` or
unary minus. A longer name such as `andx` remains a name.
The bounded refusal locator recognizes these forms as well.
Its generated line map points to the outermost comparison or Boolean operator.
Requirements are evaluated in source order. The depth limit of 48 includes
Boolean operators, comparisons and the arithmetic beneath them. Boolean nodes
share the pilot's 2,000-node parse-and-body budget.
With `effects input N`, `input[INDEX]` reads a byte and `length(input)` reads the
number of bytes supplied. The index and length have the function's integer type; an index outside the
supplied bytes halts 4 in the compiled program. Reading either form without the
input effect is refused. With `effects output N`, `output[INDEX] = VALUE` writes
a byte in the declared bound and the function return value gives the number of
bytes emitted. A value over 255 halts 5; an index outside the declared output
halts 4; a return length over the declared bound halts 14. Output writes without
the effect are refused. Without an output effect, the generated entry returns one
eight-byte result word, exactly as the retained Calima lowering specifies.
Up to 32 scalar or fixed-array `var` lines may follow the effects line. A function uses at most
one integer width (`u64`, `u32`, `u8`, `i32` or `i64`) and may also use `f64` values in its
parameters, locals and return. Explicit `f64(INTEGER)` and `TYPE(FLOAT)` conversions
follow the retained checked lowering.
Each initializer can
read earlier parameters and locals, and the return expression can read all declared locals.
An admitted `TYPE[N]` local may instead be filled from one literal or an ordered
list of exactly N expressions. Array elements can be read and written by `NAME[INDEX]`;
`length(NAME)` gives N. A declaration has 1 to 10,000 elements, with initializer
lists also subject to the pilot's shared 2,000-node budget. Arrays use
Tessera record arenas and inherit their bounds halts. Array writes are admitted
inside nested conditionals and bounded loops.
Local names follow the
same Calima identifier and collision rules as function names. The parameter list has zero to
twelve distinct typed names; variables are usable only when declared. `NAME` follows Calima's
1-48 character lowercase ASCII identifier rule, including reserved word and declaration
collision refusals. The return expression may
combine parameter and local names, decimal literals of its integer type, `+`, `-`, `*`, unary `-`, parentheses, `quotient` and
`remainder`. Multiplication binds more tightly than addition and subtraction; these operators
associate to the left. The parser admits up to 2,000 combined expression, Boolean
and body nodes across requirements, initializers, assignments and the return, and 49 levels of expression
height. Up to 200 adjacent parentheses around one expression lower exactly,
matching the retained parenthesis ceiling; 201 are refused. The arithmetic
operator and grouping parser uses bounded stacks under a certified 156-call
runtime depth. Tested 48-level right-nested additions, signed negations,
grouped and ungrouped `quotient` calls, `fsqrt` calls and array indexes lower
exactly on Native and WebAssembly. Twenty-four alternating `f64`/`i32`
conversion pairs also lower exactly. The deep products build and run through
the Node-free CLI on Windows and Linux. Run
`node tools/calima-depth-differential.mjs` to reproduce the 456 arithmetic and
168 atom-depth retained comparisons. An explicit map task stack
preserves retained line and expression maps for a tested 15-level nested
`if`/`else` body. Bounded text and Boolean
task stacks preserve exact lowering for the pilot's accepted control and
condition cases, including a left-associated chain of 48 comparisons joined by `and`. The
checked-integer Go route also tests a Calima body with
15 nested `if`/`else` levels and 48 nested signed negations. The tested 49-term
left-associated addition also lowers and builds on both hosts; Native and
retained Calima both refuse 50 terms at the expression-depth boundary. Full
grammar and diagnostic parity remain open.
Nonnegative decimal literals range from `0`
through the maximum of the chosen type; signed negative literals reach the type's minimum.
They have no leading zeroes and are checked for overflow before
multiplying or adding a digit.
Calima folds unary signs on literals before checking the final value. Unsigned
`-0`, `--1` and `-(-1)` are accepted. A negative unsigned result is refused.
Signs on literals consume no operator depth. Each negation of a variable or
compound expression consumes one level and has a distinct Inspect origin.
Signed negative literals are admitted down to `-2147483648` for `i32` and
`-9223372036854775808` for `i64`; out-of-range positive literals and negations are refused.
The pilot also admits `f64` values with decimal literals containing
a point or exponent, `+`, `-`, `*`, `/`, unary negation, all nine maths forms
(`fsqrt`, `ffloor`, `fceil`, `ftrunc`, `fround`, `fabs`, `fsin`, `fcos`, `ffma`),
comparisons, requirements, assignments, `if`/`else` and bounded `while`.
When both operands of `>` or `<=` are computed expressions, the frontend
emits the retained order-preserving `bnot` or `fnegate` lowering so the left
operand's halt occurs first. All forty published single-function examples
match the retained Tessera bytes; the five multi-function examples match
through the composer below.
Its literal scanner admits at most 40 significant digits. Nonzero scientific
decimal values have exponents from -308 to 308 after accounting for fractional
digits. Long leading zeroes in the exponent and a long fractional part are
admitted within the 65,536-byte source bound. A zero significand may have a
longer exponent. The compiler's numeric token bound is now 65,536 bytes. At both
nonzero edge exponents it compares the significant digits against the
exact rounding midpoints for the least normal and greatest finite binary64 values.
The midpoint tails are nonzero beyond 40 digits, so padded 40-digit comparisons decide
every admitted input. The core compiler also rounds the narrow interval just below the
least normal up to that value. Positive and negative zero are admitted
independently of the range check.
An `f64`-only function has no integer index type, so indexed arrays, `length`, input
reads and `for` need a declared integer width. Mixed-type arrays and loops have
exact lowering and execution cases. An entry that writes output must return
an integer byte count. Other `f64` spellings need parity qualification;
multiple functions use the separate Native composer.
After declarations, scalar assignments may update declared locals in source order,
subject to the shared 2,000-node budget; 400 are covered by the pipeline.
The body may contain nested `if CONDITION:` statements with a nonempty branch and an
optional `else:` branch, `while CONDITION limit N:` statements with a nonempty body, and
`for NAME from FIRST to END limit N:` statements. The decimal loop limit is 1 to 10000;
`for` uses a declared scalar local and admitted arithmetic expressions for FIRST and END.
Its body at any depth cannot assign NAME or reuse it as a nested `for` variable.
Control nesting follows Calima's 64-space indentation limit. Conditions use the admitted
comparison and Boolean syntax and can read declared locals. A branch may end with
`return EXPR`. A final outer return follows unless both branches of the last `if` return.
In that case the generated Tessera
contains Calima's unreachable zero return of the chosen type with no source-map origin. Parameters cannot
be assigned. Assignment expressions and body statements share the 2,000-node
budget; each arena is independently bounded at 2,000 entries.
The Native module has a 131,072-byte input arena for source and optional callee metadata,
and a 262,144-byte output arena. The Node-free scripts admit up to 65,536 source bytes.
Input beyond the module arena halts with code 2 before frontend parsing.
Blank lines and printable-ASCII comments are accepted before, between and after admitted
forms, including trailing comments on header, effects, requirement, declaration and body lines.
The map retains original source lines and columns through those gaps.
It accepts flexible spaces in function headers, `while` and `for` lines, including
compact `while(...)`, adjacent `for` expressions and numeric-condition `limit`
tokens, around scalar
assignment `=`, before an `else` colon, among bounded effect tokens, and around the name, type,
optional array bound and `=` in a `var` declaration, while preserving original
expression origins. Indexed writes to arrays and declared `output` streams
also accept spaces before and inside brackets. It still refuses layout outside
its admitted grammar,
statements after a branch return, `f64` literals outside the normal-number
range, multiple functions, other statements and operators with
halt 13 and no output. Accepted input yields byte-identical Tessera text to
`calima/calima.mjs`; this is checked for defined programs against the existing Calima
parser and lowering on Windows and Linux, with native and WebAssembly frontend runs.
The resulting Tessera program is also compiled and executed natively. The pipeline tests
cover zero, one, two, three and twelve parameters, one, two, three and 32 initializers, up to
400 assignments, 200 branches, a 1,700-element initializer list, nested conditionals
and `while`/`for` loops, and multiple requirements, comparing
exact output and maps on both hosts. A combined 16-requirement, 32-local program is also
checked, as is a separate program with 16 requirements, 32 locals and 64 assignments;
programs that exceed the shared 2,000-node budget are refused. A Node-free build
also checks a 1,700-element array whose lowered Tessera exceeds 65,536 bytes.

A leading byte `0x01` selects `mosaic.calima-native-map.v1` output: a JSON line map for
the generated function header, optional initializers, assignments, conditional headers and
branch assignments, and return line. The same source validation applies in all
modes. `native/build-calima.ps1` and `native/build-calima.sh` use an existing Native compiler
and this frontend to build an admitted Calima source into a host executable, a cross-target
Windows/Linux executable, or a WebAssembly module without Node. Windows uses `-Mode linux`
for the cross target; Linux uses `--win64`. Both write `OUTPUT.map.json`. Their `check` mode validates and writes
only the map. `tests/native_calima_pipeline.mjs` checks the output bytes, map, execution and
refusals on each host.

A leading byte `0x02` selects the separate `MCEXPR01` expression-origin stream. Each
subsequent line is `generatedOffset,sourceOffset`: byte offsets in the generated Tessera and
the original Calima source, respectively. The frontend records an origin for every directly
lowered expression node, including nested nodes. `exprmap` mode in the Windows build script
and `--exprmap` on Linux write this stream. The Node-free CLI joins it to the compiler's fine
map for Inspect on Windows, Linux and WebAssembly. Compiler-generated wrappers keep their
statement or generated origin.

A leading byte `0x03` selects `MCEXPR02`: each row adds the half-open original source span,
`generatedOffset,sourceOffset,sourceStart,sourceEnd`. The Windows build script's `exprspans`
mode and Linux `--exprspans` write this stream. `inspect` with `-Spans` on Windows or
`--spans` on Linux adds start and end line/column fields for direct expressions on all
three targets. The ordinary Inspect columns remain unchanged. Generated wrappers and
statement or function rows have no direct expression span and report zeroes in those fields.

Direct builds read at most 65,537 bytes from the original file. Dispatch,
composition and diagnostics reuse that snapshot. Explain returns a single
JSON diagnostic on stderr for oversized files, including files with multiple
function headers. A reserved first byte takes precedence over the size check.

The CLI requests the lowered Tessera, line map and expression map together
from the build script. Its internal `inspect` and `inspect-spans` modes reuse
one frontend build and one lowering. They write the Tessera to the requested
path and the maps beside it as `.map.json` and `.expr.csv`. The CLI joins
these with the requested target's fine map in its temporary directory.

This proves a narrow Native frontend route and its exact output boundary. The bounded line map
and expression spans locate admitted syntax; they do not cover the full Calima grammar.
`native/mosaic.ps1` and `native/mosaic.sh` use that map to provide
Inspect for the pilot on Windows, Linux and WebAssembly; generated helper code is marked with
source line and column 0. This does not replace the full Node Calima frontend or establish that the
rest of Calima can be migrated at comparable cost.

For two or more functions, the Node-free build scripts use a bounded composer.
It admits a file of up to 65,536 source bytes, while each function and its
callee metadata fit the frontend's 131,072-byte input, with printable comments, blank lines, CRLF
and a final line without LF, alongside the pilot's `none`, bounded
`input N`, bounded `output N`, and combined input/output effects. Functions may
call up to 2,048 earlier functions with matching signatures and integer widths. Each
caller declares the effects of its callees, all declarations of a stream use the
same bound, and the entry declares every stream effect in the file. Helpers
may read input with parameters and write output with an `f64` return.

The limit of 4,000,000 cells includes all arrays, even in unused functions,
and each stream once. Without declared input the entry reserves eight bytes
per parameter, with a minimum of eight. Without declared output it reserves
eight bytes. The Tessera frontend reports each function's contribution in
an eight-byte trailer on private composition requests and checks the sum
before assembly. Explain reports excess at the entry header (code 7).
Public lowering and map outputs have no trailer. `tests/calima_file_cells.mjs`
checks the boundary and the entry rules on both hosts.

Before lowering individual functions the composer sends byte 29 and the
original file to the Tessera frontend. It indexes full names, checks stream
bounds and calls in requirements and statements, and rejects forward calls,
recursion and variable names that collide with functions. It returns a
diagnostic or the entry index followed by one row per function containing
the zero-based header byte offset, one-based header line and distinct earlier
callee indices in first-use order. Byte 15 retains the one-byte success form.
Byte 30 before a private lowering request asks for the checked signature
and a one-byte signature length before the cell count. Both host scripts
reuse those bytes for callers. They no longer infer types from source text.
`tests/calima_file_index.mjs` compares the index, signatures and generated
function bodies with the retained Calima parser and checker. The normal
function pass checks stream width after reading locals, since a local can
determine the integer type. The 65,536-byte source cap excludes internal
request bytes. Loop counts admit zero padding through that cap. Array sizes
and stream bounds follow the integer literal rule against leading zeroes.

The composer encodes counts through 255 in one byte and larger counts with a zero marker and
little-endian 16-bit count. It
renumbers array arenas, joins the functions and entry wrapper in Hosted order,
and joins line and direct expression maps. `tests/native_calima_multi.mjs`
compares the resulting three-target products, source maps, execution and
refusals on Windows and Ubuntu. The composer bounds its
generated Tessera to 262,144 bytes. `tests/calima_multi_capacity.mjs` is a
focused 81-function build, native run and WebAssembly comparison (eight checks
per host). Its optional `--ceiling` mode checks a 257-function file whose entry
calls all 256 earlier functions across the extended metadata boundary: exact retained
lowering, compiler-core acceptance, source span and native execution against WebAssembly
(twelve checks per host).
Both modes passed on Windows and Ubuntu.

`tools/calima-multi-admission-differential.mjs SEED CANDIDATES FUNCTIONS`
compares retained-accepted loose programs with the Node-free composer; the
four-function seed `20270106 120 4` matched all 120 Tessera outputs on Windows
and Ubuntu. This is sampled evidence, as every comparison of this kind is.
`tools/check-calima-generator-default.mjs` pins 300 default generated sources
so the optional function-count argument cannot silently change earlier seeds.

## Where a source is refused

`native/calima_diagnostic.hlir` is a second Tessera program that answers one question: where does the
reference refuse this file? It takes the same steps in the same order: lines and tokens, then the
grammar, then names, types and limits of each function in turn. It reads the whole file at once, so a call is
judged with the functions above it. Expressions are read with a stack of its own, so a deep one
does not use the stack of the host.

`explain` in the Node-free scripts runs it first. It writes nothing for a file that the
reference accepts, and otherwise one line of `mosaic.calima-native-diagnostic.v1` JSON with a line, a
column, both counted from one, and a code:

| Code | Meaning |
|---:|---|
| 1 | The source has more than 65,536 bytes. The scripts report this at line 1, column 1. |
| 2 | A character or sign that Calima does not have |
| 3 | Layout: a line, its indentation, or a word or sign that the line needs |
| 4 | The name of a function or a parameter |
| 5 | An expression, or the type of one |
| 6 | The name of a variable, or a name that cannot be used there |
| 7 | A limit, or the bounds of input and output |
| 8 | Refused only by the Native route, for example when the joined Tessera is too large. Line and column are zero. |

The line and column are those of the reference. The codes are of this front end alone.

`node tools/calima-diagnostic-differential.mjs [SEED] [CASES]` is the comparison. It tries
each limit one below, at and one above, then 12,000 random files: programs and the published examples,
most with one or two edits, with LF, CRLF and CR line ends. Each must be accepted by both or refused by
both at the same place; a file with one function also goes through the front end and must
give the same Tessera. The CI runs it on Windows and Ubuntu. Random files are evidence, not a
proof: another seed tries other files.

`tests/calima_native_diagnostic.mjs` holds the chosen cases, with their codes, and compares the
Windows or Linux program with the WebAssembly one. `tests/calima_multi_effect_diagnostic.mjs` and
`tests/calima_multi_call_type_diagnostic.mjs` check files of several functions through the scripts.
`node tools/calima-admission-differential.mjs [SEED]` checks edits of single functions.
All of them need the compiler of the host.

The front end itself can also give the place of a type fault (request byte 12, or 16 with the
signatures of earlier functions). `tests/calima_type_locations.mjs` checks that. The scripts no longer need it.
