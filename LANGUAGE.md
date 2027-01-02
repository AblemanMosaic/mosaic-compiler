# Tessera: language reference (profile `sh2`, Mosaic Compiler r018)

Tessera is the language the Mosaic Compiler compiles: the S-expression core of the Mosaic HLIR
family (HLIR: Human-Legible / High-Level Intermediate Representation). The family also holds
Calima, an indented surface that lowers to Tessera (see `calima/`). Source files end in `.hlir`.

A Tessera module is a bounded computation: bytes in, bytes out, a fuel limit, fixed tables, no
other effect unless it declares one. The same source gives the same output, halt code and fuel
count as a Windows x64 program and as a WebAssembly module.

**What is authoritative.** `wasm/sh2-wasm-f64-strict.js` (the "JS target") is the executable
reference: `strictFrontEnd` holds every refusal rule and `compile` the typing and meaning of
every form. This document describes it; `LANGUAGE.json` holds the same facts for tools. Where
the compiler program and the JS target differ, section 17 lists it. Every statement below about
behaviour was checked by running it on the JS target and on the native compiler.

This is the language as of r008. Since r006 it gained, in r008: the counted loop `for`
(section 7.1), require codes given by name (section 7.2), and one reading of f64 literals in
all three implementations (section 4). r007 changed no rule of the language. r009 adds `for`
over every integer type (section 7.1), the optional bound on call depth, `(depth N)`
(section 12.1), and region parameters, by which one function serves several arenas
(section 6.1).

## 1. A tour

`examples/02_bytes.hlir`, a complete module that writes its input reversed:

```
(module reverse (profile sh2) (entry main)
 (fuel 1000) (effects bounded_stream) (input 64) (output 64)
 (fn main (params) (locals (n u64) (i u64)) (returns u64)
  (block
   (assign n (len input))
   (while 64 (lt i n) (block
    (put output byte i (get input byte (sub (sub n i) (u64 1))))
    (assign i (add i (u64 1)))))
   (return n))))
```

The header says: at most 1000 fuel, no effects but the two byte streams, at most 64 input bytes
and 64 output bytes. `main` takes nothing and returns the number of output bytes. Locals start
at zero. The loop may run 64 times at most. Every operand is typed: `(u64 1)` is a u64 literal,
`i` and `n` are u64, a stream byte is a u8.

With Node alone (the JS target compiles to WebAssembly and runs it):

```js
const fs = require("fs");
const W = require("./wasm/sh2-wasm-f64-strict.js");
const compiled = W.compile(fs.readFileSync("examples/02_bytes.hlir", "latin1"));
const run = W.instantiate(compiled).run(Buffer.from("abc"));
console.log(run.halt, Buffer.from(run.output).toString(), run.used);   // 0 cba 13n
```

`run` returns `{halt, output, used}`: the halt code (0 = completed), the output bytes (none
after a halt) and the fuel spent (a BigInt). `compiled.bytes` is the WebAssembly module.

With the compiler program (source on stdin, program on stdout; use `cmd`, not a PowerShell pipe):

```
node tools/bootstrap.mjs . build/mosaic-compiler.exe
cmd /c "build\mosaic-compiler.exe < examples\02_bytes.hlir > reverse.exe"
cmd /c ".\reverse.exe < in.txt > out.txt"
```

A compiled program reads its input from stdin, writes the output to stdout and exits with the
halt code (0 = completed): with `abc` in `in.txt`, `out.txt` holds `cba` and the exit code is 0.
If the first line of the source is `(target wasm)` the compiler writes the WebAssembly module
instead, byte for byte the module the JS target gives. A source that is refused gives no
program and a non-zero exit code (section 15); `node tools/explain.mjs FILE.hlir` says why.

`examples/` is a ladder of 22 programs, each run by `node examples/run.mjs`.

## 2. Lexical rules

| Item | Rule |
|---|---|
| Characters | space, tab, line feed, carriage return and printable ASCII (0x20..0x7e). Anything else is refused, in comments too. |
| Comment | `;` to the end of the line |
| Lists | `(` ... `)`; the whole source is one `(module ...)` list |
| Word | `[a-z][a-z0-9_]*`: lower case only, no dash, starts with a letter |
| Number | a token that starts with a digit or `-`; its characters are digits `.` `e` `+` `-`; at most 64 characters. A token that starts with a point is not a number: `.5` is refused (12), write `0.5` |
| Quote | `"..."`, closed on its line; legal only as an item of `(bytes ...)` or `(hex ...)` in a `data` form |
| Name | a word that is not reserved |

Reserved words (83; `STRICT_RESERVED` in the JS target):

```
module profile entry fuel effects bounded_stream input output arena record fn params locals
returns block assign put if while require return call get len cap cast u8 u32 u64 bool true
false f64 f64bits fdiv add sub mul udiv urem band bor bxor shl lshr define ffma andthen
orelse getword putword fsqrt ffloor fceil ftrunc fround fabs fnegate itof utof ftoi fsin
fcos eq lt not bnot and or i32 i64 cadd csub cmul sdiv srem ashr get32 put32 for copy geta
puta
```

The ten from `i32` to `put32` are reserved since r006, `for` since r008, and `copy`, `geta` and
`puta` since r009. A newly reserved word is the one way a revision may break an older source:
a source that used `for` as a name compiled before r008 and is refused (13) now, and one that
used `copy`, `geta` or `puta` as a name compiled before r009. Not reserved, because they are read by position:
`target wasm data bytes hex bind host class sink source reads writes platform system sh2 byte depth
read`.

There are four namespaces: arenas (with `input`, `output` and data names); functions; binds;
variables and defines. A function, an arena and a variable may share a name. Inside a function
a parameter or local hides a define of the same name.

## 3. Module header

```
(module NAME
 (profile sh2) (entry FN) (fuel N) (effects bounded_stream|platform|system) (input N) (output N)
 (depth N)                             required if calls are recursive
 arena and define forms, in any order
 fn forms, to the end of the module)
```

| Form | Parts | Rule |
|---|---|---|
| `(profile sh2)` | 2 | the only profile. A module without this form is not Tessera `sh2`: see the base profile below |
| `(entry FN)` | 2 | FN is a function with no parameters that returns `u64` |
| `(fuel N)` | 2 | 1..150,000,000 |
| `(effects WORD)` | 2 | `bounded_stream`: no imports. `platform`: at least one `bind`. `system`: the two declared console bindings (section 14.1) |
| `(input N)` | 2 | 1..2,097,168: the most input bytes a run may be given |
| `(output N)` | 2 | 1..2,097,168: the size of the output stream |
| `(depth N)` | 2 | optional for an acyclic call graph; required for recursion. 1..500: the most calls that may be active at once (section 12.1) |

Order rule. The six header forms come first, in exactly this order, each once. Then `(depth N)`,
if the module has one: directly after `(output N)`, once. Then `arena` and
`define` forms in any order. Then `fn` forms and nothing else; at least one. `data` and `bind`
forms are the exception: they may stand anywhere after NAME, even between or after functions.
A function may call a function defined after it. One module per file; nothing may follow it.

`(target wasm)` is not part of the language. It is a line before the module that asks the
compiler program for WebAssembly output; the JS target does not read it. Refusal offsets count
it (14 bytes with its line feed).

The base profile. The compiler program also reads a module whose header starts at `(entry FN)`,
with no `(profile sh2)`: the profile it had before `sh2`, kept because its tests and tools
still use it. It is the same language with smaller limits (fuel and loop limits 5,000,000;
input, output and each arena 65,536; 131,072 cells; 48 functions), and it exists natively only:
`(target wasm)` refuses such a module (21) and the JS target refuses it with
`no (profile sh2): ...`. It reads `(depth N)` as `sh2` does. This document describes `sh2`:
always write `(profile sh2)`.

`(target map)` (compiler r007) is the other such line: the compiler reads the module as it would
for a native program and writes that program's source map instead of the program: the 8 bytes
`MOSMAP01`, the end of the code as an 8-byte number (low byte first), then for every function
and statement, in source order, three such numbers: the offset of its form in the source (the
13 bytes of the line included), the offset in the program of the first byte of its code, and
one past its last. A source refused natively is refused the same way with this line.
`tools/sourcemap.mjs` reads it; for WebAssembly the same tool takes the map from the JS target
(`compile(text).sourceMap`).

`(target map2)` (compiler r009) asks for the same map with the expressions. It is the 8 bytes
`MOSMAP02`, the end of the code, then for every function, statement and expression, in source
order, four 8-byte numbers: the kind (0 a function, 1 a statement, 2 an expression) and the
three numbers of `MOSMAP01` (the source offset includes the 14 bytes of this line). The entries
of kind 0 and 1 are the entries of `(target map)`, and the program is the same bytes whichever
line asks.

