# Language coverage

"Supported" needs a route and a test boundary. A language profile in Mosaic Polyglot is not
automatically a front end in this repository. The same language name can also cover different
subsets in the two projects. None of the rows below claims unrestricted language support.

## Compiled in this repository

| Source | Parser and lowering | Windows x64 | Linux x64 | WebAssembly | Comparison basis | Scope |
|---|---|---|---|---|---|---|
| Tessera (`sh2`) | Direct input | Yes | Yes | Yes | JavaScript target and Core v1 cases | Bounded core |
| Calima | `calima/` to Tessera | Yes | Yes | Yes | Calima evaluator and examples | Stated grammar and effects |
| C | `polyglot/` to MCIR to Tessera | Yes | Yes | Yes | GCC builds of the same C, 120 runs on each of Windows and Ubuntu WSL | [Bounded C11 subset](polyglot/README.md) |
| Go | Retained profile parser to canonical model to Calima to Tessera | Yes | Yes | Yes | Go on defined inputs | Adapted checked integers |
| Python | Same route | Yes | Yes | Yes | CPython on defined inputs | Adapted checked integers |
| Rust | Same route | Yes | Yes | Yes | rustc on defined inputs | Adapted checked integers |
| Haskell | Same route, conditional admission | Yes | Yes | Yes | Retained Polyglot evaluator and 24 defined-input GHC 9.4.7 comparisons with explicit checked helpers | Pure, total, strict forms only |
| Scheme | `polyglot/scheme/` to Tessera | Yes | Yes | Yes | Exact R025 fixture, explicit vectors, five archived-evaluator cases and seven Guile 3.0.9 comparisons with Hosted and Native-built results under modular-u64 helpers | [Zero-argument expression subset](polyglot/scheme/README.md) |
| BASIC | `polyglot/basic/` through Scheme expression IR to Tessera | Yes | Yes | Yes | Exact R025 fixture, nine Hosted and Native-built programs against a separate Python evaluator, and five archived-evaluator cases; no general BASIC runtime comparison | [Numbered modular-u64 subset](polyglot/basic/README.md) |
| Forth | `polyglot/forth/` stack subset to Tessera | Yes | Yes | Yes | COMP20D fixture and thirteen defined programs compared with a separate Python interpreter | [Modular-u64 stack subset](polyglot/forth/README.md) |
| COBOL | `polyglot/cobol/` storage/add/display slice to Tessera | Yes | Yes | Yes | COMP20C fixture and ten defined programs compared with a separate Python interpreter | [Modular-u64 value slice](polyglot/cobol/README.md) |

