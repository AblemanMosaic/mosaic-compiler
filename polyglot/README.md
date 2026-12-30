# Mosaic Polyglot C front end

A bounded subset of C, compiled here: the C source is read into the typed model of Mosaic
Polyglot, MCIR, and the MCIR is lowered to a Tessera module. From there the program is what any
Tessera program is: a Windows x64 or Linux x64 program written by the compiler itself, or a
WebAssembly module, with fuel, stated loop bounds and numbered halts.

```
C source --polyglot/cread.mjs--> MCIR (encoding v1) --polyglot/lower.mjs--> Tessera --> native, wasm
                                      ^
            Polyglot's own pipeline (Clang AST -> MCIR) writes the same MCIR for the programs
            both admit; two of its files are in fixtures/ and compile here too
```

**Status: candidate (r010).** This is the third language compiled in this repository, after
Tessera and Calima. It is not a C compiler: it admits integer programs of a stated shape (below)
and refuses the rest with a reason.

## What is here and what stays in Polyglot

| | Here | Only in Mosaic Polyglot |
|---|---|---|
| Reading C | `cread.mjs`, in Node, for the subset below, no Clang | Clang 19 reads C into an AST; Polyglot lifts the AST into MCIR |
| The typed model | MCIR encoding v1: the same 38-entry legend, node shapes and implicit conversions made explicit as `coerce` nodes; for the lab's whole-program fixture (v28) the reader's MCIR is byte for byte the one Polyglot's Clang route wrote | MCIR of complete applications with pointers, globals, imports, ABI and effect contracts |
| Lowering | MCIR to Tessera (`lower.mjs`), and through it native programs and WebAssembly | MCIR to Rust and to Python, with behaviour compared across GCC, Clang, LLVM IR, Rust and Python |
| Evidence | three targets agree on every example; GCC builds of the same C sources agree on recorded and random inputs | qualification of whole programs in a sandboxed runner, independent repository selection |

Nothing of Polyglot's Clang route, MCIR-to-Rust/Python projection, runner or receipts is in this
C front end. `profiles/` separately retains Polyglot's checked-integer source-view parser and
projector for Go, Python, Rust and restricted Haskell. What came into this C front end from
Polyglot is the typed model and its encoding, the whole-program
fixture with its MCIR, the shape of its admitted C (direct calls, no pointers, fixed-width
integers) and the programs the lab studied, which the examples follow (provenance below).
The admission rules are this front end's own: wider than Polyglot's pure C application profile
in some places (arrays, structs, `getchar`/`putchar`, `switch`), narrower in others (no
pointers at all, no `printf`, no `long`).

## Use

Node 22 only. From the repository root:

```
node polyglot/pgc.mjs mcir FILE.c                         the MCIR as JSON
node polyglot/pgc.mjs tessera FILE.c [options] > F.hlir   the Tessera module
node polyglot/pgc.mjs run FILE.c [options] < in > out     compile with the JS target and run;
                                                          exit code = halt code (0 = completed)
node polyglot/pgc.mjs tessera FILE.mcir --bound N         an MCIR file (from Polyglot) instead
cmd /c "build\mosaic-compiler.exe < F.hlir > F.exe"       then natively, as for any Tessera
node polyglot/test.mjs                                    the tests that need Node only
node tests/r010_polyglot.mjs build/mosaic-compiler.exe    three targets and the GCC reference
```

Options: `--fuel N --input N --output N --depth N --status exit|byte --bound N --name NAME`;
they override the source's `/* mosaic: ... */` annotation. A refused source prints
`refused: LINE:COLUMN: reason` and exits 1. As a module: `readC(text)` gives the MCIR object,
`lower(mcir, options)` the Tessera text, `compileC(text, options)` both steps.

A program is bytes in, bytes out: `getchar()` reads the next input byte, `putchar(c)` writes one.

```c
/* mosaic: fuel=1000000 input=65536 output=16 */
#include <stdio.h>

int main(void) {
    int lines = 0, c;
    /* bound 65536 */
    while ((c = getchar()) != EOF)
        if (c == '\n') lines++;
    putchar('0' + lines % 10);
    putchar('\n');
    return 0;
}
```