| Finer map rule | |
|---|---|
| What has an entry | every expression the program evaluates: a form, at its opening parenthesis, and a name (a parameter, a local, `true`, `false`, a define's name), at its first character |
| What has none | a word that is not evaluated: a region's or a field's name, the variable of `assign` and `for`, a loop limit, a require code. Nothing inside a define's form: the name that stands for it at the use is the entry |
| Range | the bytes that evaluate the expression. It lies inside the range of its statement and holds the ranges of its operands, which follow one another in the order they are evaluated (the order they are written) |
| Own code | the bytes of the range outside the operands' ranges: the operation itself, an index check, the fuel of a `host` expression, the test and the count of `(depth N)` in a call. A `cast` that changes no bits has none: its range is its operand's |
| `for` | FROM and TO have entries; the test and the step are code of the statement |
| The three targets | the same entries (kind and source offset) for the same source; the ranges are each target's own |

For WebAssembly the JS target returns the finer map as `compile(text).sourceMapFine`: entries
`{kind, source, from, to}` with kind `"fn"`, `"statement"` or `"expression"`, in source order;
every range starts and ends between two instructions. `compile(text).sourceMap` is unchanged.
`node tools/sourcemap.mjs --fine` prints either (`tests/r009_finemap.mjs`).

"Parts" counts every item of a form, the head word included: `(fuel 1000)` has 2 parts.

## 4. Types and values

| Type | Values | Literal | Zero value |
|---|---|---|---|
| `u8` | 0..255 | `(u8 N)` | 0 |
| `u32` | 0..4294967295 | `(u32 N)` | 0 |
| `u64` | 0..18446744073709551615 | `(u64 N)` | 0 |
| `i32` | -2147483648..2147483647 | `(i32 N)` | 0 |
| `i64` | -9223372036854775808..9223372036854775807 | `(i64 N)` | 0 |
| `bool` | `true`, `false` | the words `true` and `false` | `false` |
| `f64` | IEEE 754 binary64 | `(f64 DECIMAL)`, `(f64bits N)` | +0.0 |

There is no implicit conversion of any kind, between any two types. Both operands of an
operator have the same type; an argument has exactly its parameter's type. Convert with `cast`,
`itof`, `utof`, `ftoi` (section 8.6).

Integer literals. Plain decimal digits, at most 20, no leading zero, inside the type's range.
No hex, no underscores, no `+`. An unsigned literal has no sign: `(u64 -1)` is refused. A signed
literal may start with `-`; `-0` is refused.

f64 literals. An optional `-`; then digits with at most one point anywhere among them, and at
least one digit in all; then an optional exponent: `e`, an optional `+` or `-`, digits.

| Accepted | Refused |
|---|---|
| `0` `1` `1.5` `-1.5` `0.1` `00.5` `1.50` | `1..2` `1.5.` (two points), `-` `-.` (no digit) |
| `1.` `1.e5` `-1.` `-.5` (no digit is needed on either side of the point) | `.5` `.e5` (refused by the scanner, 12: a number token starts with a digit or `-`) |
| `1e5` `1e+5` `1e-5` `1.5e-0` `1e0005` | `1E5` `+1` `1.5e` `1e+` `e5` `0x1p3` `inf` `nan` |
| `-0` `-0.` (negative zero) | values that do not round to zero or a normal number: `1e309`, `1e-310`, `5e-324` |

The value is the nearest binary64, ties to even. The largest literal is
`1.7976931348623157e308`, the smallest non-zero magnitude `2.2250738585072014e-308`. At most 40
digits, counted from the first digit that is not 0: leading zeros do not count (`0.`, fifty
zeros, `1` is one digit), trailing zeros do (`1.` and sixty zeros is refused). The JS target,
the compiler with `(target wasm)` and the native compiler read a literal alike since r008, also
in a define that is never used; before r008 `1.` and `-.5` were accepted natively only.
`(f64bits N)` is the f64 whose 64 bits are the integer N
(0..18446744073709551615): the way to write an infinity (`(f64bits 9218868437227405312)`), a
NaN or a subnormal. `(f64bits 4609434218613702656)` is 1.5.

## 5. Arenas, records, byte arenas, data

All storage is declared in the header. A region is one of:

| Region | Declared by | Fields | Memory |
|---|---|---|---|
| `input` | `(input N)` | `byte` (u8) | N bytes; a run sees the first `(len input)` of them |
| `output` | `(output N)` | `byte` (u8) | N bytes |
| record arena | `(arena NAME N (record (FIELD TYPE) ...))` | as declared, any of the 7 types; `(FIELD TYPE COUNT)` is a fixed array (section 5.1) | N records, 8 bytes a cell whatever its type: one cell a plain field, COUNT an array field |
| byte arena | `(arena NAME N (bytes))` | `byte` (u8) | N bytes, packed |
| data | `(data NAME (bytes "text" ...))` or `(data NAME (hex ITEM ...))` | `byte` (u8) | its bytes, read-only |

| | `get` | `put` | `getword` `get32` | `putword` `put32` | `(len R)` | `(cap R)` | An index is in range below |
|---|---|---|---|---|---|---|---|
| `input` | yes | refused | yes | refused | bytes given to this run | N | `(len input)` |
| `output` | yes | yes | yes | yes | refused | N | N |
| record arena | yes | yes | on a u8 field | on a u8 field | refused | N | N |
| byte arena | yes | yes | yes | yes | refused | N | N |
| data | yes | refused | yes | refused | its length | its length | its length |

Rules:

- A record arena has 1 to 3,600,000 records and at least one field; field names are unique in
  the record. A byte arena has 1 to 16,777,216 bytes. Arena and data names are unique together;
  `input` and `output` cannot be used.
- Everything starts at zero. A native program is one run. One WebAssembly instance keeps its
  memory from run to run: arenas keep their contents (also what a halted run wrote before it
  halted), and so does the output area.
- There are no record values: a record is addressed by its index, field by field, and no
  variable holds one. `copy` moves a whole record from one place to another (section 5.1,
  r009). There are no pointers. A function names the regions it uses, or takes them as region parameters
  (section 6.1, r009), which are names for regions and not values.
- Data text: printable ASCII, with the escapes `\0` `\n` `\"` `\\` `\xHH`. Several literals are
  joined. A hex item is an even number of hex digits, bare (`1a2b`) or quoted, either case. A
  data form cannot be empty.

### 5.1 Array fields and whole records (r009)

A field written with a count is a fixed array: `(FIELD TYPE COUNT)`, COUNT a plain number
1..65536. Every record of the arena holds COUNT cells of TYPE for it. `copy` moves a whole
record, arrays included, or a run of bytes (`examples/22_records.hlir`):

```
(arena body 64 (record (id u64) (pos f64 3) (tag u8 8)))
(arena name 32 (bytes))

(puta body pos i (u64 2) (f64 1.5))            cell 2 of pos in record i
(assign z (geta body pos i (u64 2)))
(copy body (u64 0) body i)                     record i, its 12 cells, to record 0
(copy output (u64 0) name (u64 4) (u64 8))     8 bytes of name, from byte 4, to the output
```

| Form | Is | Operands | Halts |
|---|---|---|---|
| `(geta R FIELD INDEX SUB)` | expression of the field's type | R a record region, FIELD an array field, INDEX and SUB u64 | 4 |
| `(puta R FIELD INDEX SUB VALUE)` | statement | those, and VALUE of the field's type | 4 |
| `(copy DST DI SRC SI)` | statement | DST and SRC record regions with the same fields; DI and SI u64 | 4, 8 |
| `(copy DST DI SRC SI COUNT)` | statement | DST and SRC byte regions; DI, SI and COUNT u64 | 4, 8 |

Array fields:

- Size and place. A record has one cell for each plain field and COUNT cells for each array
  field, in the order written, and a cell is 8 bytes whatever its type. A record of `body`
  above is 1 + 3 + 8 = 12 cells, 96 bytes; the arena is 64 x 12 cells of the module's cells
  (section 16). The cells of an array lie one after another at the field's place in the
  record.
- `geta` and `puta` reach one cell. INDEX is evaluated and checked against the region's
  extent; then SUB is evaluated and checked against COUNT; then, for `puta`, VALUE is
  evaluated. Either check that fails halts 4. A sub-index never reaches a neighbouring field
  or record.
- `get`, `put`, `getword`, `putword`, `get32` and `put32` are refused (15) on an array
  field; `geta` and `puta` are refused (15) on a plain field and on a byte region. `(f u64 1)`
  is an array of one cell and not the plain field `(f u64)`.
- The count is part of a record shape (section 6.1): a parameter `(t (record (id u64) (pos f64
  3) (tag u8 8)))` takes `body`, and no arena whose `pos` has another count.

`copy`:

- Records. DST and SRC are record arenas or record region parameters with exactly the same
  fields: the same names, types and counts in the same order. That is decided when the module
  is compiled (refused, 15, otherwise). They may be two arenas or the same one, and DI may
  equal SI. Every cell is copied with all its 64 bits: an f64 keeps its bits, a NaN its
  payload.
- Bytes. DST is `output`, a byte arena or a `(bytes)` parameter; SRC is any byte region:
  `input`, `output`, a byte arena, a data form, a `(bytes read)` or `(bytes)` parameter.
  With B the bound of a region (its extent; for `input` the bytes given to the run) the range
  is inside when COUNT is at most B and the index at most B - COUNT; nothing wraps, whatever
  the operands. A COUNT of 0 moves nothing and is in range with an index up to and including
  B. The ranges may overlap: the result is as if every source byte were read before any is
  written.
- Order. DI, SI and COUNT are evaluated left to right. Then the destination is checked, then
  the source: halt 4. Then the fuel for the bytes is taken: halt 8. Then the bytes move. A
  copy that halts has written nothing.
- Fuel. A copy costs its statement's 1, and 1 more for each full 64 bytes: for a record of C
  cells floor(C / 8), fixed when the module is compiled (nothing more below 8 cells); for
  bytes floor(COUNT / 64). When less fuel is left than that, the copy halts 8 with all fuel
  spent. The cost is the same on every target.
- A record is still not a value. No variable, parameter, result or expression has a record
  type, a function does not return a record, and there are no nested records (section 18).
  `copy` names two places.
- A module that uses none of these forms compiles to the bytes it compiled to before.

How it is compiled. In WebAssembly a copy is one `memory.copy` instruction (bulk memory
operations); a module without a `copy` has none. Natively a record copy is `rep movsq` and a
byte copy a loop over single bytes, from the last byte when the destination lies above the
source. `tests/r009_records.mjs` holds both to a model written in JavaScript.

## 6. Functions and variables

```
(fn NAME (params (P TYPE) ...) (locals (L TYPE) ...) (returns TYPE)
 (block STATEMENT ... (return EXPR)))
```

| Rule | |
|---|---|
| Parts | exactly 6: `fn`, the name, `params`, `locals`, `returns`, one `block` |
| Parameters | 0 to 12. Each is a value of any type, `(P TYPE)`, or a region, `(P SHAPE)` (section 6.1) |
| Locals | any number; zero (`false`, +0.0) at every call, recursive calls included |
| Names | parameters and locals of a function share one namespace, no duplicates |
| Assignment | `(assign V EXPR)` to a value parameter or a local; a define or a region parameter cannot be assigned |
| Result | every function returns a value of its declared type (any of the 7 types) |
| Body | the block's last statement is a `return`; a `return` inside an `if`, `while` or `for` does not count |
| Calls | `(call F ARG ...)` is an expression only. To drop a result, assign it to a local |
| Recursion | allowed, direct and mutual, with `(depth N)` and a passing resource certificate; a call may name a function defined later (section 12) |
| Entry | no parameters, returns `u64`: the number of output bytes, at most `(output N)` |

`(define NAME LITERAL)` names a literal: `(define half (f64 0.5))`.

| Define rule | |
|---|---|
| Value | one literal form: `u8`, `u32`, `u64`, `i32`, `i64`, `f64` or `f64bits`. Not `true`/`false`, not an expression, not another define's name |
| Place | among the arenas, before the first function; used in any function |
| Count | at most 256; names unique among defines |
| Use | wherever an expression may stand. Not where a plain number is required: a loop limit, an extent. The one exception (r008): a define that holds `(u64 N)`, N 12..31, may be named as a require code (section 7.2) |
| Exception | a define may hold an expression that contains a `host` call, or a `len`, `get` or `getword` of a data form. It is written out, and evaluated, at each use |

### 6.1 Region parameters (r009)

A parameter written with a shape in place of a type takes a region, so that a function is
written once for several arenas (`examples/21_regions.hlir`):

```
(fn fill (params (dst (bytes)) (c u8)) (locals (i u64)) (returns u64)
 (block
  (for 64 i (u64 0) (cap dst) (block (put dst byte i c)))
  (return (cap dst))))

(assign n (call fill names (u8 32)))        names: (arena names 48 (bytes))
(assign n (call fill output (u8 46)))
```

| Shape | The argument is the name of | Or, passed on, the caller's | Forms through the parameter |
|---|---|---|---|
| `(bytes read)` | `input`, `output`, a byte arena, a data form | `(bytes read)` or `(bytes)` parameter | `get`, `getword`, `get32`, with the field `byte`; the source of a byte `copy` |
| `(bytes)` | `output`, a byte arena | `(bytes)` parameter | those, and `put`, `putword`, `put32`, `cap`; the destination of a byte `copy` |
| `(record (FIELD TYPE) ...)` | a record arena declared with exactly these fields: the same names, types and array counts in the same order | record parameter with the same field list | `get` and `put` of its plain fields; `getword`, `putword`, `get32`, `put32` on a plain `u8` field; `geta` and `puta` of its array fields; `copy` of a record; `cap` |

Rules:

- Substitution. A call behaves as a call of a copy of the function in which the parameter's
  name is replaced by the name of the region passed: the same output, the same halts, the same
  fuel. The kit holds every program to this against the module written with one copy for each
  region (`tests/r009_regions.mjs`).
- Bounds. An index through a parameter is in range exactly where it is in range for the region
  passed (section 5): below its extent, and for `input` below the bytes given to the run.
  `getword` and `putword` need 8 bytes inside, `get32` and `put32` 4. Anything else halts 4,
  and as for a named region the index is checked before the value of a `put` is evaluated.
- What is only read stays so, and that is decided when the module is compiled. A `put`,
  `putword` or `put32` through a `(bytes read)` parameter is refused, and so is `input`, a data
  form or a `(bytes read)` parameter as the argument of a `(bytes)` parameter. No run can write
  the input or a data form through a parameter.
- Shapes are matched when the module is compiled. A record arena is never a byte region, not
  even one whose only field is a `u8` named `byte`; a byte region is never a record. A field
  read or written through a record parameter is one of the shape's fields, with its type. A
  field of a shape may be an array, `(FIELD TYPE COUNT)` (section 5.1): the count is part of
  the shape, and a shape of more than 4,000,000 cells is refused (18), since no arena has it.
- A region parameter is not a value. It stands only as the region of the forms in the table and
  as an argument of a `call`, at a place where the called function's parameter has a shape.
  Everywhere else it is refused (15): it cannot be assigned or assigned to, returned, compared,
  cast, computed with, used as an index, a condition or a loop variable, or given to `host`. A
  local cannot have a shape and a function cannot return one. The entry has no parameters, so
  every region reaches a function from a name written in some call.
- `(cap P)` is the extent of the region passed, for a `(bytes)` or record parameter. `(len P)`
  is refused for every region parameter and `(cap P)` for a `(bytes read)` one: such an
  argument may be the input, of which a run reads `(len input)` bytes and not its extent. Pass
  the count as a `u64` parameter beside the region.
- Names. A region parameter shares the function's namespace of parameters and locals, and
  inside the function it hides a region of the same name. (A value parameter or local does
  not: regions and values are different namespaces.) The expression of a define that reads a
  data form means that data form wherever it is used, also in a function with a region
  parameter of the same name. Field names of a record shape are unique and not reserved
  words.
- A region parameter counts as one of the 12 parameters. A region argument evaluates nothing;
  the value arguments are evaluated left to right as before.
- Passing a region costs no fuel. A function may pass its region parameters on, to itself too,
  to any depth; `(depth N)` counts such calls like any others.
- A platform binding names the regions it reads or writes in its `bind` form (section 14); a
  region parameter cannot be named there.
- A module without a region parameter compiles to the bytes it compiled to before.

How it is compiled. There is one body for a function, whatever it is called with, so a source
map has one entry for each function and statement as before. A region parameter is passed as
two words the source cannot name: the bound an index is tested against, and the address of
the region. In WebAssembly they are two parameters of the function, an i64 and an i32;
natively two words of the frame. The module's exports and the native program's interface are
unchanged.

## 7. Statements

| Statement | Parts | Operand types | Fuel | Halts |
|---|---|---|---|---|
| `(assign V EXPR)` | 3 | EXPR has V's type | 1 | |
| `(put R FIELD INDEX VALUE)` | 5 | INDEX u64, VALUE the field's type | 1 | 4 |
| `(putword R FIELD INDEX VALUE)` | 5 | u8 field, INDEX u64, VALUE u64 | 1 | 4 |
| `(put32 R FIELD INDEX VALUE)` | 5 | u8 field, INDEX u64, VALUE u32 | 1 | 4 |
| `(puta R FIELD INDEX SUB VALUE)` | 6 | an array field, INDEX and SUB u64, VALUE the field's type (r009, section 5.1) | 1 | 4 |
| `(copy DST DI SRC SI)` | 5 | record regions with the same fields, DI and SI u64 (r009, section 5.1) | 1, plus 1 for each full 8 cells of the record | 4, 8 |
| `(copy DST DI SRC SI COUNT)` | 6 | byte regions, DI, SI and COUNT u64 (r009, section 5.1) | 1, plus 1 for each full 64 bytes | 4, 8 |
| `(if COND (block ...) (block ...))` | 4 | COND bool | 1, plus the branch taken | |
| `(while LIMIT COND (block ...))` | 4 | LIMIT a number 1..150,000,000, COND bool | 1, plus 1 a test, plus the body | 9 |
| `(for LIMIT VAR FROM TO (block ...))` | 6 | LIMIT a number 1..150,000,000, VAR a parameter or local of an integer type T, FROM and TO of type T | 2, plus 1 a test, plus the body and 1 a pass | 9 |
| `(require COND)` | 2 | COND bool | 1 | 10 |
| `(require COND CODE)` | 3 | CODE a number 12..31, or the name of a define that holds `(u64 N)`, N 12..31 | 1 | CODE |
| `(return EXPR)` | 2 | the function's return type | 1 | |
| `(host NAME ARG ...)` | 2+ | a sink bind's parameter types | 1 | 8, 11 |

- Both branches of an `if` are compulsory; an empty one is `(block)`.
- A `(block ...)` is not a statement: it stands only as a function body, a branch or a loop
  body.
- Statements after a `return` in the same block are allowed and never run.
- `put`: the index is evaluated and checked before the value is evaluated. `puta`: the index,
  then the sub-index, each checked before the next operand is evaluated.
- `copy`: all its operands are evaluated, then both places are checked, then the fuel for the
  bytes is taken, then the bytes move: a copy that halts has written nothing.
- In every statement and expression operands are evaluated left to right, so the leftmost
  operand that halts decides the halt code.

### 7.1 The counted loop (r008; every integer type in r009)

`(for LIMIT VAR FROM TO (block STATEMENT ...))`, VAR of the integer type T, is defined as

```
(assign VAR FROM)
(while LIMIT (lt VAR TO) (block STATEMENT ... (assign VAR (add VAR (T 1)))))
```

and compiles to exactly the bytes of that assign and that while, on every target. So a `for`
adds no meaning of its own: whatever the two statements do, it does. `(T 1)` is the literal 1
of VAR's type: `(u64 1)` for a `u64` variable, `(i32 1)` for an `i32` one.

| Part | Rule |
|---|---|
| LIMIT | a plain number 1..150,000,000, as for `while`: not a define, not an expression |
| VAR | a parameter or a local of type `u8`, `u32`, `u64`, `i32` or `i64` (before r009: `u64` only). Not `bool`, not `f64`, and not a define |
| FROM, TO | expressions of VAR's type, exactly: nothing is converted |
| the block | any statements, also none: `(block)` |

What follows from the definition:

- FROM is evaluated once. TO is evaluated again before every pass: a TO that changes while the
  loop runs changes where it ends.
- The body may assign VAR; the increment then adds 1 to what the body left.
- After the loop VAR holds the value that failed the test: TO when the loop counted up to it,
  FROM when FROM was not below TO (there is no pass then, but VAR is assigned).
- The test is the `lt` of VAR's type: unsigned for `u8 u32 u64`, signed for `i32 i64`
  (`(for 8 t (i32 -3) (i32 4) ...)` runs t = -3 .. 3).
- The increment is the `add` of VAR's type: it wraps to the type's width. The test is false
  for the greatest value of the type whatever TO is, so a loop never wraps by itself: counting
  up to TO = the greatest value ends with VAR equal to it. A wrap happens only when the body
  itself sets VAR to the greatest value; the increment then gives the least value (table
  below), and the loop goes on from there if that is below TO.
- LIMIT passes are allowed. If the test is true again after that, halt 9. An inner loop gets
  its full limit on every pass of the outer one.
- A `return` in the body ends the function; it does not count as the function's last `return`.
- Fuel: 2 for the statement itself (the assign and the while), 1 for each test, the failing
  one included, and for each pass the body's statements plus 1 for the increment (section 12).

| VAR's type | Test | Greatest value: no pass from it | One more than it (only if the body sets it) |
|---|---|---|---|
| `u8` | unsigned | 255 | 0 |
| `u32` | unsigned | 4294967295 | 0 |
| `u64` | unsigned | 18446744073709551615 | 0 |
| `i32` | signed | 2147483647 | -2147483648 |
| `i64` | signed | 9223372036854775807 | -9223372036854775808 |

A consequence for the narrow types: a `u8` loop cannot make more than 255 passes without the
body's help, and `(for 300 b (u8 0) (u8 255) ...)` visits 0..254, never 255. To visit every
value of a type, count in a wider one and cast in the body.

To count in `f64`, count in an integer type and convert in the body: `(itof i)`. A loop that
counts down, or by another step, is written with `while`. See `examples/17_for.hlir` and
`examples/19_for_types.hlir`.

### 7.2 Require codes by name (r008)

In `(require COND CODE)`, CODE is a number 12..31 or the name of a `define` that holds
`(u64 N)` with N in 12..31:

```
(define too_long (u64 12))
...
(require (lt n (u64 5)) too_long)      ; the bytes of (require (lt n (u64 5)) 12)
```

The name compiles to the same bytes as the number. The define stays an ordinary u64 value
elsewhere. Only defines are looked up: a parameter or local is not a code, and one with the
name of a define does not hide the define in this place. Refused: a name that no define has
(14), a parameter or local name (14), a define of another type or one that holds an expression
(15), a value outside 12..31 (17). Only a plain name that is not a reserved word is looked up:
a code that is a parenthesised form, a reserved word such as `true`, or a number with a sign
is refused as a bad number (17), as before r008. See `examples/18_named_codes.hlir`.

The JS target reports the names it met: `compile(text).haltNames` is an object from each code
to the list of names used for it, for example `{"12":["too_long"]}` (empty when no require
names its code). A tool can use it to print a halt by name.

## 8. Expressions

Below, *int* is any of `u8 u32 u64 i32 i64`, *uint* is `u8 u32 u64`, *sint* is `i32 i64`. "T, T"
means both operands have the same type T and, unless stated, so has the result.

### 8.1 Literals and names

| Form | Result |
|---|---|
| `(u8 N)` `(u32 N)` `(u64 N)` `(i32 N)` `(i64 N)` | that type |
| `(f64 DECIMAL)` `(f64bits N)` | f64 |
| `true` `false` | bool |
| a parameter, a local | its type |
| a define's name | the type of its literal |

### 8.2 Arithmetic

| Form | Operands | Result | Halts | Meaning |
|---|---|---|---|---|
| `(add A B)` `(sub A B)` `(mul A B)` | T, T; T int or f64 | T | | integers wrap to the width of T; f64 is IEEE |
| `(cadd A B)` `(csub A B)` `(cmul A B)` | T, T; T int | T | 5 | halt when the exact result does not fit T |
| `(udiv A B)` `(urem A B)` | T, T; T uint | T | 6 | unsigned quotient and remainder |
| `(sdiv A B)` | T, T; T sint | T | 6, 5 | quotient toward zero; the least value by -1 halts 5 |
| `(srem A B)` | T, T; T sint | T | 6 | remainder with the sign of A; the least value by -1 is 0 |
| `(fdiv A B)` | f64, f64 | f64 | | IEEE; a zero divisor gives an infinity or a NaN, no halt |

### 8.3 Bits and shifts

| Form | Operands | Result | Halts | Meaning |
|---|---|---|---|---|
| `(band A B)` `(bor A B)` `(bxor A B)` | T, T; T int | T | | |
| `(bnot A)` | T int | T | | complement within the width of T |
| `(shl A COUNT)` | T, T; T int | T | 7 | bits shifted out are lost |
| `(lshr A COUNT)` | T, T; T uint | T | 7 | zeros come in |
| `(ashr A COUNT)` | T, T; T sint | T | 7 | the sign bit comes in |

The count has the type of the value. A count that is not below the width (8, 32, 64) halts 7;
a negative signed count does too.

### 8.4 Comparison and logic

| Form | Operands | Result | Meaning |
|---|---|---|---|
| `(eq A B)` | T, T; any type | bool | f64: a NaN equals nothing, -0 equals 0 |
| `(lt A B)` | T, T; T int or f64 | bool | signed for sint, unsigned for uint; f64: false if either is a NaN |
| `(not A)` | bool | bool | |
| `(and A B)` `(or A B)` | bool, bool | bool | **both sides are always evaluated** |
| `(andthen A B)` | bool, bool | bool | B is evaluated only when A is true |
| `(orelse A B)` | bool, bool | bool | B is evaluated only when A is false |

There is no `ne`, `le`, `gt` or `ge`: write `(not (eq a b))`, `(not (lt b a))`, `(lt b a)`,
`(not (lt a b))`. `(and false X)` still evaluates X: if X halts, the statement halts
(`examples/16_short_circuit.hlir`).

### 8.5 f64 maths

| Form | Operand | Result | Halts | Meaning |
|---|---|---|---|---|
| `(fsqrt X)` | f64 | f64 | | a negative operand gives a NaN |
| `(ffloor X)` `(fceil X)` `(ftrunc X)` | f64 | f64 | | |
| `(fround X)` | f64 | f64 | | nearest integer, ties to even: 2.5 gives 2, 3.5 gives 4 |
| `(fabs X)` `(fnegate X)` | f64 | f64 | | sign bit only |
| `(fsin X)` `(fcos X)` | f64 | f64 | 5 | Mosaic's own; halt when the magnitude of X is 1647100 or more, an infinity or a NaN |
| `(ffma A B C)` | f64, f64, f64 | f64 | | A*B+C with one rounding |

f64 results have the same bits on both targets, `fsin`, `fcos` and NaNs included: an operation
that produces a NaN gives the first NaN operand made quiet, or else the default NaN
0xFFF8000000000000.

### 8.6 Conversion

| Form | Operand | Result | Halts | Meaning |
|---|---|---|---|---|
| `(cast T X)`, T and X int | any int | T | | the low bits of X's 64-bit form (zero-extended if unsigned, sign-extended if signed); never halts |
| `(cast f64 X)` | u64 | f64 | | the f64 with those 64 bits: not a conversion of the value |
| `(cast u64 X)` | f64 | u64 | | the 64 bits of X: not a conversion of the value |
| `(utof X)` | u64 | f64 | | the unsigned value, rounded to nearest |
| `(itof X)` | u64, i32 or i64 | f64 | | the value as a signed 64-bit integer: `(itof (u64 18446744073709551615))` is -1.0 |
| `(ftoi X)` | f64 | u64 | 5 | truncates toward zero; the result is the signed value's 64 bits (-1.9 gives 18446744073709551615); halts for a NaN and unless -2^63 <= X < 2^63 |

No other cast exists: nothing casts to or from `bool`, and f64 converts only with u64. Examples:
`(cast u8 (u32 4000000000))` is 0; `(cast u64 (i32 -2))` is 18446744073709551614;
`(cast i32 (u32 4000000000))` is -294967296; `(cast i64 (u32 4000000000))` is 4000000000.

### 8.7 Regions

| Form | Operands | Result | Halts | Meaning |
|---|---|---|---|---|
| `(get R FIELD INDEX)` | INDEX u64 | the field's type | 4 | one field of one record; one byte of a stream |
| `(getword R FIELD INDEX)` | u8 field, INDEX u64 | u64 | 4 | 8 bytes from INDEX, low byte first |
| `(get32 R FIELD INDEX)` | u8 field, INDEX u64 | u32 | 4 | 4 bytes from INDEX, low byte first |
| `(geta R FIELD INDEX SUB)` | an array field, INDEX and SUB u64 | the field's type | 4 | cell SUB of an array field of one record (r009, section 5.1) |
| `(len input)` `(len DATA)` | | u64 | | bytes given to this run; length of a data form |
| `(cap R)` | any region | u64 | | the declared extent, a constant |

R is a region's name or, since r009, a region parameter of the function (section 6.1). Through
a parameter the forms halt as they do for the region passed; `(cap P)` is that region's extent
(not for a `(bytes read)` parameter) and `(len P)` is refused.

### 8.8 Calls

| Form | Operands | Result | Fuel |
|---|---|---|---|
| `(call F ARG ...)` | exactly F's parameter types, in order; where F's parameter has a shape, the name of a region that fits it (section 6.1) | F's return type | what F's statements cost |
| `(host NAME ARG ...)` | a source bind's parameter types | the bind's return type | 1 |

In a module with `(depth N)` a `call` that would make more than N calls active halts 32
(section 12.1). The arguments are evaluated first.

## 9. Checked versus wrapping arithmetic

| | 200 + 100 as `u8` | 2147483647 + 1 as `i32` | 0 - 1 as `u64` |
|---|---|---|---|
| `add` `sub` `mul` | 44 | -2147483648 | 18446744073709551615 |
| `cadd` `csub` `cmul` | halt 5 | halt 5 | halt 5 |

Wrapping is the default because it is what hashes, checksums and counters modulo 2^n mean. Use
the checked forms wherever a wrapped value would be a wrong answer (sizes, sums, indexes):
`examples/04_checked.hlir`. Narrowing with `cast` never halts: check the range first if it
matters.

## 10. Signed integers

`i32` and `i64` are two's complement (r006). `add sub mul` wrap; `cadd csub cmul` halt 5 on
overflow; `lt` is signed; `band bor bxor bnot shl cast eq` take them; `itof` converts them.
`udiv urem lshr` do not take them: use `sdiv srem ashr`, which take only signed types.

| Expression | Value |
|---|---|
| `(sdiv (i32 -7) (i32 2))` | -3 (toward zero) |
| `(srem (i32 -7) (i32 2))` | -1 (sign of the dividend) |
| `(sdiv (i32 7) (i32 -2))`, `(srem (i32 7) (i32 -2))` | -3, 1 |
| `(ashr (i32 -7) (i32 1))` | -4 (rounds down) |
| `(sdiv (i32 -2147483648) (i32 -1))` | halt 5 |
| `(srem (i32 -2147483648) (i32 -1))` | 0 |
| `(shl (i32 1) (i32 31))` | -2147483648 |

There is no negation form: write `(sub (i32 0) x)`, or `csub` to halt on the least value. To
store a signed value in bytes, cast it: `(put32 output byte at (cast u32 x))`; to read one,
`(cast i32 (get32 input byte at))`. See `examples/05_signed.hlir`.

## 11. Streams and word access

A run is given `(len input)` bytes, at most `(input N)`. The entry function writes the output
stream and returns how many of its bytes are the output. Reading `input` at or beyond
`(len input)` halts 4, even below N. `output` can be read back.

`getword`/`putword` (u64, 8 bytes) and `get32`/`put32` (u32, 4 bytes) work on any region whose
field is a u8, at any byte index, low byte first (little-endian), with no alignment rule. The
whole word must lie inside the region: otherwise halt 4, also when INDEX + 7 would pass 2^64.
On a record arena with a u8 field a word is 8 (or 4) consecutive records.

## 12. Fuel, loop limits and recursion

| What | Fuel |
|---|---|
| each statement executed (an `if` or `while` statement itself included) | 1 |
| each evaluation of a `while` condition, the last (false) one included | 1 |
| a `for` statement: its assign and its while | 2 |
| each test of a `for`, the last (false) one included | 1 |
| each pass of a `for` | the body's statements, plus 1 for the increment |
| each `host` call | 1 (a host statement costs that 1 only; a host expression costs 1 more than its statement) |
| a `copy` statement (r009) | its 1, and 1 more for each full 64 bytes copied: a record of C cells floor(C / 8) more, COUNT bytes floor(COUNT / 64) more |
| expressions, and calls of the module's own functions | nothing beyond the statements they execute |

A statement, loop test or host call that finds no fuel left halts 8, and so does a `copy` that
finds less left than its bytes cost; it copies nothing. A run that needs exactly `(fuel N)`
completes. Worked count, `examples/07_fuel.hlir` (`(fuel 20)`, copy the input):

```
(while 16 (lt i (len input)) (block (put ...) (assign ...)))   (return i)
```

For k input bytes: the `while` statement 1, the test k + 1 times, two body statements k times,
the `return` 1: 3k + 3. Five bytes cost 18 and complete. Six would cost 21: the run halts 8
with 20 spent.

A `for` costs what its assign and its while cost. Worked count, `examples/17_for.hlir`
(`(fuel 200)`, sum the input bytes):

```
(for 16 i (u64 0) (len input) (block (assign sum ...)))   (putword ...) (put ...) (return ...)
```

For k input bytes: the `for` statement 2, the test k + 1 times, in each of the k passes the
one body statement and the increment, then three statements: 2 + (k + 1) + 2k + 3 = 3k + 6.
Three bytes cost 15, none cost 6, sixteen cost 54. The same module written with the assign and
the while spends the same. Seventeen bytes are one pass more than the limit of 16: the run
halts 9 with 2 + 16 + 32 + 1 = 51 spent.

Loop limits. `(while LIMIT COND BODY)` and `(for LIMIT VAR FROM TO BODY)` may run the body
LIMIT times. If the test is true again after that, halt 9. LIMIT is a plain number in the
source, 1..150,000,000: not a define, not an expression. The count starts at zero each time the
statement is reached, so an inner loop gets its full limit on every pass of the outer one.

Every run therefore ends: by `return` from the entry, or by a halt. There is no unbounded loop.

Recursion is accepted on every target when the module declares `(depth N)` and passes the
call-stack resource check. Fuel also bounds work (a call costs at least its `return`).

### 12.1 The bound on call depth (r009)

`(depth N)`, N a plain number 1..500, stands directly after `(output N)`. It is required
for a recursive call graph and optional for an acyclic one.
With it:

- A call is active from the moment its function is entered until that function returns. Only
  calls made with `(call F ...)` count. The entry function as the run starts it does not
  (it is depth 0), nor does a `host` call, nor `fsin`, `fcos` or `ffma`.
- At most N calls may be active at once. A `(call F ...)` reached while N are active halts 32.
  The arguments of the call are evaluated first, left to right, so a halt in an argument comes
  before it.
- The count goes down when a call returns. Calls one after another do not add up, and neither do
  calls that are arguments of a call: in `(call f (call g x))` the call of g has returned before
  the call of f is made. A `(call main)` from inside the module counts like any other call.
- Every call counts, a small helper's too: a function that calls itself k deep and then calls a
  helper has k + 1 calls active (`examples/20_depth.hlir`).
- The test costs no fuel: a run spends the same fuel with the form and without it. Whichever of
  fuel and depth is met first ends the run. Fuel is taken statement by statement, so a statement
  that finds no fuel left halts 8 before a call inside it can halt 32; a run given exactly the
  fuel of the statement whose call is one too many halts 32.
- Every run starts at zero: a WebAssembly instance run again after a halt, of any code, counts
  from zero again.
- A module without the form still compiles to its earlier bytes when its call graph is acyclic.

How it is compiled. In WebAssembly the count is a fourth global (an i32, not exported). Each
call site tests it, adds 1 before the call and takes 1 off after it, and the exported `run` is
a function added after the module's own that sets the count to 0 and calls the entry: a host
needs to do nothing. Natively the count is one more cell after the arenas, tested and changed
in place at each call site.

The r017 resource rule checks every accepted `sh2` module before emitting either target.
It assigns each function a policy weight of `256 + 12 × (nodes in its function form +
nodes in all define values)` bytes. Without `(depth N)` it adds weights along the longest
call path and refuses a cycle. With `(depth N)` it finds the heaviest path of at most N
calls below a function. An estimate above 524,288 bytes is refused in category 18. The same rule
applies to native Windows, native Linux and WebAssembly. The compiler emits the previous
bytes for accepted modules. `tests/r009_depth.mjs` covers recursive refusals, large frames,
the exact depth halt and target agreement.

This estimate covers call frames, not the module's declared storage or the
runtime's own stack use. Fixed boundary cases passed with a 2 MiB native stack
budget on the Windows and Ubuntu hosts in `SUPPORTED-HOSTS.md`; a Core case
with 131,072 declared cells overflowed a deliberately reduced 1 MiB Windows
stack. The estimate is not a proof for every source or a different WebAssembly
engine. The declaration of up to
4,000,000 cells remains a separate storage limit. The standalone Linux runtime maps
storage frames larger than 5.1 MB outside the process stack; smaller frames still use
the process stack. A 3.6-million-cell module at 500 calls passed on Ubuntu and
WebAssembly. The Core conformance profiles
apply smaller storage and syntax limits for portable modules (section 19).

## 13. Halts

A halt stops the run at once. A halted run has no output: the JS runner returns
`{halt: CODE, output: empty, used}`; a native program writes nothing and exits with CODE.

| Code | Meaning | Raised by |
|---|---|---|
| 4 | index out of range | `get put getword putword get32 put32`; `geta puta` (the index, the sub-index); `copy` (either place) |
| 5 | value not representable | `ftoi` (NaN, out of range); `fsin fcos` (domain); `cadd csub cmul` (overflow); `sdiv` (least value by -1) |
| 6 | division by zero | `udiv urem sdiv srem` |
| 7 | shift count not below the width | `shl lshr ashr` |
| 8 | fuel exhausted | any statement, loop test or host call; a `copy` with less fuel left than its bytes cost |
| 9 | loop limit exceeded | `while`, `for` |
| 10 | `require` without a code | `(require COND)` |
| 11 | platform contract breach | a source with exactly one `writes` region that reports more bytes than the region holds; natively also a missing host |
| 12..31 | `require` with that code | `(require COND CODE)`, the code a number or a define's name |
| 32 | call depth exceeded (r009) | `call`, in a module with `(depth N)`: one more call than N would be active |

32 is the first code above the require codes. The lower codes that no form raises are not
free: 2 is the input outcome below, and a native program exits 3 when the operating system
fails a call it makes (measured on Linux: a program started with its standard output closed
exits 3).

Two outcomes that are not halts of the module, the same on both targets since r009:

| Case | Native program | JS runner, `run(input)` |
|---|---|---|
| more input than `(input N)` bytes | exits 2, writes nothing | `{halt: 2, output: empty, used: 0}`: nothing runs, and the instance (its memory, its arenas) is as it was |
| the entry returns more than `(output N)` | exits 11, writes nothing | `{halt: 11, output: empty, used}` |

The result of the entry is read as a u64, so a result of 2^63 or more is "more than
`(output N)`" on both. `runLength(length)`, for a caller that wrote the input itself, returns
`{result, used}` with `result` the output length or minus the code: -2 and -11 in these cases,
and -32 for the depth halt, as for every halt.

Names for the codes 12..31. A module that names its require codes (section 7.2) tells the JS
target what they are called: `W.compile(text).haltNames` is an object from the code to the
names used for it, in the order met, `{"12":["too_short"],"13":["bad_magic"]}`. The halt
itself is the number, in `run(...).halt` and as the exit code of a native program; the names
are in no compiled program.

## 14. Platform bindings

A sealed module, `(effects bounded_stream)`, has no imports. A module that calls its host says
`(effects platform)` and declares each function it calls. `examples/14_platform.hlir`:

```
(bind fetch (class source) (params (limit u64)) (returns u64) (writes inbox))
(bind show (class sink) (params (count u64)) (reads outbox))
(bind ticks (class source) (params) (returns u64))
```

and, with several regions in one binding (r009), `examples/23_multi_bind.hlir`:

```
(bind load (class source) (params (limit u64)) (returns u64) (writes keys vals))
(bind store (class sink) (params (count u64)) (reads title keys sums))
```

| Part | Rule |
|---|---|
| Shape | `(bind NAME (class C) (params (P T) ...) [(returns T)] [(reads A ...)] [(writes A ...)])`, the parts in this order; C is `sink` or `source`, T is `u64` or `f64` |
| `sink` | takes values, returns nothing; no `returns`, no `writes`. `(host NAME ...)` is a statement |
| `source` | must have `returns`. `(host NAME ...)` is an expression |
| `(reads A ...)` | 1 to 4 regions (one before r009), each an arena or a data form: the host may read them during the call |
| `(writes A ...)` | 1 to 4 regions (one before r009), each an arena, not a data form: the host may write them; the bind returns `u64` |
| one `writes` region | the host fills it from its first byte and the result is the count of bytes written |
| two or more | the host may write any byte of each, and the result is a plain `u64`: it is not a count and nothing checks it |
| Halt 11 | the count of a bind with exactly one `writes` region is above that region's size in bytes |
| Regions | named by their module-level names: not `input`, not `output`, not a region parameter. A region stands once in a list; it may stand in both lists |
| NaN | an f64 result that is a NaN reaches the module as the default NaN |
| Fuel | 1 a call, taken before the arguments are evaluated; with none left the module halts 8 and the host is not called |
| Effects | `platform` needs at least one bind; `bind` or `host` under `bounded_stream` is refused |

Why the result is not a count with two or more `writes` regions. One number cannot say how
much of each of several regions was written, and reading it as the count of the first would
leave the others unchecked while taking the result away from a host that wants to return
something else (how many records it gave, a status). So the rule that can be checked is kept
where it has a meaning, one region and one count, and with more the module checks what it
needs itself, as `examples/23_multi_bind.hlir` does with a `require`. What stays checked for
every binding: the host gets each region's own offset and length, and a recording holds every
`writes` region whole, so a replay puts back the same bytes.

Refused: more than 4 regions in a list (18); a region twice in one list (19); a data form,
`input` or `output` in `writes`, `input` or `output` in `reads` (15); a name that is no region,
a region parameter among them (14); `(reads)` or `(writes)` without a region, the parts out of
order or twice (16); `writes` on a sink or with a result that is not `u64` (15). A parameter
of a bind is a `u64` or an `f64`: a shape there is refused (15), and so is a region given to
`host` as an argument (14; 15 for a region parameter).

What the host sees. In WebAssembly each bind is an import `mosaic_platform.NAME`. A `u64`
arrives as a BigInt, an `f64` as a number; after the declared parameters come, for each region
of `reads` in the order written and then for each region of `writes`, the region's byte offset
in the module's memory and its byte length. A record
arena is seen as its memory: 8 little-endian bytes a cell, record after record, and in a
record the fields in the order declared, an array field `(FIELD TYPE COUNT)` as its COUNT
cells one after another (section 5.1); byte arenas and data as their bytes. The stride in
`mosaic.bindings` is the bytes of one record, 8 times its cells. Natively the host is a table of
function pointers, and a function gets a pointer and a byte length where the import gets an
offset and a length; a `platform` program run by itself has no table, so its first host call
halts 11. A C host runs the compiled program inside itself, on Windows and on Linux
(`native/mosaic-loader.h`, `native/host_demo.c`; GCC builds the C host).

A module with a `bind` or `data` form carries the custom section `mosaic.bindings`: a version
byte, the effects class, then each binding (name, class, parameter types, result type, the
arenas it reads and writes with offset, byte length and stride) and each data form (name,
offset, length). The version is 1, and the bytes are those of r008, unless some bind has two or
more regions in a list: then it is 2, and each list is written as a count and its arenas.
`tools/make_bindings.mjs` reads both and generates a checked JavaScript layer with record and
replay; its function for a binding gets one byte array for each region, in the same order. The full contract, the native table and the open points are in
`DESIGN-NOTES.md` (sections B, C and J); `profile/web-r001.md` is a draft vocabulary of names.

### 14.1 Standalone system console (r011)

`(effects system)` lets a native program call the operating system from its own executable.
It declares these first two bindings, in this order:

```
(bind console_read (class source) (params) (returns u64) (writes INCOMING))
(bind console_write (class source) (params) (returns u64) (reads OUTGOING))
```

`INCOMING` is one packed byte arena. `OUTGOING` is one packed byte arena or constant `data`
form. Each call transfers at most that region's full byte length and returns the number of
bytes transferred. `console_read` returns zero at end of input. The usual one-region rule
halts 11 if a read reports more bytes than `INCOMING` holds. A program can check a short write
using the result of `console_write`, as `tests/system_console.hlir` does.

The standalone Windows runtime calls `KERNEL32`'s `ReadFile` and `WriteFile`; the Linux runtime
uses its `read` and `write` system calls. The runtime does not consume standard input before
`main` in this mode, so a program can read while it runs. A program returning zero emits only
what its console calls wrote. This mode needs no C host, assembler or linker. It retains the
language's fuel, loop, arena and call-depth bounds.

WebAssembly uses the same `mosaic_platform.console_read` and `mosaic_platform.console_write`
imports as other declared bindings. The WebAssembly embedder supplies those calls; the
native standalone runtime supplies them itself. Other binding names or signatures under
`system` are refused (20, or an earlier bind-shape category). Existing `bounded_stream` and `platform` programs retain their
compiled bytes.

An optional binding is `(bind clock_ms (class source) (params) (returns u64))`.
It returns whole milliseconds from a monotonic clock with an unspecified epoch: Windows uses
`GetTickCount64`, Linux uses `clock_gettime(CLOCK_MONOTONIC)`, and WebAssembly calls the
embedder's `mosaic_platform.clock_ms`. The value can differ between systems and runs; a
program can compare elapsed values. A Linux clock failure returns zero. This binding has no
regions or parameters. `tests/system_clock.hlir` uses it in a standalone program.

The optional file input binding is:

```
(bind file_read (class source) (params) (returns u64) (reads PATH) (writes CONTENT))
```

`PATH` is one data form or packed byte arena of at most 4096 bytes. Its final byte must be
zero, within the declared region. `CONTENT` is one writable packed byte arena. The call opens
the path for reading, reads at most `CONTENT`'s length once, closes the handle, and returns the
number of bytes read. An invalid path, open/read error or end of file returns zero. A missing
terminator returns zero without reading beyond `PATH`. The usual one-region check halts 11 if
a callback reports more than `CONTENT` can hold. Relative paths use the process working
directory. Use ASCII paths for the same behavior on Windows (`CreateFileA`) and Linux
(`openat`); other names follow each operating system's path encoding. WebAssembly imports
`mosaic_platform.file_read` with arguments `(pathPointer, pathLength, contentPointer,
contentLength)` and requires its embedder to supply the file effect. `tests/system_file.hlir`
is a complete native example.

The optional process argument binding is:

```
(bind arg_read (class source) (params (index u64)) (returns u64) (writes ARGUMENT))
```

`ARGUMENT` is one writable packed byte arena. Index zero names the first user argument;
the executable path is excluded. The call copies one UTF-8 argument including its final NUL
and returns the number of bytes copied. An empty argument returns one. A missing index, a
buffer too small for the entire argument and its NUL, or an OS error returns zero and writes
nothing. Native programs read their process arguments directly. The WebAssembly embedder
supplies `mosaic_platform.arg_read(index, outputPointer, capacity)` and returns the same byte
count. `tests/system_args.hlir` exercises this contract.

The optional file output binding is:

```
(bind file_write (class source) (params) (returns u64) (reads PATH CONTENT))
```

`PATH` is a data form or packed byte arena of at most 4096 bytes; its final byte must be NUL.
`CONTENT` is a data form or packed byte arena. The call creates or truncates the named file,
writes at most the declared content length once, closes the handle and returns the number of
bytes written. An invalid path or OS error returns zero. A short write returns its actual
count, which the program should check. Relative paths use the process working directory;
ASCII paths behave the same on Windows and Linux. WebAssembly imports
`mosaic_platform.file_write(pathPointer, pathLength, contentPointer, contentLength)`;
the embedder supplies the file effect. `tests/system_save.hlir` writes and reads back a file
without GCC.

The optional window binding is:

```
(bind window_io (class source) (params) (returns u64)
  (reads WINDOW_COMMAND) (writes WINDOW_EVENT))
```

The command must be a packed byte arena of exactly 2608 bytes; the event must
be a packed byte arena of exactly 48 bytes. The first command word selects
an operation. `WINDOW-ABI.md` defines the remaining words and return values.
WebAssembly imports `mosaic_platform.window_io`. The Windows native target
supports opening, waiting, polling, filling, drawing a label and closing.
The Linux target emits a raw X11 client for the same operations and reads
MIT cookies from Xauthority. The complete `apps/window_counter.hlir` runs on
both native targets. Label coordinates pack signed x in bits 16..31 and
signed y in bits 0..15. See the [window contract](WINDOW-ABI.md) for
event and rendering checks, font placement and display limits.

The experimental native body call binding is:

```
(bind native_exec (class source) (params) (returns u64)
  (reads IMAGE) (writes STATE))
```

`IMAGE` is a packed byte arena of at most 1,572,864 bytes. `STATE` is a record
arena with one `u64` field per record and at least six records. Its first four
words are the projected image's 16-byte-aligned entry offset, fuel, input length
and total body-cell count. The body cells begin at word four. The arena needs at
least `4 + total body cells + 2` words. A successful call returns one and
replaces words zero, one and two with output length, fuel left and halt code.
An invalid extent, entry or operating-system mapping returns zero. Windows
uses `VirtualAlloc`, `VirtualProtect` and `VirtualFree`; Linux uses `mmap`,
`mprotect` and `munmap`. Both copy the image into writable memory, make it
readable and executable before calling it, then release it. WebAssembly imports
`mosaic_platform.native_exec(imagePointer, imageLength, statePointer,
stateLength)` with the same mutable state layout.

The first callback form is limited to a validated body with exactly one
no-parameter `u64` source binding or one no-parameter sink binding. When
`STATE` has at least `total body cells + 11` records, word `total + 6` equal
to one requests this form. Word `total + 7` is the descriptor's host-cell
index, word `total + 8` is the `u64` response, word `total + 9` receives the
call count, and word `total + 10` holds the one-entry function table. The
native shim installs that table into the body host cell before calling it.
A second bounded form uses word `total + 6` equal to two and supports a
one-binding source with one `u64` scalar parameter, no regions, and a `u64`
result. Word `total + 8` holds a response count from one to 64. Responses
occupy words `total + 11` onward; the next equally sized area receives each
call's first scalar argument. `STATE` needs at least `total + 11 + 2 * count`
words. Word `total + 9` receives the actual call count. The Tessera runner
refuses a count that differs from the response count, including tape exhaustion.
The caller must check the descriptor's binding count and signature first.
A third form uses word `total + 6` equal to three for two to 320 declared
bindings with no parameters or regions and `u64` results. The native shim
generates a 320-entry callback table in writable memory, protects it as
executable, then installs it in the host cell. For a tape of `count` calls,
`STATE` needs `total + 330 + 3 * count` words: the 320 table entries start
at `total + 10`, responses start at `total + 330`, observed binding indices
follow the responses, and expected indices follow those. The Tessera runner
checks call count and observed order against the expected indices. Its 88-byte
result reports the first two observed indices in the final 16 bytes for this
form, or the first two scalar arguments for the second form.

Mode four replays a single writable byte region of up to 64 bytes across at
most 64 calls. Mode five adds a 320-entry callback table and up to 64 ordered
records with mixed scalar and `f64` parameters and results. Each record is 93
`u64` words: expected binding index, return bits, `f64` return flag, scalar
argument count (at most 12), `f64` mask for the first four argument slots,
read pointer slot (or 16 for none), read offset and length, write pointer slot
(or 16), write offset, capacity and fill length, read base flag (zero for body
state, one for image), 12 expected argument words, one shim-owned image-length
word, three reserved words, 32 words of write bytes and 32 words of expected
read bytes. Read and write lengths are each at most 256 bytes. Mode five uses
words `total + 330` for mismatch count, `total + 331` for the mapped image
base, `total + 332` through `total + 347` for captured argument slots,
`total + 348` through `total + 351` for floating registers, and records from
`total + 352`. The shim fills record word 25 with the mapped image length.
`STATE` needs
at least `total + 352 + 93 * count` words. The runner checks the call count,
binding indices, argument bits, readable bytes and writable extent, and
reports mismatch count in the first extra result word. Callbacks return the
recorded scalar or `f64` bits and synchronously fill the writable region.
`apps/native_body_runner.hlir` exercises all five forms with response files.

Mode six handles larger indexed callback tapes. It accepts zero to 1024 calls,
up to 256 scalar arguments per call, and up to four readable and four writable
regions per binding. Each call has a 64-word record: binding index, return
bits, `f64` return flag, scalar count, first-four `f64` mask, read count,
write count, the scalar-tail payload offset, 12 expected scalar words, four five-word read
descriptors, and four six-word write descriptors. A read descriptor holds
argument slot, base flag (body or image), byte offset, length, and payload
offset. A write descriptor holds argument slot, body byte offset, capacity,
fill length, payload offset, and a reserved word. Argument slots run from
zero to 255 for scalar comparisons; region pointer and length pairs use slots
zero to 27. Scalar words after the first 12, expected read bytes and write
payloads share one packed tail of up to 1,000,000 bytes. Bit 63 of the `f64`
mask word enables a 32-byte NaN mask at the scalar-tail offset. A set bit for
a scalar `f64` argument accepts any NaN bit pattern, matching the reference
host's normalized NaN log; all other scalar bits compare exactly. When the
mask is present, spilled scalar words follow its 32 bytes. Each descriptor's
payload offset and length must stay within that tail.

With mode word `total + 6` equal to six, `STATE` uses `total + 7` for the
host-cell index in its low 32 bits. Its high 32 bits are zero for a full
callback table, one through 320 to remove that table slot minus one, or 321
to leave the host cell null. `STATE` uses `total + 8` for record
count, `total + 9` for actual calls, `total + 330` for mismatch count,
`total + 331` for the mapped image base, `total + 332` through `total + 359`
for captured argument slots, `total + 360` through `total + 363` for floating
registers, `total + 364` for mapped image length, `total + 365` for payload
length, and `total + 366` for the payload base pointer filled by the shim.
Records start at `total + 367`; the packed tail follows the records. The
state arena needs at least `total + 367 + 64 * count + ceil(payload length / 8)`
words. The standalone runner reads a callback file containing three little
endian `u64` words (mode, count, payload length), the records, then the tail
padded to eight bytes. It refuses a call-count mismatch or any callback
mismatch. `apps/native_sequence_runner.hlir` accepts an optional fourth
header word for the table choice, then runs up to 400 frames of one body with
its arena cells kept. It emits frame results and a bounded final body-cell
dump for independent arena hashes. A 920-call body with a 9,600-byte
read/write region and a binding with two regions each way pass on Windows and
Linux. The sequence runner also matches the accepted carrier corpus and typed
demo; WebAssembly records callback tapes and Python packs the indexed records.

This binding is a **trusted qualification-carrier facility**. The caller must
first run the Tessera body validator on the raw compiler output and project
that accepted body to `IMAGE`. The native binding checks memory extents but
does not validate the machine instructions or prove computed memory addresses
safe. A program that supplies unvalidated code can execute arbitrary native
instructions. The retained Python carrier supplies independent expected
results; WebAssembly records callbacks, Python packs tapes, and Tessera owns
frame execution and body state.
The original Python and C paths remain comparisons; `tests/native_exec_*_system.py`
exercise validated bodies through the standalone Tessera effect.

After the console pair, any distinct subset of `clock_ms`, `file_read`, `arg_read`,
`file_write`, `window_io` and `native_exec` may be declared in any order. Each binding retains its stated shape and effect;
the native runtime maps the declared index to the named operating system operation. The
WebAssembly module imports only the declared names. The former prefix order remains valid
and retains its native output bytes. `tests/system_sparse.hlir` declares `file_write` before
`arg_read` and runs on Windows, Linux and WebAssembly.
The current Windows sparse runtime includes the `SHELL32` import template even when
`arg_read` is absent; it makes no undeclared call.

## 15. Refusals

A source that breaks a rule is refused: no program is written. The JS target throws an `Error`
whose message starts `SH2 f64 WASM target refused` and names the rule. The compiler program
exits with

```
exit code = category + 256 * byte offset
```

where the offset is the last position it recorded (for type errors, often the last thing
compiled inside the statement at fault). Read the full 32-bit exit status (`%errorlevel%` in
`cmd`, `$LASTEXITCODE` in PowerShell); a shell that keeps 8 bits shows the category only.

| Category | Title |
|---|---|
| 10 | uncategorised refusal |
| 12 | scanner: bad character or unbalanced parentheses |
| 13 | bad or reserved name |
| 14 | unknown name |
| 15 | type error |
| 16 | wrong form shape or part count |
| 17 | bad number or literal |
| 18 | limit exceeded |
| 19 | duplicate name or define cycle |
| 20 | unknown operator or statement |
| 21 | missing return, function or required part |
| 22 | not in this target (only `armv7-linux`, [ARMV7-TARGET.md](ARMV7-TARGET.md), `riscv32-linux`, [RISCV32-TARGET.md](RISCV32-TARGET.md), `riscv64-linux`, [RISCV64-TARGET.md](RISCV64-TARGET.md), `xtensa-linux`, [XTENSA-TARGET.md](XTENSA-TARGET.md), `esp32`, [ESP32-TARGET.md](ESP32-TARGET.md), `pico2`, [PICO2-TARGET.md](PICO2-TARGET.md), `arm64-linux`, `arm64-android`, `arm64-macos`, `arm64-windows` and `arm64-object`, [ARM64-TARGET.md](ARM64-TARGET.md)) |

A category of 4 to 9 or 11 is not a refusal: the compiler program itself halted (in practice 8,
its own fuel, on a source of several megabytes).

```
node tools/explain.mjs FILE.hlir            runs the compiler, explains the refusal
node tools/explain.mjs --code N FILE.hlir   explains an exit code obtained elsewhere
node tools/explain.mjs --json FILE.hlir     the same as one JSON object
```

It prints the line and column, the source line with a caret, the form, the category and the
likely causes. `tools/refusals.json` is its table: the causes of each category, the reserved
words, and every form with its part count. Three sources to try are in `examples/broken/`.

The refusals of the r008 forms, as the compiler reports them (with the r009 rule for VAR):

| Source | Category | Offset points at |
|---|---|---|
| `for` declared as a name (variable, function, arena, define) | 13 | the name |
| a `for` with other than 6 parts | 16 | the `for` form |
| the limit of a `for` is 0, above 150,000,000, or not a plain number | 17 | the limit (for a parenthesised limit, a later token) |
| VAR is not a parameter or local of the function (a define included) | 14 | VAR |
| VAR is a parenthesised form | 10 | the `for` form |
| VAR is `bool` or `f64` (before r009: any type but `u64`) | 15 | the `for` form |
| FROM or TO is not of VAR's type | 15 | inside FROM or TO |
| the body is not a `(block ...)` | 16 | the body |
| a `for` where a value is needed | 20 | the `for` form |
| a require code name that no define has; a parameter or local name | 14 | the code |
| a require code name whose define is not `(u64 N)`: another type, or an expression | 15 | the code |
| a require code name whose define holds a value outside 12..31 | 17 | the code |
| a require code that is a parenthesised form, a reserved word such as `true`, or a number with a sign | 17 | the code (for a parenthesised code, an earlier token) |

Since r017, a call cycle without `(depth N)` or a conservative call-stack estimate
above 524,288 bytes is refused (18), natively and by both WebAssembly targets.

The refusals of `(depth N)` (r009):

| Source | Category | Offset points at |
|---|---|---|
| N is 0, above 500, has a leading zero or a sign, is not whole, or is a name | 17 | N |
| N is a parenthesised form | 17 | the `depth` form |
| `(depth)`, or more than one part after the word | 16 | the `depth` form |
| a `depth` form anywhere at module level but directly after `(output N)`: earlier in the header, after an arena, a define or a function; a second one | 16 | that `depth` form |
| a `depth` form inside a function | 20 | the form |

The plain JS target (`wasm/sh2-wasm-f64.js`), which has no front end, checks N and that the
form is there once, not its place.

The refusals of region parameters (r009, section 6.1), the same category natively and with
`(target wasm)`:

| Source | Category |
|---|---|
| `put`, `putword` or `put32` through a `(bytes read)` parameter | 15 |
| `input`, a data form or a `(bytes read)` parameter passed where the parameter is `(bytes)` | 15 |
| a record arena or record parameter passed where the parameter is `(bytes read)` or `(bytes)`; a byte region passed where it is a record | 15 |
| a record passed where the record shape differs: a field's name, its type, the order, or the number of fields | 15 |
| a form (a value) as the argument where the parameter has a shape | 15 |
| a name that is no region as the argument where the parameter has a shape; a region's name where the parameter is a value | 14 |
| a region parameter used as a value: assigned, assigned to, returned, compared, cast, computed with, as an index, a condition, a loop variable, a `host` argument, or passed where the parameter is a value | 15 |
| `(len P)` of a region parameter; `(cap P)` of a `(bytes read)` parameter | 15 |
| a field the shape does not have (`byte` for a record shape included) | 14 |
| `getword`, `putword`, `get32` or `put32` on a field of the shape that is not `u8`; a value or index of the wrong type | 15 |
| a shape that is not `(bytes read)`, `(bytes)` or `(record (FIELD TYPE) ...)` with at least one field; a parameter with more than two parts | 16 |
| a field of a record shape with an unknown type | 15 |
| two fields of one name in a record shape; a parameter or local with the name of a region parameter | 19 |
| a field or a region parameter named by a reserved word (`input` and `output` included) | 13 |
| a shape as the type of a local or as the return type | 15 |
| more than 12 parameters, region parameters counted once each | 18 |

The plain JS target refuses all of these that concern a region parameter's use; like the
strict target and the compiler it never writes a module for them. It does not check what a
function returns against its return type, as before, and so does not refuse a shape written
as the return type.

The refusals of array fields, `geta`, `puta` and `copy` (r009, section 5.1), the same category
natively and with `(target wasm)`:

| Source | Category |
|---|---|
| `copy`, `geta` or `puta` declared as a name | 13 |
| the count of an array field is 0, above 65536, has a leading zero, or is a name or a form | 17 |
| a field with more than three parts | 16 |
| `get`, `put`, `getword`, `putword`, `get32` or `put32` on an array field | 15 |
| `geta` or `puta` on a plain field, on a byte region, or `puta` through a `(bytes read)` parameter | 15 |
| a sub-index or an index that is not u64; a `puta` value that is not of the field's type | 15 |
| `geta` with other than 5 parts, `puta` with other than 6, `copy` with other than 5 or 6 | 16 |
| `geta` as a statement; `puta` or `copy` where a value is needed | 20 |
| a record `copy` where DST or SRC is a byte region; a byte `copy` where one is a record region | 15 |
| a record `copy` between regions whose fields differ: a name, a type, a count, the order, the number; an arena passed to a record parameter that differs so | 15 |
| a byte `copy` into `input`, a data form or a `(bytes read)` parameter | 15 |
| DST or SRC written as a form | 15 |
| DST or SRC a name that is no region | 14 |
| an index or count of a `copy` that is not u64 | 15 |
| an arena whose records times cells pass the module's cells; a record shape of more than 4,000,000 cells | 18 |

The plain JS target refuses all of these but the reserved names and the cells of all arenas
together, which it never checked: they are the work of the strict target's front end.

## 16. Limits

| What | Limit | When exceeded |
|---|---|---|
| `(fuel N)`, loop limit of `while` and `for` | 1..150,000,000 | refused (17) |
| `(depth N)`, when the module has the form | 1..500 | refused (17) |
| `(input N)`, `(output N)` | 1..2,097,168 | refused (17; 18 for 0) |
| records of an arena | 1..3,600,000 | refused (17; 18 for 0) |
| bytes of a byte arena | 1..16,777,216 | refused (17; 18 for 0) |
| count of an array field (r009) | 1..65536 | refused (17) |
| cells in all; cells of a record shape of a region parameter | 4,000,000 | refused (18) |
| defines | 256 | refused (18) |
| parameters of a function | 12, a region parameter counted as one | refused (18) |
| regions in `(reads ...)` or in `(writes ...)` of a bind (r009) | 4 | refused (18) |
| `require` code, as a number or as the value of the define named | 12..31 | refused (17) |
| integer literal | 20 digits, the type's range | refused (17) |
| f64 literal | 40 digits, counted from the first that is not 0; a number token 64 characters | refused (17) |
| nesting of forms | 4095: the module form is level 1 | refused (12), at the parenthesis that opens level 4096; alike on every target since r009 |

Cells: the input extent, plus the output extent, plus records times the cells of a record for
each record arena (a plain field is 1 cell, an array field its count), plus bytes / 8 rounded
up for each byte arena. Data forms do not count.

Natively, programs that use `ffloor fceil ftrunc fround fsin fcos` need SSE4.1 and `ffma` needs
FMA3. The compiler program has limits of its own (its fuel is 150,000,000 too): sources of
several hundred kilobytes compile.

## 17. Known differences

Between the JS target and the compiler program, and between the two targets. None changes the
meaning of a source both accept.

| Case | JS target | Compiler, `(target wasm)` | Compiler, native |
|---|---|---|---|
| no `(profile sh2)` | refused: `no (profile sh2): ...` | refused (21) | accepted, as the base profile (section 3): the same language with smaller limits (fuel and loop limits 5,000,000; input, output and each arena 65,536; 131,072 cells; 48 functions). It is kept because tests and tools use it; it has no WebAssembly form. Always write `(profile sh2)` |

The unified `tools/mosaic.mjs` CLI refuses the legacy base profile on every target and reports
the `(profile sh2)` migration. The raw compiler retains the native base profile for its
compatibility tests.

At run time:

| Case | WebAssembly (JS runner) | Native program |
|---|---|---|
| stack available to a host or WebAssembly engine | depends on its runtime and process limits, beyond the compiler's conservative resource certificate (section 12.1) | depends on the process stack limit on Linux and the host's stack when embedded |
| fuel spent | reported (`used`) | not reported by a program run by itself |
| arenas between runs | kept by an instance | one process, one run |
| a platform module | needs its imports | run by itself: halt 11 at the first host call; inside a C host (`native/mosaic-loader.h`, Windows and Linux) it makes the same calls |
| a system module | needs its console imports from the embedder | its standalone runtime supplies console read and write directly through the OS |

Closed in r017 for accepted `sh2` modules under the tested runtimes: recursion needs
`(depth N)`, and a conservative call-stack certificate rejects large frames and paths
(section 12.1; `tests/r009_depth.mjs`).

Closed in r009 (`tests/r009_differences.mjs` runs each):

- Nesting. Forms nest 4095 deep at most on all three: the compiler program refuses level 4096
  natively too (12, at the parenthesis that opens it; before r009 it accepted any depth
  natively). The JS target no longer
  walks the source by calling itself once a level, so it reaches 4095 with Node's default stack
  and with `node --stack-size=200`: 25 shapes of nesting were compiled at 4095 by all three to
  the same module bytes and refused at 4096. Should a JavaScript engine's stack run out inside
  the JS target all the same, `compile` refuses with `nesting limit (the JavaScript stack ran
  out ...)` and does not let the engine's error out; no such source is known.
- The entry returns more than `(output N)`: the JS runner's `run` returns `{halt: 11}` with no
  output, as the native program exits 11 (before r009 it threw, and read a result of 2^64 - k
  as halt k).
- More input than `(input N)`: `run` returns `{halt: 2, used: 0}` and leaves the instance
  untouched, as the native program exits 2 (before r009 it threw).

Closed in r008: `(f64 1.)` (it was accepted natively only), an f64 literal of more than 40
digits, and a bad f64 literal in a define that is never used (the JS target accepted both) are
read alike by all three now (section 4). The forms of r008, `for` and require codes by name,
are accepted and refused alike by all three, with the same category from the compiler natively
and with `(target wasm)`.

## 18. What Tessera deliberately does not have

| Not there | Instead |
|---|---|
| unbounded loops | `while` and `for` with a literal limit, and fuel |
| pointers, references, addresses | an index into a named arena |
| a heap, allocation, growth | arenas of declared size |
| implicit conversions, widening, literal typing by context | `cast`, `itof`, `utof`, `ftoi`; every literal names its type |
| regions as values, function values, closures | a function names the regions it uses or takes them as region parameters (section 6.1): names fixed at each call, checked when the module is compiled |
| record values, arrays as values, tuples | a record and an array stay in their arena: fields and cells are addressed one by one, and `copy` moves a whole record or a run of bytes between two places (section 5.1); one return value |
| nested records, records as fields | a record's fields are scalars and fixed arrays of scalars. An inner record is written flat with a prefix in the field names (`pos_x`, `pos_y`, or `pos` as an array of 3), or kept in an arena of its own and named by an index. This is a decision, not a gap: one layout rule, 8 bytes a cell in the order written, is what a host and a `copy` rely on |
| strings | bytes: data forms, byte arenas, `lib/text.hlir` for formatting |
| global variables | arenas (an arena of one record) |
| statements that drop a value | `(assign unused (call f))` |
| negative unsigned literals, hex literals | `sub`, signed types, `f64bits` |
| undefined behaviour | every fault is a refusal at compile time or a numbered halt at run time |
| ambient effects (files, clocks, randomness) | `(effects platform)` with declared binds; `(effects system)` supplies console, optional monotonic clock, bounded file read and write, and bounded process arguments natively |

## 19. Tessera Core and extensions

The compiler language remains `(profile sh2)`. Four opt-in conformance profiles are
adopted for new modules and checked by `tools/profile.mjs` or the `--profile NAME`
option of `tools/mosaic.mjs`. The checker runs before compilation; the compiler then enforces
the full `sh2` grammar and types. These names describe subsets of `sh2`, not new
source header forms. Every conforming module declares `(depth N)` with N in
1..32. This bounds active calls and makes halt 32 portable. The checker also
estimates stack use. Each function weighs 256 bytes plus 12 bytes per syntax
node in its form and all define values. It finds the heaviest path of at most
N calls below a function, using the actual call graph.
An estimate above 524,288 bytes is refused. The conformance check caps the source at
32,768 bytes, declared input, output and arena storage at 131,072 native cells,
form nesting at 128 and
locals per function at 128. These limits are conservative resource rules for
the tested Windows, Ubuntu and Node hosts. A host with a smaller stack
may require a lower bound.

- **`core`:** the integer, bool, arena and stream part. The types `u8 u32 u64
  i32 i64 bool`; record arenas with their array fields, byte arenas and data; `copy`; the streams; functions and their region
  parameters; the statements;
  wrapping, checked, division, bit, shift, comparison and logic forms; integer casts; fuel, loop
  limits, the bound on call depth and the halt codes; `(effects bounded_stream)`. Its semantics are exact integer
  arithmetic and need nothing from the machine but 64-bit words.
- **`core-f64`:** Core plus the type `f64`, its literals, `add sub mul` on f64, `fdiv`, the
  maths forms, `itof utof ftoi`, the bit casts, and the rule that results (NaNs, `fsin`, `fcos`,
  `ffma`) have the same bits on every target.
- **`platform`:** `(effects platform)`, `bind`, `host`, halt 11 and
  the `mosaic.bindings` section.
- **`system`:** `(effects system)` with the two fixed console bindings,
  optional monotonic clock, bounded file read and write, process arguments and the partial native window effect, OS calls from the standalone native program and corresponding
  WebAssembly imports.

The profiles are project conformance rules, not a frozen external standard.
The optional check leaves existing `sh2` sources and their compiled bytes unchanged.
Calima today lowers to the integer part.
The versioned Core v1 cases are in `conformance/core-v1/`. All four conformance
profiles exclude the trusted `native_exec` binding. Raw `sh2` can still declare
it; `tools/mosaic.mjs` requires `--trusted-native-exec` for that source.