The [Native Calima pilot](native/CALIMA-PILOT.md) handles bounded,
zero- to twelve-parameter expression forms with one integer width (`u64`, `u32`, `u8`, `i32` or `i64`) and optional `f64` values, with up to sixteen Boolean requirements,
including `true`, `false`, equality of grouped Boolean expressions and up to 200 Boolean groups,
up to 32 typed scalar or array initializers, assignments and nested `if`/`else` and bounded
`while`/`for` with scalar assignments and terminal returns and Calima local names, subject
to shared node and byte bounds.
The array path admits uniform literal fills, ordered initializer lists, indexed reads
and writes, and `length(NAME)`.
It produces exact Tessera text for its admitted cases on Windows, Linux and WebAssembly,
plus a bounded line sidecar, direct expression-origin anchors and optional half-open
source spans for direct expressions. Generated-wrapper origins and full grammar spans
remain open. Comments, blank lines, CRLF and
a final line without a line ending retain original source locations.
The zero-parameter `effects input N` path admits raw byte reads and `length(input)`.
`effects output N` admits bounded byte writes; both effects may be combined.
These paths have native and WebAssembly execution comparison.
A bounded `f64` path, including all nine maths forms and integer conversions, also has exact
lowering and native/WebAssembly execution comparison. Mixed-type arrays and loops have
defined execution cases. A Node-free composer admits two or more functions
with checked calls to earlier functions and declared input/output effects,
preserving exact lowering and source maps. Other `f64` literal spellings and
general multi-function programs remain on the Hosted route.
The full Calima row remains a Node frontend; the pilot is not counted as another language.
The [Native Go expression pilot](native/GO-EXPR-PILOT.md) parses a bounded canonical
part of the checked-integer Go view without Node. It matches the retained Polyglot-to-Calima
and Calima-to-Tessera bytes and has native execution comparisons on both hosts. The
Native frontend admits up to twelve parameters and thirty-two scalar
locals, matching the retained profile's declaration ceilings, and up to 48
operator levels within requirements, branch and loop conditions, scalar locals and
assignments throughout the body, nested arithmetic
helpers within the expression budget, nested branches, early returns, and
bounded loops within sixteen control levels. A 300-assignment source and a
source with 40 executed bounded loops match stock Go 1.27.5, Native Mosaic,
WebAssembly and the retained evaluator on both hosts. Comparison operands admit nested
arithmetic helpers, including remainder; canonical Boolean literals and
negation and equality of Boolean conditions lower as well. Original-Go byte
spans and the rest of that profile
remain Hybrid. The two declaration-ceiling programs also match stock Go 1.27.5,
Native Mosaic and WebAssembly execution on Windows and Ubuntu. Node-free
host scripts build this pilot for Windows, Linux and WebAssembly; their Calima sidecar
maps describe generated Calima. The Native CLI builds, checks and runs this slice.
Inspect joins line-level original-Go anchors on all three targets. Explain
locates downstream Calima refusals by source-unit order, with an exact column
through a source-matching prefix or an ordered code-6 name or code-5 decimal
integer literal, including a unary minus, when source and generated occurrence counts agree;
code-13 Go-stage refusals have bounded
original-source line and column locations from a generated Tessera companion.
Other stage categories and complete original-source diagnostics remain open.
The two-stage Native Go route matched retained canonical admission and Calima
lowering for nine projections, 3,600 deterministic edits and 500 generated
retained-accepted programs per host. All 500 lower exactly through the C, Rust,
Go and Python Native stages in this seed; all 189 editable Haskell projections
also lower exactly. This does not establish the wider profiles.
The [Native Python pilot](native/PYTHON-PILOT.md) rewrites a bounded
canonical Python profile spelling to Calima in Tessera. All nine retained samples
matched canonical Calima and Tessera; eighteen defined inputs, including a
fifteen-level total branch and four nested bounded loops, matched both the retained
evaluator and CPython on Windows and Ubuntu. A 133-line case also passed after
removal of the stage's 128-line cap. Python `True` and `False` expressions in
requirements and control flow also matched. Canonical negation of `quotient`
and `remainder` calls matches CPython and Native execution on signed inputs.
Node-free scripts and the Native CLI
build, check and run this slice. The Native first stage now refuses noncanonical
headers, layout and expression grouping. It checks each operator and helper
argument in requirements, locals, assignments, conditions and returns.
Four admission seeds matched 14,400
edited sources, including 906 canonical sources, on both hosts. Inspect joins line-level original-Python anchors
on all three targets. Explain locates Python-stage refusals and downstream
unknown-name refusals, mixed-width annotations and out-of-range
`# @mosaic limit` numbers. Code 5 or 6 with a source-matching prefix through
the diagnostic column retains that exact column, including integer division
and an unknown name on a rewritten while line. The shared mapper also
tracks names, signed literals, comparisons and rejected Boolean operands
through rewrites. Unmatched tokens fall back to the statement position.
Unmapped generated rows have zero coordinates. Complete profile admission,
statement spans and general Python remain Hybrid.
The [Native Rust pilot](native/RUST-PILOT.md) lowers a bounded
canonical Rust profile spelling to Calima in Tessera. Nine retained samples
matched canonical Calima and Tessera; defined inputs matched both the retained
evaluator and an independent `rustc` build on Windows and Ubuntu. Node-free scripts
and the Native CLI build, check and run this slice. Inspect joins line-level
original-Rust anchors on all three targets. Explain locates downstream Calima
refusals by source-unit order, retaining exact columns through a matching
prefix or an ordered code-6 name or code-5 decimal integer literal when
source and generated occurrence counts agree. The Native first stage
refuses noncanonical signed atoms, and the
two-stage route matches canonical retained admission in the fixed edited-source
seed. Code-13 Rust-stage refusals now have original-source line and column
locations from a generated Tessera diagnostic companion. The tested 48-level
checked-helper case and Boolean equality lower and execute against rustc,
with cross-target and WebAssembly byte comparisons. Rust now locates the
first excess operand at level 49. Other stage categories, statement spans and the
wider Rust profile remain Hybrid.
The [Native C pilot](native/C-PILOT.md) lowers a bounded canonical
C profile spelling to Calima in Tessera. Nine retained samples matched canonical
Calima and Tessera; defined inputs matched both the retained evaluator and
an independent GCC build on Windows and Ubuntu. Node-free scripts and the Native
CLI build, check and run this slice. Inspect joins line-level original-C anchors
on all three targets. Explain locates downstream Calima refusals by source-unit
order, retaining exact columns through a matching prefix or an ordered code-6
name or code-5 decimal integer literal when occurrence counts agree. The Native first
stage refuses noncanonical signed atoms, and the two-stage
route matches canonical retained admission in the same edited-source seed.
Code-13 C-stage refusals now have original-source line and column locations
from a generated Tessera diagnostic companion. The tested 48-level
checked-helper case and Boolean equality lower and execute against GCC,
with cross-target and WebAssembly byte comparisons. C now locates the
first excess operand at level 49. Other stage categories, statement spans and the
wider C profile remain Hybrid.
The [Native Haskell pilot](native/HASKELL-PILOT.md) lowers a
bounded canonical strict Haskell profile spelling to Calima in Tessera. Six
editable retained samples matched canonical Calima and Tessera; their defined
Native results matched the retained evaluator on both hosts, including twelve
parameters, thirty-two locals, sixteen requirements and nested total branches.
A pinned GHC
9.4.7 reference suite passed on Ubuntu, including 48 nested checked helpers.
Node-free scripts and the Native CLI
build, check and run this slice. The stage now requires parenthesized numeric
atoms, capitalized Boolean literals and bare names. Four seeded admission comparisons matched 14,400 edited
sources, including 195 canonical sources, on both hosts. Imperative samples have no editable Haskell
projection. Inspect joins line-level original-Haskell anchors on all three
targets. Explain locates downstream Calima refusals on a mapped header,
requirement, effects, local or single body line. Unknown names get their
original column when source and generated occurrence counts match, including
repeated names in a generated multi-line branch. Out-of-range `Int32` and
`Word64` literals get their original column when the
invalid token is unique and source and generated occurrence counts match.
Canonical Haskell-stage
code-13 refusals now have original-source
locations in the Node-free Explain path. Multi-line original-source bodies,
non-13 stage failures, statement spans and the wider Haskell profile
remain Hybrid.
For these five Hybrid profile pilots, Node-free Explain now locates a source
over the first stage's 4,096-byte limit at its first excess byte on Windows
and Ubuntu. This source-size location is part of their bounded admission
contract. The shared Tessera mapper also locates reserved function and
parameter names and duplicate parameters in the five canonical headers.
It checks the spelling at the same parameter position in the original
declaration. Haskell parameter errors point to the definition below the
type signature and requirement comments. For rejected local bindings,
Explain matches the declaration position and spelling even when a type
or keyword repeats the same name. In C, Go, Rust and Haskell, helper calls
that become Calima operators are excluded from the name count. For example,
in `return mosaic_add(x, mosaic_add)` the reserved name used as an operand
is at column 26 with four spaces of indentation. Across all five profiles,
a bare `quotient` or `remainder` operand keeps Calima's missing-parenthesis
code 5. Explain points to the operand when the original and lowered name
counts agree after excluding calls. When Calima rejects an arithmetic
operator, Explain looks for a unique Boolean among its direct operands.
In `true and ((p + true) < 10)`, it points to the second `true`.
This also works for nested `quotient` and `remainder` calls.
In integer returns, Explain also matches a unique Boolean at a line-end
refusal, a bare `not` before the refusal and Go's `_` at the refusal.
Haskell's generated `return`
statements do not count as source operands. When several Boolean words
could explain the same line-end failure, the line anchor remains.
For local initializers and assignments, Explain counts names on the
right of the binding on both sides of the projection. In Go's
`var a int32 = int32`, the rejected operand is the second `int32`.
The five routes also distinguish a rejected `require` operand from
the requirement keyword. Python and Haskell Boolean literals retain
their original capitalization and position in the source view.
In a loop condition, Explain distinguishes the operand from the loop
keyword and the limit annotation even when the spellings overlap. The
Go view changes `while` to `for`. C, Rust and Go move the limit to
the previous line. A malformed Python limit such as `12x` reports the
position of `x` before lowering.
For a downstream Calima comparison refusal, Explain maps `==`, `!=`,
`<`, `<=`, `>` and `>=` by occurrence when counts agree. It distinguishes
the one- and two-byte operators on a shared line and maps Haskell's `/=`.
Other diagnostic gaps remain open.

