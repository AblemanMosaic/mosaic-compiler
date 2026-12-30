# Bounded COMP20C COBOL profile

This adapter accepts one fixed free-format slice: `IDENTIFICATION DIVISION`, `PROGRAM-ID`,
`DATA DIVISION`, `WORKING-STORAGE SECTION`, one or more `01 NAME PIC 9(N) VALUE V`
declarations, `PROCEDURE DIVISION`, zero or more `ADD NAME TO NAME` statements, one
`DISPLAY NAME`, and `STOP RUN`. Statements end with a period and appear in that order.
Names and keywords are case insensitive. There are no files, records, conditions or loops.

This is the successor handoff's **modular-u64 value slice**, not ordinary COBOL decimal
display semantics. `PIC 9(N)` marks admitted unsigned storage (N is 1..18 here); values and
adds wrap modulo 2^64 regardless of picture width. `DISPLAY` writes one eight-byte
little-endian value. The adapter admits 1 MiB of ASCII source, 120 storage items, 8192 adds
and 256 digits per literal. Unsupported forms and unknown storage names are refused.

The source contract and fixture come from the COMP20C COBOL profile of the retained
successor handoff; this adapter targets Tessera instead of its MCCT backend. Source line and
column anchors join to the three targets' output bytes. `tests/cobol_profile.mjs` compares
ten defined programs with the separate Python evaluator in `reference.py`, native execution
and WebAssembly output, and checks seven refusals.
