# r005 candidate: design notes

> **For readers of the public repository.** `LANGUAGE.md` is the reference for the language as it
> is now (r006); `LANGUAGE-DELTA.json` and `PREDECESSOR.json`, named below, were records of the
> private line and are not here. These are the working notes of the r004 and r005
> candidates, kept as written. They name files that are not in this repository: the proposal
> under `../design/`, the predecessor folders r001 to r004, `_retired/`, the briefs, and the
> game's own build files. "The game" is Chads du Combat. In section L, five choices were
> confirmed by the owner on 2026-12-25: the host table's address stands in a cell; halt 11 for a
> missing table or function; MXCSR is saved and restored around each call; the byte arena is
> spelled `(arena NAME N (bytes))`; a byte arena may be 16 MB. The other choices in L stand as
> the candidate's.

Sections A to H are r004's notes, unchanged but for the words "r005:" where r005 closes an item
(O1 and N1 in E, the native lines in H). Sections I to L are r005's: constant bytes and
platform bindings in native programs, and the writable packed byte arena on both targets.

Sections A to F and H were written for stages S1 and S2, before the self-hosted compiler existed.
Section G now describes stage S3 as built; notes marked "S3:" correct the earlier text.

What was decided while building `wasm/sh2-wasm-f64.js` (r004), `lib/text.hlir` and
`tools/make_bindings.mjs` from proposal r001, where the proposal was silent, loose or, in my
reading, wrong. "Proposal" is `../design/MOSAIC-COMPILER-r004-PLATFORM-BINDINGS-PROPOSAL-r001.md`.
Every decision here is a candidate's choice for the user to confirm or change, not a ruling.

## A. Decisions: constant bytes (S1)

**A1. A data arena is packed: one byte of memory a byte.** The proposal calls it "a read-only
arena of `(record (byte u8))`", and an ordinary arena in this target spends 8 bytes on every
field of every record. Taken literally a 1 KB shader would be an 8 KB data segment, seven
eighths zero, and a `reads` binding would hand the platform bytes it has to unpick. So a data
arena is laid out like the input and output streams: `get` is a one-byte load, `getword` one
unaligned 8-byte load. Nothing a module can observe depends on this except through `reads`.
It is the largest open point for the native side (O1 below).

**A2. Place in memory: declaration order, among the arenas**, with the space rounded up to a
multiple of 8 so that the arenas after it stay aligned. One data segment per data arena.
The other choice (all data after all arenas, so that adding text never moves an arena) is as
easy; I kept one rule for one table.

**A3. Literal characters are printable ASCII; everything else is an escape.** The proposal says
"a quoted UTF-8 literal". The workspace rule is that sources are ASCII, and the tools do not
agree on how they read a source (`js_reference.js` reads latin1, `js_compile.js` reads utf8): a
raw non-ASCII character would give different bytes depending on the reader. So the JS target
refuses any character outside 0x20..0x7E inside a literal (also a tab and a line end), and
UTF-8 text is written `\xc3\xa9`. The self-hosted compiler reads bytes, so it could pass bytes
above 0x7F through unchanged; if that is wanted, the JS target must then take bytes, not a
string. Recommended: keep ASCII plus escapes.
S3: the self-hosted compiler refuses the same characters.

**A4. `bytes` takes one or more literals, `hex` one or more items.** Several are joined, so a
long table can be split over lines. A hex item is a bare word (`1a1c2c`) or a quoted one
(`"1a1c2c"`, as the proposal's example has it), either letter case, an even number of digits in
each item. An empty result is refused (an arena has at least one cell).

**A5. The scanner change is one rule.** Outside a comment a `"` starts a literal that runs to
the next unescaped `"` on the same line; a `;` or a parenthesis inside it is text. A literal is
then legal in exactly one place, as an item of the `(bytes ...)` or `(hex ...)` list of a
top-level `(data NAME ...)`; anywhere else it is refused ("quote outside data"). A source with
no quote outside its comments gives exactly the r003 tokens (checked on 526 sources).
Side effect: the r003 JS target took a `"` as an ordinary character of a name; that is now
refused. No checked source has one. S3: r002 and r003 refuse one, category 12.

**A6. `(len NAME)` is extended to data arenas only**, as the proposal says; the length of an
ordinary arena is still refused.

**A7. Names.** A data arena shares the arenas' namespace; `input` and `output` are refused as
data names (an arena of that name would be hidden by the stream, as in r003).

**A8. Sealed modules may hold data.** The task text says "a `bounded_stream` module using any
new form is refused". I read "new form" there as `bind` and `host`: section 4 and section 7 of
the proposal need `data` in sealed modules (the HUD and command-list routes), and the text
library's demo is exactly that. If the stricter reading was meant, it is a one-line change.

## B. Decisions: platform bindings (S2)

**B1. The effects class says exactly whether a module has imports.** `(effects platform)`
without a `bind` is refused; `bind` or `host` under `bounded_stream` is refused. A module that
calls nothing must say `bounded_stream`, so the sealed set stays as large as it can be and the
hygiene rule is simple: imports if and only if `platform`. A declared but unused bind is
allowed (it is still an import, and still needs the profile).

**B2. One shape for a bind.** The parts come in one order: `class`, `params`, then optionally
`returns`, `reads`, `writes`; at most one of each. A sink has no `returns` and no `writes`
(proposal). A source must have `returns` (a source that tells the module nothing is a sink).
A `writes` source must return `u64`, and that result **is** the count.

**B3. The count is in bytes, and an arena is seen as its memory.** The proposal does not say
what a `writes` count counts or what the platform sees of an arena. Here the platform sees the
arena's memory: for an ordinary arena 8 little-endian bytes a field, record after record (so
`(arena events 64 (record (kind u64) (value f64)))` is a table of 16-byte event records, a
natural binary interface); for a data arena its bytes. Offset and length are in bytes, and
`writes` returns bytes written from the arena's first byte. Since r009 a field may be a fixed
array, `(FIELD TYPE COUNT)`: it is COUNT such 8-byte cells at the field's place in the record.