### Native profile expression spans

For the canonical checked-integer C, Go, Python, Rust and Haskell routes,
use `inspect` with `-Spans` on Windows or `--spans` on Linux. For example,

```
powershell -File native/mosaic.ps1 inspect polyglot/profiles/examples/scale.go -Target wasm -Spans
bash native/mosaic.sh inspect polyglot/profiles/examples/scale.go --target wasm --spans
```

Each direct arithmetic expression has a one-based original-source position
and a half-open range. The point for a helper is its name and the range
covers the application. In Haskell that includes the outer parentheses.
For example, `mosaic_mul(x, 2)` and each of its two arguments have separate
ranges. Signed literals include their minus. The last two fields remain the
target byte interval. Rows without a direct expression use four zero span
fields and retain their ordinary line anchor. Generated wrappers can have
zero coordinates. Without the option, Inspect keeps the six-column format.

The Tessera mapper in `native/profile_origin.hlir` orders expressions by
their Calima span starts before mapping operands. This handles comparisons
emitted in reverse order and Haskell branches sharing one source line.
`tests/profile_origin_spans.mjs` checks subtree spellings against independent
Polyglot projections and joins them to byte maps on all three targets.
Statement ranges and generated-wrapper ranges remain outside this evidence.

Polyglot can represent 14 names that Calima reserves. The five Native
routes accept these spellings in the first stage and refuse the binding
at the Calima stage. They are `i64`, `u8`, `u32`, `f64`, `length`, `fsqrt`,
`ffloor`, `fceil`, `ftrunc`, `fround`, `fabs`, `fsin`, `fcos` and `ffma`.
The [admission suite](tests/profile_native_admission.mjs) checks each
function, parameter and local declaration against the retained Calima
refusal and original source position. Appending `_x` to each name gives
a valid binding with the same lowering on both paths.

