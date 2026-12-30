# Calima

Calima is the readable, indented surface language of the Mosaic HLIR family. Tessera, the
language this repository compiles, is the S-expression core of the same family: typed, with
fuel, bounded loops and halts. A Calima program says the same things in a form that is easier
to read and write, and `calima/calima.mjs` turns it into a Tessera module (profile `sh2`).

```
function gcd(a: u64, b: u64) -> u64:
    require a > 0 or b > 0
    effects none
    var x: u64 = a
    var y: u64 = b
    var t: u64 = 0
    while y != 0 limit 100:
        t = remainder(x, y)
        x = y
        y = t
    return x
```

**Status: candidate, like the compiler.** The language here is Calima R001 as the Mosaic Polyglot
workbench defines it, plus three small extensions (several functions, more widths, comments) and,
since r009 of this repository, `f64`, bytes in and out, arrays and a counted loop (see "Added
in r009"). This implementation is its own code; its R001 part was compared with the Polyglot
R001 reference on random programs during development (same canonical text, same results and
refusals of every run; the known differences are listed under "Differences from the R001
reference"). The r009 forms have no outside reference: they are defined by this page, by the
reference evaluator in `calima.mjs` and by the Tessera they lower to.

## Use

Only Node 22 is needed. From the repository root:

```
node calima/calima.mjs compile FILE.calima [-o OUT.hlir] [--fuel N]   Tessera text (stdout without -o)
node calima/calima.mjs print FILE.calima                              canonical Calima text
node calima/calima.mjs run FILE.calima [--fuel N] ARG...              compile, run on the WASM target
node calima/calima.mjs eval FILE.calima [--fuel N] ARG...             reference evaluator
node calima/test.mjs                                                  the tests
```

Arguments are decimal numbers: one for each parameter of the entry function (an integer, or for
an `f64` parameter a decimal such as `2`, `0.25` or `1.5e3`). For a program that reads its
input (`effects input N`) the arguments are the input bytes instead, each 0..255. `run` and
`eval` print the result, or `halt N (meaning)`: an integer as it is, an `f64` with a point
or an exponent, and for a program that writes its output (`effects output N`) the output bytes
in decimal on one line. Exit code: 0 for a result, 2 for a halt, 1 for a refused source or a
usage error. `run` compiles the generated Tessera with `wasm/sh2-wasm-f64-strict.js` and runs
the module; `eval` does not touch the compiler at all.

As a module (`import ... from "./calima/calima.mjs"`):

| Function | Gives |
|---|---|
| `parse(text)` | the AST, every node with `line` and `column` |
| `check(ast)` | the same AST, or throws |
| `print(ast)` (also `fromAst`) | canonical Calima text |
| `toTessera(ast, {fuel})` | Tessera source text of a whole module |
| `evaluate(ast, args, {fuel})` | `{value, fuel}` or `{halt, fuel}`: the reference evaluator |
| `load(ast, {fuel})` | `{tessera, run(args)}`: compiled once, `run` gives `{value, fuel}` or `{halt, fuel}` |
| `run(ast, args, {fuel})` | `load(...).run(args)` |
| `inputOf(ast, args)` | `{input}`: the input bytes of the generated module for these arguments (or `{halt: 12}`, see below) |
| `show(result)` | a result as the command line prints it |

Every refusal of a source is a `CalimaError` with `line`, `column` and `message`.
`print(parse(print(parse(x))))` equals `print(parse(x))`. `evaluate` and `run` give the same
value or the same halt code, and the same `fuel` (the amount used).

Values: an integer is a BigInt, an `f64` a JavaScript number (as an argument and as `value`).
With `effects output` in the entry function a result also has `output`, a `Uint8Array` of the
bytes written, and `value` is their number. With `effects input` the arguments are the input
bytes. `check` writes the type of every expression into its node (`type`).

## The language

A file holds one or more functions. A function is a header, then its `require` lines, then
its effects line, then its `var` lines, then its statements:

```
function NAME(PARAMETER: TYPE, ...) -> TYPE:
    require CONDITION            zero or more
    effects none                 always, exactly once; or: effects input N output N
    var NAME: TYPE = EXPRESSION  zero or more
    var NAME: TYPE[N] = LITERAL  an array filled with one literal
    var NAME: TYPE[N] = [EXPRESSION, ...]  exactly N initial values, in order
    STATEMENT...
```

Layout: a function header starts its line; everything inside is indented by 4 spaces, and the
body of an `if`, `else`, `while` or `for` by 4 more. Tabs are refused. Blank lines and the spaces inside
a line are free. Only printable ASCII is admitted.

### Grammar

```
program   = function { function } ;
function  = "function" name "(" [ param { "," param } ] ")" "->" type ":"
            { "require" expr }
            "effects" ( "none" | "input" digits [ "output" digits ] | "output" digits )   (* r009 *)
            { "var" name ":" type "=" expr
            | "var" name ":" type "[" digits "]" "=" literal }                            (* r009 *)
            block ;
param     = name ":" type ;
type      = "i32" | "i64" | "u8" | "u32" | "u64" | "f64" ;                                (* f64: r009 *)
block     = statement { statement } ;          (* lines at one indentation *)
statement = name "=" expr
          | name "[" expr "]" "=" expr                                                    (* r009 *)
          | "return" expr
          | "if" expr ":" block [ "else" ":" block ]
          | "while" expr "limit" digits ":" block
          | "for" name "from" expr "to" expr "limit" digits ":" block ;                   (* r009 *)

expr      = and { "or" and } ;
and       = cmp { "and" cmp } ;
cmp       = sum [ ( "==" | "!=" | "<" | "<=" | ">" | ">=" ) sum ] ;
sum       = product { ( "+" | "-" ) product } ;
product   = atom { ( "*" | "/" ) atom } ;                                                 (* /: r009 *)
atom      = literal | "true" | "false" | name
          | name "(" [ expr { "," expr } ] ")"            (* call: extension *)
          | "quotient" "(" expr "," expr ")"
          | "remainder" "(" expr "," expr ")"
          | "(" expr ")"
          | "-" atom
          | "not" cmp
          | name "[" expr "]" | "input" "[" expr "]"                                      (* r009 *)
          | "length" "(" ( name | "input" ) ")"                                           (* r009 *)
          | type "(" expr ")"                             (* conversion, r009 *)
          | maths1 "(" expr ")" | "ffma" "(" expr "," expr "," expr ")" ;                 (* r009 *)
maths1    = "fsqrt" | "ffloor" | "fceil" | "ftrunc" | "fround" | "fabs" | "fsin" | "fcos" ;

literal   = integer | float ;
integer   = "0" | digit1 { digit } ;           (* no leading zeros *)
float     = integer "." digit { digit } [ exponent ] | integer exponent ;                 (* r009 *)
exponent  = "e" [ "+" | "-" ] digit { digit } ;
name      = lower { lower | digit | "_" } ;    (* at most 48 characters, not reserved *)
comment   = "#" to the end of the line ;       (* extension *)
```

Each construct stands on its own line; a block is the run of lines 4 spaces deeper than its
owner. Notes:

- `+ - * /` and `and`, `or` group to the left. For integers there is no `/` or `%`: write
  `quotient(a, b)` and `remainder(a, b)`. `/` divides `f64` values only.
- A comparison does not chain: `a < b < c` is refused; `(a < b) == (c < d)` is fine.
- `not` takes a whole comparison: `not a < b` is `not (a < b)`, and `not a < b and c` is
  `(not (a < b)) and c`.
- Minus in front of a literal is the negative literal (`-2147483648` is a valid i32 literal,
  `-0.0` is the negative zero); in front of anything else it is negation, checked for an
  integer. `-a * b` is `(-a) * b`.
- An `f64` literal has a point with digits on both sides, or an exponent, or both: `1.5`,
  `0.1`, `2.0e-3`, `1e6`. `2` is an integer literal, never an `f64`. Its value is the nearest
  f64 (ties to even); it must be zero or a normal number, and have at most 40 digits counted
  from the first that is not 0. The canonical text keeps a literal as it was written.
- `from` and `to` in a `for` line, and `output`, are read by their place and are not
  reserved: `for i from from to to limit 9:` is a loop from the variable `from` to the
  variable `to`. `output` is the output only in a function with `effects output`; elsewhere
  it is a name like any other.
- Reserved words: `function return require effects none var while limit if else true false and
  or not quotient remainder i32 i64 u8 u32 u64`; since r009 also `f64 length fsqrt ffloor fceil
  ftrunc fround fabs fsin fcos ffma`; every name that starts with `mosaic_`; and the
  words Calima R001 keeps free so that a program can be shown in the other views of the family
  without renaming (`def requires then end dim as long loop do exit mod div fn params locals
  block assign mosaic_u64 int32 uint64 int32_t uint64_t let mut in match where type data for
  break continue class import pass global nonlocal lambda yield try except finally print input
  rem call sub next step goto gosub select case const static struct enum switch default package
  func map range go chan make new nil bool int char float double signed unsigned void public
  private self crate super use move ref unsafe async await impl trait selftype`).

### Typing rules

- One integer width for a function: every integer type named by its parameters, its `var`
  lines and its result is the same type, the function's integer type. Beside it any of them
  may be `f64` (r009). Inside a function there are three types of expression: that integer
  type, `f64` and boolean. A function that names only `f64` has no integer type, and no
  integer expression can stand in it.
- An integer literal has the function's integer type and must fit it; an `f64` literal is an
  `f64`. A variable must be a parameter or a `var` declared above the line that uses it (a
  `var` line sees the parameters and the `var` lines before it; a `require` line sees the
  parameters only).
- Nothing is converted silently. `+ - *` and unary minus take two integers or two `f64` values
  and give the same type. `quotient` and `remainder` take integers; `/` takes `f64` values.
  `< <= > >=` take two integers or two `f64` values and give a boolean. `==` and `!=` take
  two operands of one type (integer, `f64` or boolean). `and`, `or`, `not` take booleans.
- `f64(E)` takes an integer and gives an `f64`. `T(E)`, T the function's integer type, takes
  an `f64` and gives an integer. The maths forms take and give `f64`.
- `require`, `if` and `while` take a boolean; a `var` line, an assignment and `return` take a
  value of the variable's type or of the result type. Booleans are never stored. An argument
  of a call has exactly the type of its parameter; the called function has the caller's
  integer type, or none.
- Only a scalar `var` can be assigned; parameters cannot. No name is declared twice in a
  function, and no variable has the name of a function of the file.
- An array is a `var` line with a number of elements, 1 to 10000, of the function's integer
  type or `f64`, and one literal of that type that fills it. It is used by element only:
  `a[INDEX]` as a value, `a[INDEX] = VALUE` as a statement, and `length(a)`, its number of
  elements as an integer (which must fit the integer type). An index has the function's
  integer type. An array belongs to its function: it cannot be passed or returned.
- `for NAME from FIRST to END limit N:` counts in the function's integer type. NAME is a
  scalar `var` of that type, declared above like any other; FIRST and END are integers. The
  body, at any depth, cannot assign NAME (so it cannot be the variable of a `for` inside).
- `input[INDEX]` and `length(input)` stand only in a function with `effects input N`;
  `output[INDEX] = VALUE` only in one with `effects output N`. Index, value and length have
  the function's integer type, which must be able to hold the bound N (so `u8` allows bounds
  up to 255). The output cannot be read back, and it has no `length`.
- The bounds belong to the program. Every function with `effects input` states the same N,
  and likewise for `output`; a function may call only functions whose effects it declares
  itself; the entry function declares every effect that any function of the file has. An
  entry function with `effects input` takes no parameters; one with `effects output` returns
  an integer.
- Every path through a function ends in `return`: the body ends with a `return`, or with an
  `if`/`else` whose two branches both do. A statement after such an end is refused as
  unreachable.
- Limits: 12 parameters, 32 `var` lines (arrays included) and 16 `require` lines in a function;
  a loop limit of 1 to 10000; indentation up to 64 spaces (15 levels of `if`/`while`/`for`
  under the body); operators nested up to 48 deep in an expression; 2000 statements and
  expression nodes in a function; an array of 1 to 10000 elements; an input or output bound of
  1 to 2,097,168; and 4,000,000 for the bounds and all array elements of a file together
  (Tessera's limit on cells).

### Meaning

- Integer arithmetic is exact and checked: a result that does not fit the type stops the
  program (halt 5). This holds for `+ - *`, for unary minus and for `quotient` (the least
  signed value divided by -1).
- `quotient` rounds toward zero and `remainder` has the sign of its first operand, so
  `quotient(a, b) * b + remainder(a, b)` is `a`. A zero divisor stops the program (halt 6).
  `remainder` of the least signed value by -1 is 0.
- `f64` arithmetic is IEEE 754 binary64 and never halts: `+ - * /` round to nearest, a zero
  divisor gives an infinity or a NaN, unary minus changes the sign bit. `<`, `>` and `==` are
  the IEEE comparisons: false when either side is a NaN, and -0.0 equals 0.0. `>=`, `<=` and
  `!=` are their negations (`a >= b` is `not (a < b)`), so they are true when either side is
  a NaN.
- `f64(n)` is the nearest f64 to the integer n (ties to even). `T(x)` cuts the fraction of x
  off (toward zero) and halts 5 when the result is outside T, and for a NaN. For `u64` the
  result must be below 2^63: `u64(9223372036854775808.0)` halts 5.
- The maths forms are Tessera's, with its names: `fsqrt` (a NaN for a negative operand),
  `ffloor`, `fceil`, `ftrunc`, `fround` (the nearest integer, ties to even: 2.5 gives 2.0),
  `fabs`, `ffma(a, b, c)` (a * b + c with one rounding), and `fsin`, `fcos`, which halt 5
  when the magnitude of the operand is 1647100 or more, an infinity or a NaN.
- Operands are evaluated left to right. `and` and `or` evaluate their right side only when it
  is needed (`b != 0 and quotient(a, b) > 1` never divides by zero).
- `while C limit N:` tests C, runs the body, and so on; when C is still true after the body has
  run N times, the program stops (halt 9).
- `for i from A to B limit N:` sets i to A, then while i < B runs the body and adds 1 to i;
  when i is still below B after N passes, the program stops (halt 9). A is evaluated once, B
  before every pass. After the loop i holds B when the loop counted up to it, and A when A was
  not below B. The addition cannot overflow, because i is below B when it is made.
- An array is filled with its literal every time its function is entered, at its `var` line.
  `a[i]` with i below 0 or not below the number of elements stops the program (halt 4), as a
  value and as the target of an assignment. In `a[i] = v` the index is evaluated and tested
  before v is evaluated.
- `length(input)` is the number of input bytes this run was given, at most the bound.
  `input[i]` is byte i as an integer 0..255; i outside 0..length(input)-1 halts 4.
  `output[i] = v` writes byte i of the output: i outside 0..N-1 halts 4, then v outside
  0..255 halts 5. The result of the entry function is the number of output bytes: the output
  is bytes 0 to result-1; a result above the bound N (or below 0) halts 14. A byte that is
  counted but was never written is 0.
- The `require` lines are tested in order when the function is entered, before the `var`
  lines; a false one stops the program (halt 13). This holds for a called function too.
- The effects line is mandatory. `effects none` states that the function touches nothing
  outside itself. `effects input N`, `effects output N` and `effects input N output N` state
  that it reads the input bytes, of which a run has N at most, and that it writes the output,
  which has N bytes at most. There is no other effect.

## The generated program, and its halts

The entry is the function named `main`, or else the last function of the file. The generated
module takes each argument of the entry function as one 8-byte little-endian word of its input
(two's complement for a signed type, the 64 bits of the value for `f64`) and writes the result
as one 8-byte word of its output (sign-extended for a signed type, the 64 bits for `f64`); its
own Tessera `main` returns 8, the number of output bytes.

With `effects input N` in the entry function the module's input is the input bytes themselves,
N at most, and there are no argument words. With `effects output N` the module's output is the
bytes the program wrote, and its Tessera `main` returns the entry function's result, their
number. The two are independent: a program may read bytes and give one result word (a
checksum), or take argument words and write bytes.

A program ends with a result or with a halt code:

| Code | Meaning |
|---|---|
| 4 | an index is out of range (an array element, an input byte beyond those given, an output byte beyond the bound), or an argument is missing: the input is shorter than the parameters need |
| 5 | a value does not fit its type: checked integer overflow (`+ - *`, unary minus, `quotient` of the least value by -1), `T(x)` of an f64 outside T or a NaN, a byte to write outside 0..255, `fsin` or `fcos` outside their domain |
| 6 | division by zero (`quotient` or `remainder`) |
| 8 | the fuel ran out |
| 9 | a loop body would have run more often than its `limit` |
| 12 | an argument is outside the type of its parameter |
| 13 | a `require` is false |
| 14 | the entry function's result is more than the output bound (`effects output` only) |

Fuel: the module has a fuel (10,000,000 unless `--fuel N` says otherwise, at most 150,000,000).
Each executed statement costs 1, and so does each test of a loop condition; a `require` line
and a `var` line are statements, and so are the statements of the generated `main` (one per
argument read, one per argument check, the call, the write of the result and its own return).
Expressions cost nothing. When the fuel is 0 and a statement is due, the program halts with 8.
`evaluate` counts in the same way, so both report the same fuel used. A `for` costs what
Tessera's does: 2 for the statement, 1 for each test (the failing one included), and for each
pass the body plus 1. The `var` line of an array of N elements costs 3N + 3, the `for` that
fills it: an array of 10000 costs 30003 at every call of its function. The generated `main` of
a program with `effects output` has a require (code 14) in the place of the write of the result.

Arguments are checked in order, each right after it is read: with two i32 parameters and the
single argument 2147483648 the halt is 12, not 4. A word cannot tell -1 from 18446744073709551615:
`run` refuses with 12, without starting the module, an argument that its word would show as a
different number of the parameter's signedness (a negative argument for an unsigned parameter,
2^63 or more for a signed one); `evaluate` gives 12 for every argument outside the type. Every
word is an `f64`, so an `f64` parameter has no test.

## Mapping to Tessera

Names: a Calima function `NAME` becomes `c_NAME`, a parameter or `var` `NAME` becomes `v_NAME`.
No Calima name can then meet a Tessera reserved word (`put`, `len`, `module`, ... are all fine as
Calima names) or the generated `main` and its variables `w0`, `w1`, ... and `r`. An array
`NAME` becomes the arena `aK_NAME`, K counting the arrays of the file from 1, and a function
with arrays has one more local, `k0`.

Every form lowers to one Tessera form or to a fixed small group of them; nothing is computed
by the front end and no helper function is generated. The forms of Calima R001 and of the
three extensions, which lower as they did before r009:

| Calima | Tessera (T is the function's integer type) |
|---|---|
| `function f(a: T, b: T) -> T:` | `(fn c_f (params (v_a T) (v_b T)) (locals ...) (returns T) (block ...))` |
| `require C` | `(require C 13)`, first in the block |
| `effects none` | nothing (the module is `(effects bounded_stream)`, used by the generated `main` only) |
| `var x: T = E` | `(v_x T)` in `locals`, and `(assign v_x E)` after the requires |
| `x = E` | `(assign v_x E)` |
| `return E` | `(return E)` |
| `if C:` ... `else:` ... | `(if C (block ...) (block ...))`; without `else`, the second block is empty |
| `while C limit N:` | `(while N C (block ...))` |
| a body that ends in an `if` | the same, then `(return (T 0))`, which is never reached (Tessera wants a `return` last) |
| `5`, `-5` | `(T 5)`, `(T -5)` |
| `true`, `false`, `x` | `true`, `false`, `v_x` |
| `a + b`, `a - b`, `a * b` | `(cadd a b)`, `(csub a b)`, `(cmul a b)` |
| `-a` | `(csub (T 0) a)` |
| `quotient(a, b)` | `(sdiv a b)` for i32 and i64, `(udiv a b)` for u8, u32 and u64 |
| `remainder(a, b)` | `(srem a b)` or `(urem a b)` |
| `a == b`, `a != b` | `(eq a b)`, `(not (eq a b))` |
| `a < b`, `a >= b` | `(lt a b)`, `(not (lt a b))` |
| `a > b`, `a <= b` | `(lt b a)`, `(not (lt b a))` when a or b is a literal or a variable; otherwise `(lt (bnot a) (bnot b))`, `(not (lt (bnot a) (bnot b)))` |
| `a and b`, `a or b` | `(andthen a b)`, `(orelse a b)` |
| `not a` | `(not a)` |
| `f(a, b)` | `(call c_f a b)` |

Tessera has `eq` and `lt` only. Swapping the operands gives the other comparisons, but it also
swaps the order in which they are evaluated, and that order shows when both sides can halt
(`quotient(100, a) > b * b` with a = 0 must halt with 6, not 5). So the operands are swapped
only when one of them cannot halt; otherwise both are complemented: `bnot` reverses the order
of the values of any integer type and never overflows, so `a > b` exactly when
`(bnot a) < (bnot b)`.

The forms added in r009 (T is the function's integer type; INDEX is the index expression
itself for u64 and `(cast u64 INDEX)` for any other type, so that a negative index becomes a
number no arena is long enough for):

| Calima | Tessera |
|---|---|
| `x: f64` as a parameter or `var` | `(v_x f64)` |
| `1.5`, `-2.0e3` | `(f64 1.5)`, `(f64 -2.0e3)`: the literal as written |
| `a + b`, `a - b`, `a * b`, `a / b` on f64 | `(add a b)`, `(sub a b)`, `(mul a b)`, `(fdiv a b)` |
| `-a` on f64 | `(fnegate a)` |
| `a == b`, `a != b`, `a < b`, `a >= b` on f64 | as for integers: `(eq a b)`, `(not (eq a b))`, `(lt a b)`, `(not (lt a b))` |
| `a > b`, `a <= b` on f64 | `(lt b a)`, `(not (lt b a))` when a or b is a literal or a variable; otherwise `(lt (fnegate a) (fnegate b))`, `(not (lt (fnegate a) (fnegate b)))` |
| `fsqrt(x)` ... `fcos(x)`, `ffma(a, b, c)` | `(fsqrt x)` ... `(fcos x)`, `(ffma a b c)`: the same word |
| `f64(n)` | `(itof n)` for i32 and i64, `(utof n)` for u64, `(utof (cast u64 n))` for u8 and u32 |
| `i64(x)` | `(cast i64 (ftoi x))` |
| `i32(x)` | `(cast i32 (ashr (cmul (cast i64 (ftoi x)) (i64 4294967296)) (i64 32)))` |
| `u64(x)` | `(lshr (cmul (ftoi x) (u64 2)) (u64 1))` |
| `u32(x)` | `(cast u32 (lshr (cmul (ftoi x) (u64 4294967296)) (u64 32)))` |
| `u8(x)` | `(cast u8 (lshr (cmul (ftoi x) (u64 72057594037927936)) (u64 56)))` |
| `effects input N`, `effects output N` in the entry function | `(input N)`, `(output N)` in the module header |
| `length(input)` | `(len input)` for u64, `(cast T (len input))` otherwise |
| `input[i]` | `(get input byte INDEX)` for u8, `(cast T (get input byte INDEX))` otherwise |
| `output[i] = v` | `(put output byte INDEX v)` for u8; otherwise `(put output byte INDEX (cast u8 (lshr (cmul V (u64 72057594037927936)) (u64 56))))`, V being v for u64 and `(cast u64 v)` for the others |
| `var a: E[N] = L` | `(arena aK_a N (record (item E)))` in the module, `(k0 u64)` in `locals`, and `(for N k0 (u64 0) (u64 N) (block (put aK_a item k0 L)))` among the assigns of the `var` lines |
| `var a: E[N] = [E0, ...]` | the same arena and one ordered `(put aK_a item (u64 K) EK)` for each element; the list has exactly N expressions |
| `a[i]` | `(get aK_a item INDEX)` |
| `a[i] = v` | `(put aK_a item INDEX v)` |
| `length(a)` | `(T N)`, the literal |
| `for i from A to B limit N:` in u64 | `(for N v_i A B (block ...))` |
| `for i from A to B limit N:` in another type | `(assign v_i A)` and `(while N (lt v_i B) (block ... (assign v_i (add v_i (T 1)))))`: what Tessera defines its `for` to be, written out because Tessera's `for` counts in u64 only |

Three of these are more than a rename, and here is why they are right:

- `f64` to integer. `(ftoi x)` cuts the fraction off and halts 5 unless -2^63 <= x < 2^63;
  its u64 result holds the 64 bits of the signed value. For i64 that is the answer. For a
  narrower type the value must still be tested, and Tessera's `cast` never halts. A checked
  multiplication does: `(cmul w 2^(64-n))` overflows, and halts 5, exactly when w is outside
  the n-bit type (as an i64 for i32, as a u64 for the unsigned types, where a negative value
  is a number of 2^63 or more), and the shift by 64-n brings the value back. For u64, n is 63:
  the values `ftoi` can give without a sign.
- A byte to write is tested in the same way: `(cmul V 2^56)` on the 64-bit form of the value
  halts 5 exactly when it is outside 0..255.
- `a > b` on f64 with two operands that could halt: `fnegate` reverses the order of all f64
  values and keeps a NaN a NaN, so `(lt (fnegate a) (fnegate b))` is `a > b` with a evaluated
  first.

An out-of-range index is not tested by generated code at all: it is Tessera's own halt 4 of
`get` and `put`.

The generated `main`, for an entry function `f` with two parameters:

```
(fn main (params) (locals (w0 u64) (w1 u64) (r T)) (returns u64)
  (block
    (assign w0 (getword input byte (u64 0)))     ; halt 4 when the word is not there
    (require RANGE-OF-w0 12)                     ; see below
    (assign w1 (getword input byte (u64 8)))
    (require RANGE-OF-w1 12)
    (assign r (call c_f (cast T w0) (cast T w1)))
    (putword output byte (u64 0) (cast u64 r))
    (return (u64 8))))
```

The range test is `(lt w (u64 256))` for u8, `(lt w (u64 4294967296))` for u32 and
`(eq (cast i64 (cast i32 w)) (cast i64 w))` for i32. For i64, u64 and f64 every word is a
value, so there is no test (and no cast for u64; `(cast f64 w)` and `(cast u64 r)` on an f64
are Tessera's bit casts). Each parameter is read with its own type.

With `effects input N` there are no words to read (the entry function has no parameters). With
`effects output N` the last two statements are

```
    (require (not (lt (u64 N) (cast u64 r))) 14)   ; the result is the number of output bytes
    (return (cast u64 r))
```

(for u64 without the casts): a negative result is a number above every bound as a u64.

### A worked example

`calima/examples/gcd.calima` is the program at the top of this page (with a comment line).
`node calima/calima.mjs compile calima/examples/gcd.calima` prints:

```
; Tessera (profile sh2) generated from Calima by calima/calima.mjs. Entry function: gcd.
; Input: one 8-byte little-endian word per argument. Output: the result, one 8-byte word.
(module calima_gcd (profile sh2) (entry main) (fuel 10000000) (effects bounded_stream) (input 16) (output 8)
  (fn c_gcd (params (v_a u64) (v_b u64)) (locals (v_x u64) (v_y u64) (v_t u64)) (returns u64)
    (block
      (require (orelse (lt (u64 0) v_a) (lt (u64 0) v_b)) 13)
      (assign v_x v_a)
      (assign v_y v_b)
      (assign v_t (u64 0))
      (while 100 (not (eq v_y (u64 0)))
        (block
          (assign v_t (urem v_x v_y))
          (assign v_x v_y)
          (assign v_y v_t)))
      (return v_x)))
  (fn main (params) (locals (w0 u64) (w1 u64) (r u64)) (returns u64)
    (block
      (assign w0 (getword input byte (u64 0)))
      (assign w1 (getword input byte (u64 8)))
      (assign r (call c_gcd w0 w1))
      (putword output byte (u64 0) r)
      (return (u64 8)))))
```

and running it:

```
> node calima/calima.mjs run calima/examples/gcd.calima 1071 462
21
> node calima/calima.mjs eval calima/examples/gcd.calima 1071 462
21
> node calima/calima.mjs run calima/examples/gcd.calima 0 0
halt 13 (a require is false)
> node calima/calima.mjs run calima/examples/gcd.calima 5
halt 4 (an index is out of range, or an argument is missing)
```

`node calima/calima.mjs print calima/examples/gcd.calima` gives the canonical text: no
comments, and every operator application in parentheses (`require ((a > 0) or (b > 0))`,
`while (y != 0) limit 100:`).

### An r009 example

`calima/examples/sort_bytes.calima`:

```
function sort() -> i32:
    effects input 32 output 32
    var a: i32[32] = 0
    var n: i32 = length(input)
    var i: i32 = 0
    var j: i32 = 0
    var x: i32 = 0
    for i from 0 to n limit 32:
        x = input[i]
        j = i
        while j > 0 and a[j - 1] > x limit 32:
            a[j] = a[j - 1]
            j = j - 1
        a[j] = x
    for i from 0 to n limit 32:
        output[i] = a[i]
    return n
```

```
> node calima/calima.mjs run calima/examples/sort_bytes.calima 5 3 9 1 3
1 3 3 5 9
> node calima/calima.mjs run calima/examples/newton_sqrt.calima 2
1.414213562373095
> node calima/calima.mjs run calima/examples/halt14_output_length.calima 5
halt 14 (the entry's result is more than the output bound)
```

`calima/examples/hex_bytes.calima` exercises an ordered 16-entry byte lookup table and
bounded input-to-output streaming. For input bytes `0`, `1`, `255`, it writes `0001ff`.
`calima/examples/base64_bytes.calima` encodes at most 1024 input bytes to at most 1368
Base64 bytes. Its Native and WebAssembly results are compared with Node's Base64 encoder
at the empty, tail and bound cases by `tests/calima_base64.mjs`.

## Added in r009

`f64`, bytes in and out, arrays and `for`. Calima R001 does not have them, so their syntax was
chosen here. The rule followed: the plainest form that fits the grammar above, every bound
written in the source, no silent conversion, and a lowering that can be read off a table.
The decisions:

1. **One integer type for a function stays the rule; `f64` stands beside it.** A literal
   without a point is still an integer of the function's one integer type, so no literal needs
   its type written and none is typed by its surroundings. The price: no two integer widths in
   one function, as before.
2. **An `f64` literal is told by its form** (a point with digits on both sides, or an
   exponent). `2` is never an `f64` and `2.0` never an integer. Tessera's looser spellings
   (`1.`, `-.5`, `00.5`) are not admitted.
3. **`/` exists for `f64` only.** For integers the question "which way does it round" keeps
   `quotient` and `remainder`; for f64 there is one division.
4. **`>=`, `<=` and `!=` on `f64` are the negations of `<`, `>` and `==`**, as they are for
   integers and as Tessera writes them. With a NaN on either side they are therefore true,
   where IEEE 754 says false. Test `x == x` to tell a NaN.
5. **A conversion is written as the type's name: `f64(n)`, `i32(x)`.** The type names are
   reserved already, so no word is added. There is no conversion between integer widths (a
   function has one), and none to or from boolean. `T(x)` cuts toward zero and halts 5 outside
   T; for u64 it also halts from 2^63 up, because Tessera's `ftoi` does.
6. **The maths forms keep Tessera's names** (`fsqrt`, not `sqrt`), so the lowering is the same
   word and no common name is taken. All nine of Tessera's are there.
7. **New reserved words:** `f64 length fsqrt ffloor fceil ftrunc fround fabs fsin fcos ffma`.
   A program that used one of them as a name was accepted before r009 and is refused now.
   This is the one way r009 changes an older program; every other program lowers to the same
   Tessera text as before (checked on the examples and on 2000 random programs).
8. **The bounds of the streams are in the effects line**, beside the statement that the
   function has the effect: `effects input 64 output 64`. A loop states its bound in its own
   line (`limit N`); a stream is an effect, so its bound is stated where the effect is. The
   bounds belong to the program, so the entry function states them and every other function
   that has the effect repeats the same numbers.
9. **The input bytes and the argument words are one thing**, the module's input. So an entry
   function that reads the input takes no parameters. The output bytes and the result word are
   one thing too: with `effects output` the result is the number of output bytes (as Tessera's
   entry returns it), and a result above the bound is halt 14, a code this front end adds
   beside its 12 and 13.
10. **`input` and `output` are used like arrays**: `input[i]`, `length(input)`,
    `output[i] = v`. A byte has the function's integer type, so the bound must fit that type,
    and a value outside 0..255 cannot be written (halt 5). The output cannot be read back:
    a WebAssembly instance keeps its output area from run to run and a native program starts
    with zeros, so a read could tell the two apart.
11. **An array is a `var` line and belongs to its function.** Tessera has no arena parameters,
    and Calima no recursion, so one arena for each array of each function is exact. Tessera's
    arenas keep their contents from call to call (and in WebAssembly from run to run), so the
    array is filled with its literal at every entry: nothing is left over, and the cost
    (3N + 3 fuel) is stated instead of hidden. The fill value is a literal, not an expression,
    so that it is evaluated nowhere.
12. **An index has the function's integer type and is not tested by Calima.** It is cast to
    u64 and Tessera's `get` and `put` halt 4; a negative index is a very large u64.
13. **`for NAME from FIRST to END limit N:`**, with `limit` as in `while`. `from` and `to` are
    not reserved (they are read by their place), so no older program breaks. The variable is
    declared by a `var` line like every other, and its loop cannot assign it: then the count
    cannot overflow and the loop is Tessera's `for` exactly (in u64 the same form, in the other
    types the assign and the while that Tessera defines it to be).
14. **`run` starts a new WebAssembly instance for each run of a program with
    `effects output`**, so that a byte counted as output but never written is 0, as natively.

What was checked: every form above against values computed in plain JavaScript in
`calima/test.mjs`, by the reference evaluator and by the compiled module (JS target), with the
same fuel; 1500 random programs of these forms, evaluator against compiled module; and the
examples through the compiler program natively (`tests/calima_native.mjs`). `fsin`, `fcos`
and `ffma` in the reference evaluator are written out in JavaScript (the operations of
`source/mosaic_libm.py`, and exact integer arithmetic for `ffma`); the evaluator cannot see
which NaN a result is, only that it is one.

## Extensions beyond Calima R001

R001 is one function per source, of type i32 or u64. Three things are added here because Tessera
has them; each is small:

1. **Several functions in a file, and calls.** `name(args)` calls a function defined earlier in
   the file (so there is no recursion). The caller and the called function have the same type.
   The entry is the function named `main`, or else the last one.
2. **More widths.** The type of a function may be `i32`, `i64`, `u8`, `u32` or `u64` (still one
   width for a function).
3. **Comments.** `#` to the end of the line. The canonical text drops them.

An effects line stays mandatory. The forms added in r009 are in the section above.

## Differences from the R001 reference

Found by reading the reference and by the development comparison (1,500 random R001 programs:
the same canonical text for each, the same result for each of 5,958 runs; of 7,757 damaged sources
7,462 were judged alike, and the others are the first two points below or a second function):

- Spacing inside a line is free here (`function f(a:i32)->i32:`, `effects  none`, `return(a)`,
  `while a < b limit 3 :`). The reference wants the exact single spaces of the canonical text
  in the header, in `effects none` and around the keywords.
- The reference accepts `I32` and `U64` as the type of a parameter (the spelling of another
  view). Here a type is lower-case.
- The reference refuses the names `constructor` and `prototype` and a source over 60,000
  characters; these are limits of that program, not of the language, and are not kept.
- The reference evaluator has one budget of 100,000 steps that counts expression nodes too.
  Here the budget is the module's fuel, counted as Tessera counts it (halt 8).
- The reference reports refusals of a run by name; here they are the halt codes above:
  its range error is 5, division by zero 6, loop limit 9, argument outside the type 12,
  requirement 13.

## Not there yet

- Records, arrays of more than one field, arrays as parameters, arrays shared by functions,
  byte arenas and data forms.
- Bit operations and shifts, casts between integer widths, two integer widths in one function.
- Word access to the streams (`getword`, `get32`), reading the output back, and `f64`
  values in the streams other than through the result word.
- Loops that count down or by another step (write them with `while`).
- Platform bindings: a Calima function has no effect but the two byte streams.
- A view from Tessera back to Calima.
- Recursion, and calls between functions of different integer widths.

## Files

| File | What it is |
|---|---|
| `calima.mjs` | parser, checker, printer, lowering to Tessera, reference evaluator, command line |
| `generate.mjs` | two seeded generators of random well-typed programs, for the tests: one for the language before r009, one for the r009 forms |
| `test.mjs` | the tests: `node calima/test.mjs` prints `RESULT PASS n checks` |
| `examples/*.calima` | the example programs |
| `examples/EXPECTED.json` | for each example, argument sets with the expected value or halt |