**B4. Offset and length are passed as two `i32`**, not `i64`: they are memory addresses, and
`i32` crosses into JavaScript as a plain number (see O3). Order: the declared parameters, then
offset and length for `reads`, then for `writes`.

**B5. `reads` and `writes` may not name `input` or `output`.** The proposal says "named
arenas". `(reads output)` would be handy for text (format into the output, hand it to a text
sink), but the cleaner fix is B-open-1 below.

**B6. Fuel: every host call costs 1.** The proposal says a host call "costs 1 fuel, like a
statement"; the task says "1 fuel per host statement". Both hold: a host statement costs 1 (its
ordinary statement tick and nothing more), and a host expression costs 1 more than the statement
it sits in, taken before its arguments are evaluated. So `(assign t (host clock_ms))` costs 2,
and the number of platform calls in a run is never more than the fuel spent. With no fuel left
the module halts 8 and the platform function is not called (checked for every fuel 0..9).

**B7. Halt 11 is checked in the module.** After a `writes` call the module compares the returned
count with the arena's byte length and halts 11 when it is larger, by the same instructions as
every other halt. Reason: it then holds for any host (a hand-written import object, a future
native table), not only when the generated layer is in use, and the halt is the module's own.
The generated layer adds breaches only it can see (a result of the wrong kind, a function that
throws, and in record mode bytes changed past the count): it sets the module's exported `halt`
global to 11 and throws, which the game's runner (`mosaic.js`) already reads as a halt.

**B8. NaN results are made one NaN, in the module.** Not in the proposal. Which bits a NaN has
when JavaScript hands it to WebAssembly is not fixed, so a replay could differ in bits from the
recording. After an f64 source call the module replaces any NaN by the default NaN
0xFFF8000000000000 (the same default as the r003 NaN rule). f64 arguments going out lose their
NaN payload at the boundary anyway; the log writes them as `nan`.

**B9. Imports shift the function indices.** WebAssembly puts imported functions first, so in a
platform module every function index (calls, the library, the `run` export) is higher by the
number of binds. Import types are added after the module's and the library's types, so type
indices do not move. A module without binds is untouched.

**B10. No widening of arguments.** A `u8`, `u32` or `bool` argument is refused; the module casts.

**B11. `host` inside a `define` is allowed, and is a call at every use.** A define is its
expression written out at each use, so `(define now (host clock_ms))` reads the clock each time
`now` appears (fixture `platform_define_host`). It is consistent, but it hides platform calls;
refusing it is cheap. Left for the user.
S3: kept, because the fixture and the JS target accept it. The compiler copies the define's tree at each
use.

**B13. Several regions each way (r009).** `(reads A B ...)` and `(writes A B ...)`, 1 to 4
regions in each: B2's "at most one of each" now counts the parts, not the regions. Four is a
stated small number: with the six parameters a typical bind has it keeps a call at 22 arguments
or fewer, and a binding that wants more regions wants a record arena. The host gets the declared
parameters, then offset and length for each `reads` region in the order written, then for each
`writes` region (B4, extended). A region stands once in a list (twice would only pass the same
pair twice) and may stand in both lists, as r004 already allowed with one region each way: the
host updates it in place. `writes` still takes no data form and still needs `(returns u64)`.

**B14. The count belongs to one region.** With exactly one `writes` region everything is as in
B2, B3 and B7: the result is the count of bytes written from the first byte, and the module
halts 11 above the region's size. With two or more the result is a plain `u64`: no check, in
the module or in the layer, and the host may write any byte of each region. The alternatives
were (a) the count applies to the first region, and (b) one count for all regions together.
(a) checks one region and leaves the others as unchecked as now, while forcing the meaning
"bytes of the first region" on a result that a host of several regions more often wants for
something else; (b) has no natural reading for regions of different record sizes. The rule
chosen says the same thing in every implementation with no instruction added: a module with
one `writes` region compiles to the bytes it had, and a module with more has no count check at
all. What a module needs to know about such a result it checks itself (`require`).

