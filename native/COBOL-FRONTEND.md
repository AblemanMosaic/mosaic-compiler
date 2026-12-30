# Native COBOL frontend

`cobol_frontend.hlir` is a Tessera-authored frontend for the complete bounded COMP20C
profile defined in `polyglot/cobol/README.md`. It admits ASCII source up to 1 MiB,
at most 120 working-storage items, 8192 `ADD TO` statements, PIC widths 1..18,
and decimal values of at most 256 digits. Values are reduced modulo 2^64.
`DISPLAY` writes one u64 word. This is a bounded storage/add/display profile,
not general COBOL.

Normal output is byte-identical to `polyglot/cobol/compile.mjs` for admitted source.
A leading byte `0x01` emits a compact line map with entries of `[generatedLine,
sourceLine, sourceColumn]`. A leading byte `0x02` emits a versioned refusal record
with `code`, `line` and `column` on invalid source. Normal and map modes halt 13
without output on refused source. Refusal codes identify source size, ASCII,
required sections, declarations, widths, literals, `ADD`, names, statement count,
`DISPLAY`, `STOP RUN` and trailing content.

Windows and Linux host scripts `build-cobol.ps1` and `build-cobol.sh` use an existing
Native compiler to build host, cross-native and WebAssembly programs without Node,
Python, GCC or a linker. `native/mosaic.ps1` and `native/mosaic.sh` expose build,
check, run, Inspect and Explain for `.cob` files. Inspect joins the source line map
to `map2` byte ranges on Windows and Linux and `mapw2` ranges for WebAssembly.
Generated wrappers use source line and column zero. The test carrier
compares lowering with the Node adapter and execution with the separate Python
reference on both native hosts and WebAssembly.
