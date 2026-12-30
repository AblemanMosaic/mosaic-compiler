# Native BASIC bounded frontend

`basic_frontend.hlir` is a Tessera-authored BASIC-to-Scheme stage for the numbered,
modular-u64 expression profile in `polyglot/basic/README.md`. It admits ordered line
numbers, `REM`, `LET` bindings and one final `RESULT`, with decimal values, variables,
parentheses, `+`, `-` and `*`. Its 1 MiB ASCII source, 8192-token and 64-level expression
bounds follow the retained adapter. An explicit operator stack admits the 64-level
boundary without consuming Native call depth. This is a bounded profile, not general BASIC.

For admitted source, the stage writes byte-identical Scheme text to
`polyglot/basic/compile.mjs`. A leading byte `0x01` requests a compact map with
`[schemeColumn, basicLine, basicColumn]` entries. `build-basic.ps1` and
`build-basic.sh` feed that text to the Tessera-authored Native Scheme frontend,
compose both maps, and build Windows, Linux or WebAssembly output using an existing
Native compiler. The Native CLI accepts `.bas` for build, check, run, three-target
Inspect and Explain. No Node, Python, GCC or linker is needed for these operations.

A leading byte `0x02` requests a located diagnostic on refused BASIC source, with
`code`, `line` and `column`. Codes are 1 source size (host preflight), 2 non-ASCII,
3 token or node capacity, 4 unsupported expression token, 5 syntax, 6 binding,
7 unknown or forward variable, 8 line order, 9 missing result, 10 expression
depth and 11 a downstream Scheme refusal. For code 11, Explain maps Scheme
token capacity, generated-local capacity and depth refusals through the
Tessera emitter's expression map. Generated parentheses point to the BASIC
operator or binding that produced them. Outer Scheme wrapper tokens use
the nearest BASIC statement. The record includes `schemeCode`. Normal and
map modes halt 13 on BASIC-stage refusals. Native Explain writes the
diagnostic record to stderr; an admitted source reports acceptance.

The carrier passed 914 checks per native host for exact intermediate text,
maps, generated admission and refusal cases, and the 1 MiB boundary. The pipeline
carrier checks final program bytes and execution against the retained adapter.
The BASIC profile test compares nine defined program values with an independent
Python evaluator. The Node-free Native build lane now builds and executes the
same nine programs on each host and compares their values directly with Python;
its pipeline passed 89 checks per host.
An input larger than 1 MiB is rejected by the generated program's input limit
before frontend code runs; the host scripts reject it at preflight.

The 4,096-frame emission stack covers the longest left-associated chain
within 8,192 BASIC tokens. The grouping limit remains 64. The test compares
302 requests to one WebAssembly instance with separate Native processes,
including maps, refusals and recovery after a halt.