The Go, Rust and Haskell adapters require the same canonical program
after reparsing Calima. A direct literal in `mosaic_neg` would turn into
a signed atom and lose the operation. The Native first stages report
code 13 at that operand. Use the signed literal spelling in those views.
The separate C route allows a direct literal if both it and its negation
fit the declared type. For example, two nested calls cannot cancel an
overflow on the first negation of `-2147483648`. A negated name or helper
result keeps its checked operation.

All five first stages reject the exact names `constructor` and `prototype`
at the start of the word and report the first excess byte of a word longer
than 48 bytes. In Go, C and Rust, a function, parameter, local or assignment
name beginning with a digit or underscore is located at its first byte.
The four loop profiles reject zero-padded limits. The
[boundary suite](tests/profile_native_limits.mjs) checks these positions,
deep malformed calls and truncated inputs. For Go, C and Rust, the 48-level
expression budget includes the comparison and enclosing Boolean operators.
A branch with 15 Boolean negations and one comparison leaves 32 helper
levels on either side. The first stage reports code 13 at the first
operand beyond the budget. The separate admission suite compares left and
right chains of 48 comparisons, 48 negations, 48 Boolean equalities and a
balanced tree of 256 comparisons. All five routes lower each case to the
same Calima and Tessera. Haskell's required parentheses around numeric
literals consume one additional level in that source view. The boundary
suite compares a deepest-level name with a literal in that position.
The boundary suite's prefix sweep checks first-stage
status and location bounds. A prefix can itself form a valid input.

