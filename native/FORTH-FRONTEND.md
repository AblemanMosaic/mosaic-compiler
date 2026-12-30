# Native Forth frontend

`forth_frontend.hlir` is a Tessera-authored frontend for the complete bounded value profile
defined in `polyglot/forth/README.md`: unsigned decimal literals, case-insensitive `DUP`,
`SWAP`, `OVER`, `ROT`, `+`, `-` and `*`, with one final u64 stack value. It admits ASCII
source up to 1 MiB, at most 8192 words, 120 live stack values and 256 digits per literal.
It lowers decimal values modulo 2^64, including literals longer than 20 digits. This is a
bounded Forth profile, not general Forth with definitions, dictionaries or I/O words.

Normal output is byte-identical to `polyglot/forth/compile.mjs` for admitted source. A
leading byte `0x01` emits a compact line map, with `entries` of `[generatedLine,
sourceLine, sourceColumn]`. A leading byte `0x02` emits a versioned refusal record with
`code`, `line` and `column` on invalid source. The location agrees with the retained
adapter on the checked refusal classes. The codes are: 1 source size, 2 non-ASCII, 3
literal digits, 4 unknown word, 5 word count, 6 stack underflow, 7 stack capacity and 8
final stack depth. Normal and map modes halt 13 without output for refused source.

Windows and Linux host scripts `build-forth.ps1` and `build-forth.sh` use only an existing
Native compiler and the Tessera frontend to build native host, cross-native and WebAssembly
programs. `native/mosaic.ps1` and `native/mosaic.sh` expose build, check, run, Inspect and
Explain for `.forth` files. Inspect joins the line map to `map2` byte ranges on Windows
and Linux and `mapw2` ranges for WebAssembly. Generated wrapper code has source line
and column zero. The scripts need neither Node nor Python. Qualification uses them as test carriers
and compares execution with the separate Python reference.