**B12. `(require c 11)` can also halt 11 in the JS target** (it takes codes 10..255, as r003).
The brief says game modules use 20..31, so there is no clash in practice; S3: r002 already
refuses it (codes 12 to 31), so r004 does.

## C. Decisions: the binding list and the generated layer

**C1. The section.** One custom section `mosaic.bindings` at the end of the module, version
byte first; encoding in `LANGUAGE-DELTA.json` and at the top of `make_bindings.mjs`. It holds
what the proposal lists (name, class, parameter types, return type, arena names) plus each
arena's offset, byte length and stride, and the effects class. Parameter names are not kept.
**It is also written for a sealed module that has data** (effects byte 0, no bindings), so the
data arenas' places can be read from the module; a module with neither data nor binds has no
section and is byte-identical to r003's.

**C1b. Version 2 (r009).** A module in which some bind has two or more regions in a list writes
the section with version byte 2: after the result type come a count and the `reads` arenas,
then a count and the `writes` arenas, in place of the flags byte and its optional arenas. Every
other module writes version 1, so its bytes, the section's hash and every layer generated from
it are what they were. `make_bindings.mjs` refuses a version 2 section that the compiler would
not write: no bind with two regions in a list, more than four, a region twice, a data form in
`writes`. The JSON of a version 1 section keeps its shape (`reads` and `writes`: one arena or
null, schema `mosaic.bindings.v1`); for version 2 they are lists (schema `mosaic.bindings.v2`).
`compile(text).bindings` of the JavaScript target keeps `reads` and `writes` as the first
region or null and adds `readsAll` and `writesAll`. A signature string says `reads 2`,
`writes 3` for more than one region.

**C2. The hash is over the section's payload bytes.** "A sha256 over the list" needs one
canonical form; the bytes the compiler wrote are that form, and any tool can reproduce the hash
without agreeing on a JSON layout.

**C3. What can be checked at load, and what cannot.** A WebAssembly engine checks that every
import is present and is a function; it cannot check a JavaScript function's signature. So the
layer checks: (1) the module's section hash equals the one the layer was generated from, and
the import list equals the binding list; (2) the profile has a function for every binding;
(3) where the profile declares a signature string (`"source(u64) -> u64 writes"`), it equals
the module's. `requireSignatures` makes (3) compulsory; I recommend real profiles always
declare them. Each failure stops instantiation with a message naming the binding.

**C4. Numbers.** A `u64` reaches a profile function as a Number, and the call is refused if the
value is above 2^53 - 1, unless the entry says `bigint: true` (then always a BigInt, unsigned).
A `u64` result may be a Number (a whole number 0..2^53-1) or a BigInt (0..2^64-1).

**C5. `reads` hands over a copy by default** (`reads: "copy"`), so a platform function cannot
write module memory through it, which is what makes a sink a sink. `reads: "view"` skips the
copy for a trusted profile on a hot path.

**C6. Record and replay.** The log is JSON: for each call, in order, `["sink", name, args,
digest]` or `["source", name, args, digest, result, written]`; u64 in decimal, f64 as 16 hex
digits (`nan` for any NaN), `digest` the SHA-256 of the bytes the call could read, `written`
the bytes a `writes` source wrote, as hex. `takeLog()` seals it with a SHA-256 over the schema
name, the binding-list hash and the entries. Replay refuses a log whose seal or binding-list
hash is wrong, answers sources from it, and requires every call, sink **and source**, to be
the next entry with the same name, arguments and readable bytes; `finish()` requires the log
to be used up. Checking the sources' requests is more than the proposal asks ("the same
sequence of sink calls"); it costs nothing and catches a divergence earlier.
The seal is tamper-evidence against accident, not against someone who reseals; a resealed
change is caught only where it changes what the module does (11 such changes are tested: 10 stop
with a ReplayError, one, bytes of an event, shows as different output and memory).

**C7. Record mode is the checked mode.** Only in record mode does the layer compare the
`writes` arena after the call with a copy taken before, and treat a change at or past the
returned count as a breach; in live mode that copy would be a cost on every poll. So a sloppy
platform function is caught when a recording is made, not in ordinary play.

**C7b. Several regions in the layer (r009, layer r002).** A profile function gets one byte array
for each `reads` region in order, then one for each `writes` region. The log entry keeps its
form: the digest is over the bytes of all `reads` regions one after another, and for a bind with
two or more `writes` regions the written bytes are all of them whole, one after another (their
lengths are in the binding list, so the split is fixed). The count checks of C7 and B7 are for
one `writes` region. Logs of modules with one region each way are what they were.

**C8. The layer is one fixed text plus the list** (`bindings_layer.template.mjs`). It carries
its own synchronous SHA-256 so that it runs the same in a page (where `crypto.subtle` is
asynchronous) and in Node; the runner checks it against Node's. The generated file is `.mjs`.