The [Native Forth frontend](native/FORTH-FRONTEND.md) covers the complete bounded
Forth value profile in the Forth row. Its Tessera-authored parser/lowerer, source-located
refusals, native byte ranges and direct Python execution comparisons are checked on Windows
and Linux. The Node adapter remains the independent lowering comparison; no broader Forth
language claim follows from this bounded profile.
The [Native COBOL frontend](native/COBOL-FRONTEND.md) covers the complete bounded
COMP20C storage/add/display profile in the COBOL row. Its Tessera-authored parser/lowerer,
source-located refusals, native byte ranges and Python execution comparisons are checked
on Windows and Linux. The Node adapter remains the independent lowering comparison;
general COBOL is outside this profile.
The [Native Scheme frontend](native/SCHEME-FRONTEND.md) lowers admitted
Scheme expressions without Node, and its host scripts build all three targets.
Both routes now enforce the 2 MiB source budget. Native Explain
locates source refusals. The declared modular-u64 expression subset is
qualified as a Native route by exact lowering and maps, generated expression
and whitespace cases, resource boundaries, and seven Native executable
comparisons with Guile. This is a bounded profile, not an R025 MCCT frontend
or general Scheme support.
The [Native BASIC frontend](native/BASIC-FRONTEND.md) composes a
Tessera-authored BASIC-to-Scheme stage with the Native Scheme stage. Host scripts build
all three targets and preserve BASIC source maps. It covers the 1 MiB source boundary
and gives original-source locations for BASIC-stage refusals. Scheme-stage
generated-local capacity refusals identify the BASIC expression origin, and
tested depth refusals identify the mapped BASIC operator. Other Scheme-stage
refusals compose to the originating BASIC statement.
The declared numbered modular-u64 subset is qualified as a Native route by
exact intermediate text and source maps, generated admission and refusal
cases, resource boundaries, and nine direct Native executable comparisons
with the separate Python evaluator. General BASIC and the distinct QBASIC
profile remain outside this claim.
The defined BASIC program comparisons also use `polyglot/basic/reference.py`, an
independent Python value evaluator. Nine cases now run through the Node-free
Native BASIC build lane on each host; Python remains a qualification carrier,
not a build dependency.