## The admitted subset

| Part | Admitted |
|---|---|
| Unit | one C11 translation unit, printable ASCII |
| Preprocessing | `#include <stdio.h>`, `<stdint.h>`, `<stddef.h>`; `#define NAME` constant integer expression. Nothing else |
| Types | `int`, `unsigned int` (`unsigned`), `unsigned char`, `long long`, `unsigned long long`, `uint8_t`, `uint32_t`, `int32_t`, `uint64_t`, `int64_t`, `size_t`; `void` as a return type |
| Constants | decimal, hex and octal integer literals with no suffix, `u`, `ll` or `ull` (C's rules pick the type); character literals 0..127 with simple escapes; `enum { ... }` constants (variables of an enum type are refused: declare them `int`) |
| File-level variables | scalars (optionally initialised with a constant); arrays of one or two dimensions of a scalar type (optionally initialised with a list; `const` ones must be); `struct` variables and one-dimensional arrays of structs; a scalar-field-only struct variable may have a constant initializer list |
| Structs | `struct NAME { ... };` whose fields are scalars or one-dimensional arrays of scalars |
| Functions | up to 12 parameters; a parameter is a scalar or an array (`T a[]`, `T a[N]` or `T *a`, of a scalar or a struct, `const` or not); returns a scalar or `void`; prototypes; `main` is `int main(void)` |
| Locals | scalars, optionally initialised; one-dimensional arrays of a scalar type, optionally initialised with a list (not in a recursive function) |
| Statements | blocks, declarations, expression statements, `if`/`else`, `while`, `do`/`while`, `for` (any of its three parts may be empty), `break`, `continue`, `return`, `switch` with `case` and `default` |
| Expressions | `+ - * / % << >> & | ^ ~ ! && || < > <= >= == !=`, unary `+ -`, casts to an admitted type, `?:`, `=` and every compound assignment, `++`/`--` before or after, `a[i]`, `a[i][j]`, `s.f`, `s.f[i]`, calls |
| Library | `getchar()`, `putchar(c)` and `EOF`, from `<stdio.h>` |

## Refused, with the reason given

| Construct | Why |
|---|---|
| pointers other than array parameters: `*p`, `&x`, `->`, pointer arithmetic, `NULL`, passing `a + 1` or `&a[i]` | Tessera has no addresses; an array reaches a function whole, by its name, as a region |
| `char`, `signed char`, `short`, `long`, `unsigned long`, the 16-bit and signed 8-bit types, `float`, `double`, `_Bool`; the `l`/`ul` suffixes | no Tessera type of that width or signedness, or a width that differs between Windows and Linux (`long`) |
| string literals, `sizeof`, the comma operator, `goto` and labels, `typedef`, `union`, `extern`, `volatile`, static locals, local structs, nested structs, struct parameters and results, function-like macros, `#if` and every other directive, other headers | outside the subset; each has its own message |
| a loop without `/* bound N */` directly before it | C loops are unbounded; Tessera's are not |
| recursion without `/* mosaic: depth=N */`; a local array in a recursive function | see Bounds |
| `int main()` (an empty list), `void main(void)` | write `int main(void)` |
| a `case` that falls through into the next one | end each case with `break`, `continue` or `return`; stacked labels (`case 1: case 2:`) are fine |
| an expression whose result could depend on the order C leaves unspecified | see "Order of evaluation" |

## Bounds

| Bound | How it is stated | What happens when it is passed |
|---|---|---|
| a loop | `/* bound N */` directly before `for`, `while` or `do`: the most times its body may run, 1..150,000,000 | halt 9, before the body would run once more. An inner loop gets its full bound on every pass of the outer one |
| fuel | `/* mosaic: fuel=N */` (default 10,000,000): Tessera's fuel, counted on the lowered program (section 12 of `LANGUAGE.md`), not on C statements | halt 8 |
| input | `/* mosaic: input=N */` (default 65,536): the most input bytes | a native program given more exits 2; the JS runner returns halt 2 |
| output | `/* mosaic: output=N */` (default 65,536): the most bytes `putchar` may write | halt 4 at the `putchar` that does not fit (the C program would write it) |
| call depth | `/* mosaic: depth=N */`, 1..500, becomes `(depth N)`: at most N calls active at once, `main` counted (the entry calls it) and the calls of `getchar`, `putchar` and the comparison-value helper counted too | halt 32. Without the annotation any recursion is refused |

The annotation is one comment `/* mosaic: key=value ... */` anywhere at file level, with the keys
`fuel input output depth status`. An MCIR file states no loop bounds; `--bound N` gives one bound
to every loop of such a file.

## C semantics on Tessera

Every C operation whose result C defines gives that result. Where C leaves the behaviour
undefined, the program either halts with a numbered code or, in the cases listed, gives a
defined value; it never does anything else. Programs are compared with GCC only on inputs where
the C program's behaviour is defined.

| C | Here |
|---|---|
| integer types | each admitted type has the same width and signedness on Windows x64 and Linux x64, and maps to one Tessera type: `int`, `int32_t` to `i32`; `unsigned int`, `uint32_t` to `u32`; `unsigned char`, `uint8_t` to `u8`; `long long`, `int64_t` to `i64`; `unsigned long long`, `uint64_t`, `size_t` to `u64` |
| integer promotions, usual arithmetic conversions, conversion on assignment, argument and return | C's rules, applied by the reader and written into the MCIR as `coerce IntegralCast` nodes, as Clang writes them; each becomes a Tessera `cast` (the low bits, sign- or zero-extended: what C defines for unsigned targets and what GCC defines for signed ones) |
| unsigned `+ - *`, `++`, `--` | wrap, as C defines (`add sub mul`) |
| signed `+ - *`, `++`, `--`, unary `-` (C: overflow is undefined) | checked: `cadd csub cmul` halt 5 on overflow |
| `/` and `%` | `sdiv srem` or `udiv urem`; by zero halt 6 (C: undefined); `INT_MIN / -1` halts 5 (undefined); `INT_MIN % -1` gives 0 (undefined in C) |
| `<<` and `>>` | `shl`, and `ashr` for a signed left operand (GCC's definition of the implementation-defined case), `lshr` for an unsigned one. A count that is negative or not below the width halts 7 (C: undefined). Not halted although C leaves them undefined: a left shift of a negative value or one whose result does not fit (the bits wrap), and a count wider than the left operand's type whose low bits are in range (it is cast to the operand's type first) |
| array index out of range (C: undefined) | halt 4, also through an array parameter |
| a comparison, `&&`, `||`, `!` | Tessera's `lt`, `eq`, `not`, `andthen`, `orelse`: the right side of `&&` and `||` is evaluated only when C evaluates it. Where a C program uses such a result as a number (`n += c == ','`) a small helper turns it into `0` or `1` |
| uninitialised locals (C: indeterminate) | zero at every call; a local array keeps what the last call left in it. A C program that reads them before writing them is outside what is compared |
| `getchar()` | the next input byte, 0..255, or `EOF` (-1) when the run's input is used up |
| `putchar(c)` | writes `(unsigned char)c` and returns it |
| `return S` from `main` | S = 0: the run completes with the bytes written. S = 12..31: the run halts with code S (Tessera's require codes) and, as every halted run, has no output. Any other S: halt 10, since a Tessera program's exit code is its halt code. With `/* mosaic: status=byte */` the run instead completes and writes S modulo 256 as one more output byte (output N + 1): the form for Polyglot's fixtures, whose observation is the exit status |

### Order of evaluation

Tessera evaluates operands left to right; C leaves the order of most operands unspecified. The
front end therefore refuses an expression whose result could depend on the order:

- two calls in one expression where one may write state the other reads or writes. State is a
  file-level variable, the array behind an array parameter, or the input and output streams;
  what a function may read and write is worked out over the whole call graph;
- a call that may write state the same expression also reads outside the call's arguments
  (`g + f()` where `f` assigns `g`);
- more than one assignment, `++` or `--` inside one expression (beyond the outermost
  assignment), one that assigns an array element or a field, one inside the right side of `&&`
  or `||`, and one whose variable the expression also uses elsewhere (`x = x++ + 1`).

What remains is evaluated left to right; an assignment, `++`, `--` or `?:` inside an expression
is evaluated first, as a statement before it (`while ((c = getchar()) != EOF)`, `buf[n++] = c`,
`putchar(d < 10 ? '0' + d : 'a' + d - 10)`). Any order then gives the same result, except which
halt code is reported when two operands would both halt (and `a > b`, `a <= b` evaluate `b`
first). A call's arguments are evaluated before the call, as in C.

## How each construct is lowered

C names keep their spelling, lower-cased, behind a prefix, and are numbered if two collide:
`v_` locals and parameters, `f_` functions, `g_` file-level scalars, `a_` file-level arrays and
structs, `l_` local arrays, `m_` struct fields, `d_` initial-value tables, `pg_` the front end's
own helpers and temporaries.

| C | Tessera |
|---|---|
| local scalar, scalar parameter | local, parameter |
| file-level scalar | `(arena g_x 1 (record (v T)))`, read and written at index 0; its initial value is set at the start of the run |
| file-level `uint8_t a[N]` | `(arena a_a N (bytes))`; `const` with initial values: `(data a_a (hex ...))`; initial values otherwise: a data form copied in at the start (`copy`) |
| file-level `T a[N]`, other T | `(arena a_a N (record (v T)))`; initial values from a data form, by a `for` at the start |
| `T a[N][M]` | `(arena a_a N (record (v T M)))`, read with `geta`, written with `puta` |
| `struct S x`, `struct S a[N]` | an arena of 1 or N records of S's fields, `(m_f T)` or, for an array field, `(m_f T COUNT)` |
| `struct S x = { ... }` with scalar fields | initial nonzero field values become ordered `put`s in the entry prologue; omitted trailing fields start at zero |
| local array | an arena of its own for the function; its initialiser becomes `put`s where it is declared |
| array parameter | a region parameter: `const uint8_t a[]` is `(bytes read)`, `uint8_t a[]` is `(bytes)`, an array of another scalar `(record (v T))`, an array of `struct S` a record shape of S's fields |
| `x = y` of struct type | `copy` of one record |
| `if`, `while` | `if` with both branches, `while LIMIT`, LIMIT the stated bound |
| `for (i = A; i < B; i++)`, `i` a local not assigned in the body, no `break` | Tessera's `for LIMIT i A B` |
| any other `for`, `do`/`while`, a condition with an assignment in it | a `while` with a boolean that holds whether to go on; the condition's statements run before each test |
| `break`, `continue` | a boolean flag for the loop (or switch); the statements after one that may jump are guarded by it |
| `switch` | its value in a temporary, then a chain of `if`s; `default` last |
| `getchar`, `putchar` | helper functions over a two-cell arena `pg_io` that holds the input and output positions |
| `main` | `f_main`, called by the entry `pg_entry`, which first sets the initial values, then turns `main`'s result into the run's result (`pg_exit`) |

## Examples and where they come from

The examples are written for this repository. Each follows a program or format that the Polyglot
lab worked with (named here by project and commit, as the lab pinned them); where that program's
code was third-party, nothing of it was copied, except that the AES example follows tiny-AES-c,
which is in the public domain (Unlicense).

| Example | What it does | Lineage in the Polyglot lab |
|---|---|---|
| `pure_app.c` | `sum_to` and `main`; exit status 55 (status=byte) | the lab's whole-program fixture v28: the same C, plus the annotation and a bound; its MCIR files are `fixtures/v28-pure-app.mcir` and `fixtures/v28-pure-app-edited.mcir` (`sum_to(11)`, status 66), written by Polyglot's Clang route |
| `crc8.c` | CRC-8, table built for a polynomial (0x97 and 0x1d) | CRC8-Library at commit f81864daa56028d689d501dbc96d5aad98b7abdc (MIT), the lab's V37 independent byte-operations test: the same method (build the table, one lookup a byte, default polynomial 0x97) |
| `crc32.c`, `adler32.c` | CRC-32 and Adler-32, the two checksums of zlib (Adler-32 with zlib's 5552-byte fold) | zlib, met in the lab's zpipe frontier; standard algorithms, written anew |
| `csv.c` | an RFC 4180 CSV state machine: field counts and lengths, status 12 on an open quote | csvParser at commit 2342669483593fba9392659fd74d0ae2d1e0aa8b, the lab's V29/V30 independent test: the cases of its fixtures (quoted commas, multi-line quotes, empty cells, unclosed quote) |
| `ini.c` | INI sections and pairs, trimmed, comments, status 13/14 on errors | inih, the lab's long-running inih case (`inih-repo`, V45): inih's default syntax rules |
| `aes128.c` | AES-128 encryption of one block (FIPS-197 vector) | tiny-AES-c at commit 23856752fbd139da0b8ca6e471a13d5bcc99a08d (Unlicense), the lab's V33/V35 byte-operations test: its state layout, key expansion and MixColumns formulation; the S-box is computed, not copied |
| `records.c` | an array of structs with an array field, insertion sort by whole-record assignment (`copy`), a record region parameter | no single lab program; arrays of small structs are the shape of JSMN's token array in the lab's JSMN cases |
| `csv_shape.c` | separator and record counts using a file-level initialized configuration struct | GCC reference on recorded and seeded inputs |
| `format_decimal.c` | bounded decimal parsing and `uint64_t` formatting through `getchar`/`putchar`, without `printf` | GCC reference on recorded and seeded inputs, including the maximum `uint64_t` |
| `calc.c` | integer expressions by recursive descent, `depth=70` | TinyExpr at commit ba2e32bbcc2d1e644a7e132d24c2f542821cabe0 (zlib licence), the lab's TinyExpr REPL: the same descent (expression, term, factor), integers only |

`examples/EXPECTED.json` holds 54 inputs and the result of each. The test also adds
seeded inputs; 120 runs per host were compared with C built by GCC (`-std=c11 -O2`).

## Tests

`node tools/source-locations.mjs C FILE.c --target wasm|win64|linux` joins statement line and
column origins to compiled byte ranges. Function-level forms use the function declaration;
helper forms use `precision: "generated"` with null source coordinates. Origins are carried in
memory only, so canonical MCIR JSON and normal Tessera output are unchanged.

- `node polyglot/test.mjs` (Node only): the reader's MCIR of the v28 fixture against Polyglot's,
  byte for byte, and the fixtures lowered and run; every recorded example input on the JS
  target; 14 probe programs for conversions, operators, struct initialization and every halt; the shapes of the
  lowering (`for`, `copy`, region parameters, data forms); 38 refusals with their reasons.
- `node tests/r010_polyglot.mjs build/mosaic-compiler.exe`: every example, probe and fixture
  through the compiler with `(target wasm)` (the bytes must equal the JS target's) and natively
  (the program must give the JS target's output and halt, and the recorded result) on the
  recorded inputs and on seeded random ones; then, if `gcc` is on the PATH, the original C
  built with GCC on the same inputs against the native Mosaic program. Without `gcc` that part
  is skipped and a line says so.

Measured on Windows 11 x64 with GCC 16.1.0 (MSYS2 UCRT64): 374 checks, 107 runs compared with
GCC, no difference.

## What is not claimed

- That a C program and its Mosaic program agree on every input. They agree on the inputs that
  were run, recorded and random, and the conversions and operators are C's by construction;
  nothing here proves equivalence.
- Anything about a C program with undefined behaviour beyond what "C semantics on Tessera" says.
- That this is Polyglot's C front end. Polyglot reads C with Clang; the reader here is a separate
  implementation of a subset, which writes the same MCIR as Polyglot for the one whole-program
  fixture it was compared on (v28 and its edited form). For other programs its MCIR follows
  encoding v1 as far as this subset needs, and has not been compared with Polyglot's.
- That MCIR from Polyglot in general can be lowered here. The lowering reads the subset's nodes
  and sorts; file-level variables and structs are read from this front end's own encoding of
  them (`polyglot.globals` entries `{sort, init}` and `mosaic.records`), which has not been
  checked against how Polyglot encodes them, since the fixtures here have none.
- Linux results for the GCC comparison: the tests run the native programs and GCC where they
  are run; the figures above are from Windows.