**C9. `Sh2WasmF64.instantiate(compiled, imports)`** takes an import object as a second argument
(it had one argument). `compile` also returns `effects`, `bindings` and `data`.

## D. Decisions: the text library

**D1. Which arena.** HLIR functions cannot take a region as a parameter. The library works on
one named scratch arena, `tx_buf`, by byte offsets, with `tx_take` (input to scratch) and
`tx_emit` (scratch to output) at the edges; a module copies from one of its own data arenas with
a three-line loop of its own (`tests/modules/text_demo.hlir` shows it). The alternative, a copy
of every function per arena made by a text tool, multiplies code for every arena that holds
text. The cost of the choice is one copy of the bytes worked on (about 4 fuel a byte).
The merging module declares `(arena tx_buf N (record (byte u8)))` itself: `merge_modules.py`
carries `fn` and `define` forms only.

**D2. `tx_put_fixed` rounding.** The exact binary value of x times 10^places, rounded to the
nearest integer, ties away from zero, computed with integers only (a 53-bit by 64-bit product
in 128 bits, then a shift), so it is exact for every x. Sign when x is below zero, also for
"-0.00"; none for minus zero. That is JavaScript's `toFixed`, which is why the check can demand
equality with it. Domain: places 0..19 and a rounded magnitude below 2^64; outside it the
function writes `ovf`, and `nan`, `inf`, `-inf` for those, instead of halting.

**D3. No halts.** No library function halts for any argument values while its ranges lie inside
`tx_buf`; a range outside is the ordinary index halt 4. Loop limits are 65,536, so `tx_buf` can
be at most that long.

## E. Open items

From the proposal:

- **O1 (r005: built as recommended here, section I). (native placement of data): not built; recommendation after reading the code generator.**
  If native kept a data arena in cells, 8 bytes a byte, a `reads` binding would see different bytes
  on the two targets. So native should pack too, and the packed bytes should **not** live among the
  cells. Put them in the program's `.text`, after the last function and the sin/cos library:
  - `emitlib` already does exactly this kind of thing: bytes written after the code, their position
    kept (`st libbase`), references recorded by `reloc_call` and filled in by `resolve_relocs`. Data
    needs one more kind of entry: `lea rax, [rip + d32]`.
  - `get` is then the constant bound check, `lea`, and a one-byte load; `getword` the same with an
    8-byte load. `word_cells` and `scale` are not involved.
  - `.text` is mapped read and execute, not write, so the bytes are read-only in fact. No start-up copy, no
    change to `st cells`, `rg base` or the arena frame, so a program without data keeps its bytes.
  - Cost: `mosaic_body_projector.py` must learn it. Today it refuses any `%rip` operand, requires the
    text to end in a function epilogue, and disassembles everything to the end. It would have to be told where
    the code ends (the data length can be read from a trailer) and allow this one `lea` form, whose
    target moves with the image. The older projector in `build_walk_kernels` was not read.
  The alternative, copying into cells at start, keeps the projector as it is but gives up packing,
  costs eight times the memory, and needs a copy step that a projected body does not have (the bridge
  calls it without the process wrapper). I do not recommend it. Read, not tried.
- **O2 (can the scanner take a quote): yes in the JS target**, as one token rule (A5). For the
  self-hosted scanner a literal is one lexeme (`qlit`), and `wdctx` tells the scanner when it stands in
  a data form's content list; bare hex items needed that too, because r002 reads `1a1c2c` as a bad number.
- **O3 (cost of i64 as BigInt): measured roughly, in Node only.** One loop pass with one
  three-argument sink call, on this machine, single timings: raw import about 30 ns with three `u64`
  and 20 to 25 ns with three `f64`; through the generated layer about 150 ns and 100 ns; in
  record mode about 700 ns (two runs gave 29/20/162/110/651 and 34/25/143/98/709; the latest
  is in `qualification/results.json`). These are not a benchmark and say
  nothing about browsers. They do say: the layer's generic wrapper costs more than the BigInt
  conversion, and at 0.15 microseconds a call a few thousand sink calls a frame are affordable,
  tens of thousands are not. A per-binding specialised wrapper would cut the layer's share; I
  did not build one.
- **O4 (audio worklet): not touched.**

New:

- **N1 (r005: closed by `(arena NAME N (bytes))`, section K). Writable byte arenas are missing.** A module can hold constant text packed (data) but
  can build text only in 8-bytes-a-byte arenas (`tx_buf`), and received bytes (`writes`) land in
  cell memory. Handing built text to a `reads` sink therefore gives the platform one byte in
  every eight. A packed writable arena (for example `(arena NAME N (bytes))`, with `put`,
  `get`, `putword`, `getword` as on the output stream) would close this and would make
  `reads output` unnecessary. It is the first thing I would add to the proposal.
- **N2 (closed in S3: `LANGUAGE-DELTA.json`). Diagnostics for S3.** The JS target refuses with messages. The self-hosted compiler
  reports a category and an offset; categories for the new refusals (the list is in
  `LANGUAGE-DELTA.json`) and the category for `(effects platform)` without `(target wasm)` are
  not assigned.