The four new paths passed 286 profile checks and 276 Go/Python/Rust reference checks on each of
Windows and Ubuntu WSL locally. The checks are wired into CI for every push.
Each admitted source checks canonical identity across its Polyglot-to-Calima projection.
The [shared semantic check](polyglot/profiles/README.md#shared-semantic-check)
also reparses Polyglot HLIR and can compare the IDE's separate R027 SH2
lowering with this compiler's Calima route. The nine scalar views and the
nine Native language routes have different membership. Each Native route
still needs its own admission, diagnostic and execution evidence.
The separate Scheme path passed 92 checks per host against the same native and WebAssembly
targets; it is a compatible subset of the R025 Scheme profile, not its MCCT frontend.
The separate BASIC path passed 112 checks per host on the same targets, including nine
defined programs against an independent Python evaluator. Its source contract is
R025 line BASIC, distinct from the retained R006 QBASIC checked-integer profile. Ten local
Scheme/BASIC source cases matched the exact archived R025 Python evaluator. This is an
independent implementation comparison for those cases, not a general Scheme or BASIC runtime.
Ubuntu WSL also ran 24 defined inputs through both Native and Hosted restricted Haskell
and compared their results against GHC 9.4.7 with the
profile's checked `Int32`/`Word64` helper behavior made explicit, and seven Scheme cases against
Guile 3.0.9 with explicit modular-u64 operators and sequential `let*` bindings.
The seven Scheme cases now run through the Node-free Native Scheme lane as well
as the Hosted route. These are
reference comparisons of the stated subsets, not claims about unrestricted Haskell or Scheme.
`tests/haskell_ghc_reference.mjs` and `tests/scheme_guile_reference.mjs` retain the cases and
reference transformations. Source-language byte ranges can be inspected with
`tools/source-locations.mjs`: Calima, Scheme, BASIC, Forth and COBOL map semantic-unit lines; the retained
Go/Python/Rust/Haskell profiles align their single-line semantic units with canonical Calima;
C reports direct expression, statement and function line and column origins, and a distinct
`generated` precision for helper code that has no direct C origin. Synthesized subforms within
a statement fall back to that statement's origin; this is not a character-level source span.
`tools/mosaic.mjs` accepts all ten bounded frontends for build, check, run and inspect;
the filename extension selects the route and `--language` can override it. Calima and the
checked-integer profiles accept repeated `--arg VALUE` on run, while `--input FILE` provides
raw module input bytes. Inspect joins map2 output ranges to the originating source units.

HLIR in the historical Polyglot profile is not counted as an additional front end here merely
because Tessera belongs to the HLIR family. The four new paths accept source fragments with
Mosaic profile rules and helpers; they do not admit arbitrary packages, imports or libraries.
They also refuse programs whose conservative semantic step bound exceeds 100,000, keeping the
retained Polyglot evaluator's global fuel limit outside the admitted translated subset.
The [Native checked-integer route](native/CALIMA-PILOT.md#checked-integer-profile-mode)
enforces the same step bound for Go, Python, Rust and restricted Haskell.
The first-stage Calima export by itself only confirms a source projection.

## Retained Mosaic Polyglot qualification

The R006 release receipt retained in `Mosaic-Polyglot-R018.zip` at
`evidence/r006-release-receipt.json` records 415/415 passed checks across its suites and the
following language profiles. That archive and its test manifests are separate from this
repository; its checked-integer parser is retained verbatim in `polyglot/profiles/core.cjs`.
The count is a release total, not 415 checks per language. Its native module evidence does not
establish native execution for every profile independently; the direct tests above are separate.

| Profile | R006 admission | Direct front end in this repository |
|---|---|---|
| Calima | Editable | Yes |
| Python | Editable | Yes, adapted checked-integer fragments |
| QBASIC | Editable | No |
| HLIR | Editable | Scalar inspection and reparse via `views`. Executable Tessera is direct input |
| C | Editable | Yes, for this repository's own bounded subset |
| Go | Editable | Yes, adapted checked-integer fragments |
| Rust | Editable | Yes, adapted checked-integer fragments |
| Lisp | Editable | No |
| Haskell | Conditionally editable for pure, total forms | Yes, only those forms |

R006 Haskell uses an adapted strict, checked-integer profile. Its receipt and
`FUNCTIONAL-PROFILE.md` explicitly exclude unrestricted Haskell and GHC equivalence. Go and the
other editable profiles likewise mean admitted Mosaic subsets, not whole-language coverage.

The retained successor R025 handoff archive
`mosaic-compiler-successor-v1-r025-handoff-20261129.zip` (SHA-256
`30d40b58c21027d67dad721f218e37fe54cc4f1e3c9c0738611c32c45579f843`) contains versioned
frontend receipts for BASIC, C, Scheme, Go, COBOL, Python and Forth. Its
`LANGUAGE-FRONTEND-GUIDE.md` identifies exact subsets and Windows/Linux native witnesses through
an MCCT general-module target. That target and its runtime are separate from this repository's
Tessera pipeline. The archive is outside this checkout. Its exact Scheme and BASIC source
fixtures are now rerun through Tessera. The COMP20D Forth and COMP20C COBOL fixtures also run
through their bounded adapters here; the remaining R025 programs and the MCCT runtime have not
been rerun here. The BASIC source contract is numbered `LET` and `RESULT` over modular u64;
Forth is a modular-u64 data stack and COBOL uses decimal storage with `ADD TO` mutation. These
are distinct parsers and are not collapsed into the BASIC row. The bounded COMP20D Forth and
COMP20C COBOL contracts now have direct Tessera adapters and separate Python comparisons above;
the handoff's MCCT runtime is not a component of this repository.

## Related whole-project Polyglot evidence

Polyglot/IDE's later work uses a different denominator from language-profile admission. R004
lifted 10/10 definitions of the pinned default-profile *inih* C library into typed MCIR and
emitted a Rust project whose two declared workflows matched authored C. R062 executed a bounded
Python projection in a Hosted in-memory adapter on six declared cases, not as a standalone
Python library. R005-R007 and R058 exercised typed MCIR editing, regenerated Rust, MIR inspection
and exact undo on selected slices. R063 demonstrated one selected inih edit across C and Rust
lanes in an isolated trial. R016 compiled two frozen HLIR modules through the separate R025
successor to deterministic Win64 programs. The V45 small-program development corpus reached
196/217 six-lane matches, while frozen unfamiliar tests of earlier editions were much weaker
(1/100, 0/8 and 2/5 in separate trials).
Those results support specific project and development claims; they are not percentages for an
unfamiliar codebase and are not additional source languages in this Tessera repository. Their
evidence remains in Polyglot/IDE's separate R004, R062, R063 and V45 artifacts.

A separate historical summary reports catalogs of 50 and 73 profiles, with 22 on-host exercises
and 34 native/reference comparisons respectively. Their test manifests still need to be located
and reconciled. Neither those catalog counts nor the seven R025 receipt rows are added to the
R006 count or promoted to direct Tessera support here.
The local audit checked the R020 and R027 Polyglot trees, the R025 successor handoff, and the
available R018/R020/PGE and language-manifold archives. No corresponding R013/R020 catalog
manifest was found there. The four summary numbers remain historical reports, not verified
denominators; obtaining the actual manifests is the dependency for a catalog-wide count.

## Extending direct coverage

For each candidate, record the exact grammar and restrictions, source-to-IR identity, successful
and refused cases, three-target outputs, and comparison with an independent implementation where
the adapted semantics permit one. Keep the manifest and runnable cases in this repository before
adding the language to the direct-support table above.

Go, Python and Rust now have that direct bounded route and defined-input comparisons. Haskell's
restricted strict profile and refusals are carried over explicitly, with the defined-input GHC
helper comparison described above. Scheme and BASIC now have narrower modular-u64 routes from exact
R025 fixtures and local comparisons with its archived evaluator. Reconcile the other R025
receipts with their runnable cases and locate the wider
catalog manifests before assigning any further historical catalog count.

The next catalog pass should inventory each profile's source parser, target IR, runnable cases,
host execution and reference basis in separate columns. It should deduplicate BASIC/QBASIC and
the repeated C, Go and Python names by actual subset rather than by spelling. The direct
Forth and COBOL rows above cover narrow adapted subsets; they do not verify the other
successor frontend receipts or the wider historical catalogs.