- **N3. Reserved words.** The proposal would reserve `data`, `bind`, `host`, `platform`,
  `sink`, `source`. In the 526 checked sources `data` is a parameter and local name in the
  game's `world-match-web.hlir` (18 tokens), `bytes` is a local name there and in the compiler's
  own source, `class` in two collected programs. None of the new forms needs a reserved word:
  `data` and `bind` are recognised as the head of a top-level form, `host` as the head of an
  expression or statement, the rest only inside `bind` and `data`. Recommendation: reserve
  nothing, or at most `bind` and `host`, which no checked source uses. The JS target reserves
  nothing (fixture `names_not_reserved` compiles to r003's bytes).
- **N4. One `reads` and one `writes` per bind.** Storage by text key, or a text draw with a
  style table, wants two readable arenas. Either allow a list, or keep the rule and pass
  sub-ranges of one arena by scalar arguments (what `profile/web-r001.md` assumes).
- **N5. Digest cost in record and replay.** The layer hashes the whole `reads` arena at every
  call, because it cannot know how much of it the call means. A megabyte vertex arena drawn in
  many batches would make recording slow. A convention (the last scalar argument is the byte
  count) or a declared length parameter would bound it.
- **N6. No guard against re-entry.** "A binding never calls back into the module" (5.3) is not
  enforced: the layer hands out the raw exports. A runner that owns `run` could set a flag.
- **N7 (S3: the compiler exists; adopting it is a separate step). The game's build cannot use any of this yet.** `build_one.py` needs r002 to accept the
  source and r003 to equal the JS target. Until S3, r004 modules exist only through
  `wasm/sh2-wasm-f64.js`.
- **N8. A page compiles first.** `instantiate` accepts bytes and compiles them synchronously,
  which is for Node and workers; a page should pass a `WebAssembly.Module` from
  `WebAssembly.compile`. Not tried in a browser.

## F. Recommended changes to the proposal

1. Section 4: say that a data arena is packed and where it sits; say ASCII plus escapes rather
   than "UTF-8 literal"; give both `hex` spellings; allow several literals.
2. Section 4 or a new 4b: add the packed writable byte arena (N1).
3. Section 5.1: a source must return; a `writes` count is in bytes and is the `u64` result;
   offset and length are `i32`; the parts of a bind have one order; restate the fuel rule as
   "every host call costs 1; a host statement costs that 1" (B6).
4. Section 5.2: replay also checks the sources' requests (C6).
5. Section 5.3: add the NaN rule (B8); say where halt 11 is raised (B7); name failure values.
6. Section 5.4: imports take the first function indices (B9), so "the module still exports
   what it exports today" is true of names, not of the index behind `run`.
7. Section 6: the section is also written for sealed modules with data; the hash is over the
   section bytes; the layer checks declared signatures because the engine cannot.
8. Section 9, decision 3: no reserved words (N3).
9. Section 8, item 3: "every refusal keeps its category and offset" cannot hold for the three
   accidental acceptances of the r003 JS target listed under "compatibility" in
   `LANGUAGE-DELTA.json`. S3: r002 and r003 refuse all three, so for the self-hosted compiler it holds.

## G. Stage S3 as built

`source/growable-compiler-v1.hlir` is r003's base source plus 28 functions (27,169 bytes more, comments
included). r002 compiles it without any table being raised: the compiler's arenas grow on demand.

- **Nothing new runs without `(target wasm)`.** The scanner's new rule, the lifting of data and bind
  forms, the platform effects word and the expression defines all test `wm mode`. That is why native
  results, refusals and offsets are r003's.
- **Data and bind forms are taken out first** (`wlift`): they are unlinked from the module's list and
  kept in tables, so r002's strict order of the other forms is checked as before while the new forms
  may stand anywhere, as in the JS target. A data form becomes a region just before the first arena
  written after it (`wdatas`), which gives the JS target's memory order. Binds are read when every arena and
  function name is known (`wbinds`).
- **The native pass types the new forms and leaves annotations; its bytes are thrown away**, as
  r003 already did for the whole program. Host calls (`whostbind`, phase 13 of `expression`) leave the
  binding's number in `anno`; no code is emitted for them.
- **Defines with host calls are copied at each use** (`wclone`). Annotations live on tree nodes, and
  the same define can name different locals in two functions, so sharing the node would be wrong.
  A path with more than 256 expansions is a circle and is refused.
- **Temporaries match by order.** `wenter` ticks before a host call's arguments; `whostcall` pushes
  the arena pairs, calls, and allocates the f64 temporary, then the count, as the JS target does.
- **Literals are decoded twice**, once to check and count, once into the data section (`wdbytes`), so
  no byte table is needed.
- `wmodule` adds the import types, the import section, the data section and the custom section, and
  every function index moves up by the number of bindings.

What the self-hosted compiler does not match is in `LANGUAGE-DELTA.json`
(`not_equal_to_the_js_target`): old rules of r002's front end, by the brief's rule. Whether
binding names should allow capitals (`drawArrays`) is worth a decision before `web-r001` is fixed: it needs
a scanner change that would also have to keep every old refusal.

## H. Not verified

- Nothing was run in a browser, on ARM, or on any engine but Node 22.16 / V8 on x64 Windows.
- r005: built, see I and J. The native side of the new forms: nothing is built (O1); r004 refuses them without `(target wasm)`.
- S3 compared 1500 random programs and 4500 mutants besides the fixtures; that is evidence, not proof, of equality
  for every program.
- The compiler's fuel limit: sources of several hundred kilobytes compile, but the edge moved slightly
  (`compatibility_self_hosted` in `LANGUAGE-DELTA.json`).
- The record and replay proof covers one scripted module (400 frames) and the small halt and
  fuel modules. No real platform function exists to try.
- The call costs under O3 are single timings.
- During development I corrected four of my own files in place before the first complete run
  (`lib/text.hlir`: one redundant test removed; `tests/modules/text_demo.hlir`: two unused
  locals removed; `tests/run.mjs`: one wrong expectation and two leftover lines) without
  keeping the earlier text. Later replacements are in `_retired/`.

## I. Constant bytes in a native program (r005, part A)

The bytes stand in `.text`, after the last function and the sin/cos library, one data form after
another, so they are readable, executable and not writable, as the code is. `get` is the bound check,
`lea rcx,[rip+d]`, `add rax,rcx` and a one-byte load; `getword` the same with an unaligned 8-byte load
from `at+7-7`. `(len A)` is a constant. They use no cells: `st cells` and every `rg base` are as if the
data form were not there. A program with a data or bind form ends with a tail that a tool can read:

| Place | What |
|---|---|
| after the code | the constant bytes, in the order of the data forms among the arenas |
| then | the binding list: the payload of the wasm section `mosaic.bindings`, version 1. Here an arena's offset counts bytes from the first cell, a data arena's from the first constant byte |
| last 48 bytes of `.text` | six u64: text offset of the constant bytes (the end of the code), text offset of the list, the list's length, the host table's cell (all ones: no table), the number of cells, the mark `MOSAICN1` |

A program with neither form has no tail and is r004's, byte for byte.

## J. Native platform contract

1. A native `(effects platform)` body reaches its platform through a **host table**: an array of
   function pointers, one for each `(bind ...)` in declaration order.
2. The table's address stands in the body's **host cell**: one u64 after the last arena, the last of
   the body's cells (`host_cell` and `cells` in the projector's evidence and the generated header).
   The carrier writes it before a run; the body never does.
3. Each entry is an ordinary **Win64 function**: the declared parameters in order (u64 as `uint64_t`, f64
   as `double`), then for each region of `(reads A ...)` a pointer and a byte length, then for each region
   of `(writes A ...)` a pointer and a byte length (r009: up to 4 regions in each list, so up to 16 more
   arguments). Results: none, `uint64_t` in rax, `double` in xmm0.
4. An arena's pointer and length are its memory as the wasm module shows it: 8 bytes a field for a
   record arena (r009: 8 bytes a cell, an array field being COUNT cells), packed for constant bytes and byte arenas. Constant bytes are read-only memory and not aligned.
5. **Halt 11**: no table (0), a null entry, or, for a binding with exactly one `writes` region, a count
   above the region's byte length (with two or more the result is not a count: B14). A program
   run by itself has no table, so its first host call ends it with exit code 11. Arguments are
   evaluated, and the call's fuel taken, before the table is looked at.
6. **Fuel**: as in wasm. A host call costs 1; an expression's is taken before its arguments; with none left
   the body halts 8 and the platform is not called.
7. An f64 result that is a NaN becomes 0xFFF8000000000000 before the body sees it.
8. **Around the call** the body aligns rsp to 16, leaves 32 bytes of shadow space, passes the fifth and
   later arguments on the stack, keeps its own state in registers Win64 callees preserve (rbp, r12, r13,
   r14) and on its stack, and saves and restores MXCSR.
9. **The host function must** return (no exception, longjmp or unwinding through the body: it has no unwind
   information), not call back into the same body, use the pointers only during the call, and write only
   values in range into u8, u32 and bool fields, zero-extended to 8 bytes.
10. The **order and content** of the calls are the wasm module's: for the same input and the same answers
    the same names, scalars and readable bytes, in the same order.

One thing the bridge has always blurred stays blurred: it gives a run's result as one number, minus the code
for a halt, so a body that *returns* 2^64 - k with k from 1 to 31 reads as halt k. The native proof reads
the wasm result the same way.

Point 9's last part is a promise, not a check. The wasm target has the same hole; what a module then
computes from an out-of-range field is not the same on both targets.

The generated header's member names are the binding's name and an underscore (`clock_ms_`), so that a
binding called `double` or `for` is still a C name.

### J2. Linux, and a host that loads the program as it is (r009)

The compiler lowers a module to the same code for Windows and for Linux; only the start-up code and
the container differ. So on Linux too a body calls its host with the Windows x64 convention (rcx, rdx,
r8, r9, 32 bytes of shadow space, the rest on the stack), and points 1 to 10 hold there word for word.
What differs is around the body, and none of it is in the compiler:

- **A host function** is declared `MOSAIC_HOST_ABI` (`native/mosaic-host.h`): `__attribute__((ms_abi))`
  with GCC or Clang on Linux, nothing on Windows. The C compiler then takes its arguments where the
  body puts them and keeps rsi, rdi and xmm6 to xmm15, which Win64 asks of a function and System V
  does not. The alternative, System V calls written by the compiler for a Linux target, would make
  the native code of a module differ between the two systems and spend compiler source on a second
  call sequence; an attribute in the host's C costs nothing in the compiler.
- **The bridge** is copied by `native/mosaic-loader.c` from `native/mosaic-bridge-bytes.h` into
  the same executable image as the body. Its bytes match the `.text` of `host-bridge.S` on Windows
  or `host-bridge-sysv.S` on Linux; those assembly files remain readable references and serve the
  older projected carrier route. On System V the arguments come in rdi, rsi, rdx, rcx; rbx, rbp
  and r12 to r15 are kept for the caller, and no xmm register needs saving. There is no shadow
  space or unwind table. No exception or longjmp may pass through the body or embedded bridge.
- **The loader** `native/mosaic-loader.c` (C11, both systems) takes the program file the compiler
  wrote, ELF or PE, and runs its entry function inside the host process: it copies the code into
  executable memory, makes each halt exit store its code and return in place of ending the process,
  and adds an entry sequence. It reads the fuel, the input and output extents and the number of cells
  from the start-up code, and the binding list (version 1 or 2) from the program's tail, so a host
  needs the file and its functions and nothing else: `mosaic_load`, `mosaic_bind` by name,
  `mosaic_run`. It needs two cells of its own after the module's.
- **The loader reads the body first (r010).** Before any byte runs, `mosaic_load` reads the code
  from the first function to the end of the code instruction by instruction, in C, on both systems,
  and refuses the program unless: every instruction is in a table of the forms the compiler emits for
  a body (opcodes with their allowed operand forms; read off the compiler's output for the
  examples, fixtures, modules and platform programs, and checked to hold the compiler's own code
  from its first function to its end: 339,505 bytes on Windows, 325,433 on Linux); the instructions run without a gap to the end
  of the code and the last is a ret or a jmp; a jump lands on an instruction of the body or on a halt
  exit 1 to 31 (32 with `(depth N)`); a direct call lands on a function of the body (an instruction
  that is the prologue `push %rbp; mov %rsp,%rbp`), the entry function among them; the only
  indirect transfer is the host call `call *%r11`, after the sequence the compiler writes for it
  (r11 loaded from the host table's cell and tested, loaded from the table at a binding index
  below the number of bindings and tested, then instructions that neither name r11 nor branch), no
  jump lands inside that sequence and no other instruction names r11; a rip-relative operand is only
  a `lea` of the first byte of a data form. Outside the table are system calls, interrupts,
  `hlt`, `ud2`, port I/O, far and other indirect transfers, `enter`/`leave`, segment, lock and
  address-size prefixes, x87 and privileged instructions. The start-up code is not run by the loader
  and is overwritten with `int3` in its copy.
- **What that check does not do.** It does not follow computed addresses. Loads and stores through a
  register (the compiler puts its index checks before them) and stack slots are not proven to stay
  in the cells or the frame, so a body written by hand within the table could still store over a
  return address or over the host table's cell and so reach code the check never read. The check
  closes the instructions and branches of the code against what the compiler does not write; it is
  the same kind of check as `mosaic_body_projector.py` makes for a Windows body (which also does not
  follow addresses), not a proof of memory safety. Tested: every native program of the examples,
  fixtures, modules, base fixtures and lib loads (Windows), and every Linux program of the kit's
  cases, hosts and examples (Linux); 345 changed bodies (foreign instructions at an instruction
  start, jumps out of the body, to exit 0 or into an instruction, calls that are not to a function,
  rip-relative operands, a host call or r11 outside its sequence, a changed sequence) are refused at
  their byte with their reason by the hosts of three platform programs, on both systems
  (`tests/r009_bindings.mjs`, `tools/linux-check.sh` step 6).
- The loader also bounds ELF base addresses, entry displacements and binding-tail offsets
  before pointer arithmetic. `tests/loader_header_bounds.mjs` checks valid load-only products
  and malformed container refusals on Windows and Ubuntu. This does not prove body memory safety.
- A C host still needs a C compiler, but the loader path links no assembly bridge on either
  system. The older projected carrier and typed demo still use GCC for their C code, but now
  write their bridge and carrier thunks as bytes. `qualify.py --no-gcc` checks the core and
  standalone programs without them. The compiler writes a complete program by itself for a
  module run by itself.

`native/host_demo.c` is a host for the two platform examples; `tools/native_host_cases.mjs` generates
hosts for modules with binds of 0, 1, 2 and 4 regions each way and up to 22 arguments. Each prints the
calls, the halt, the fuel spent and the output; the text is compared with the same module run as
WebAssembly, on Windows by `tests/r009_bindings.mjs` and on Linux by `tools/linux-check.sh`.

Not carried over to the projector route's own test carrier (`native/carrier.c`, `tests/native_kit.py`):
it drives one region each way, as before. `mosaic_body_projector.py` and `host_header.py` read a
version 2 list; that code was written with this change and has not been run.

The r011 `system` effect uses the same host-call ABI and binding list. Its standalone runtime
reserves two cells after the host-table cell and fills them with the in-image console read and
write shims. Those shims use the existing Win64 process dispatcher over `KERNEL32` or Linux
`read` and `write` system calls. The process wrapper skips its usual read-to-EOF stage in this
mode; the module reads when it calls `console_read`. The WebAssembly form keeps declared imports
for the same calls. Earlier modes emit the same program bytes as before.

## K. Writable packed byte arenas (r005, part C)

`(arena NAME N (bytes))`: N bytes, one byte of memory each, zero at the start, kept from run to run
like any arena. Its one field is `byte`, a u8. `get`, `put`, `getword`, `putword` work as on
the output stream; an index, or for a word index + 7, outside N halts 4, although the space is rounded up
to 8. `(len NAME)` is refused, as for every arena. `reads` and `writes` bindings take it: byte length N,
stride 1. N is 1 to 16,777,216 (natively 65,536 without `(profile sh2)`), and a program's arenas together are held to
the then-current 3,300,000 cells, a byte arena counting N/8 rounded up. No word is reserved: `bytes` is read only as the
head of an arena's content. The JS target (`wasm/sh2-wasm-f64.js`) was extended first and is the
specification; the unextended copy is `_retired/s5-c/sh2-wasm-f64.js`.

## L. Decisions taken

No one was asked; each is for the user to confirm or change.

- **The host table's address stands in a cell, not in a register.** r15 or rbx could have carried it, but
  then the bridge must load it, and every bridge and wrapper of the game would change. With a cell
  the game's `bridge.S` works unchanged, and a program run by itself finds 0 there without any new
  start-up code. Cost: 8 bytes of cells and one load a call. The body could not overwrite it: no arena reaches the cell.
- **Halt 11 for a missing table or function**, not a refusal at load: the brief asks for it. A carrier that
  wants the check at load can compare the table with the binding list.
- **MXCSR is saved and restored around each call.** Win64 makes its control bits the callee's duty; a game
  function that leaves flush-to-zero on would change the body's arithmetic silently. Two instructions a call.
- **The NaN rule and the count check are emitted natively as in wasm**, so a replay means the same on both.
- **The binding list is the wasm section's payload**, in the program's tail, so that one reader and one format
  serve both. Its hash differs from the wasm section's, because offsets are the target's own.
- **`native_compiler` and inspect builds keep r004's refusals**: a compiler built from that source has a
  different arena model (arenas that grow), which I did not extend.
- **The byte arena's form is `(arena NAME N (bytes))`**, the spelling N1 proposed. `(record (byte u8))` keeps its
  8-byte cells, so no old program changes.
- **A byte arena may be 16 MB**, more than the 2,097,168 records of an ordinary arena, because it costs an eighth.
- **Byte arena names follow r002's rule for arenas** (no words of the language). The JS target is more liberal, as it is
  for record arenas; listed as a divergence.
- **A get of a byte arena is not a new form inside a `define`**: only host calls and constant data make a define an
  expression, as in r004.
- **`tests/run.mjs` compares with r004's JS target where r003 refuses** a source and for r004's own test sources: the game's
  folder now holds modules with r004's forms, and against r003 alone the runner fails on them.
- **`qualify.py` compares with r004**, not r003, and its native rule for sources r004 refused is: the
  result must be what the wasm target says of the same source, at the same place.

## M. Not verified (r005)

- No game build was made with r005. The web game's platform modules ran natively with made-up inputs
  and a scripted platform, not in the game. The carrier is a console program; the demo ran under the game's own `bridge.S`, not under the game's build scripts.
- 20,438 native runs with 203,914 logged host calls equal the wasm runs. That is evidence, not proof.
- One machine, one gcc, one Node. No Windows on ARM. No control-flow guard, no shadow stacks (CET): the body
  is called and calls through plain pointers.
- Host functions that call back, throw, or write out-of-range values are outside the contract and were not tried.
- The cost of a native host call was not measured.
- Fuel edge of the compiler itself (150,000,000): on generated programs of about 480 KB, r005 accepts natively 2,967
  functions where r004 accepts 2,970, with `(target wasm)` 2,842 where r004 accepts 2,842. A source at the very edge may be refused (exit 8) that little earlier.
