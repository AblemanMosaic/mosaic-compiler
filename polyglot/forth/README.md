# Bounded Forth profile

This source path implements the historical COMP20D stack subset, not general Forth. ASCII
whitespace separates decimal unsigned literals, `DUP`, `SWAP`, `OVER`, `ROT`, `+`, `-` and `*` (words are case
insensitive). Arithmetic wraps modulo 2^64. The program must leave exactly one stack value;
the compiled module writes it as an eight-byte little-endian word. There are no I/O words,
definitions, loops, dictionaries or external effects.

The adapter has explicit limits: 1 MiB of ASCII source, 8192 words, 120 live stack values and
256 digits per literal. It refuses unknown words and stack underflow before lowering. Each
source word carries a line and column through `tools/source-locations.mjs` to the three targets.

The original COMP20D words are joined by `OVER` (copy the second stack value) and `ROT`
(move the third value above the top two). These added words use the same bounded stack
and modular-u64 arithmetic contract; they are not claims about the historical handoff.

The original profile follows the Forth source contract in the retained successor handoff's
`compiler-successor-language-forth-source-profile.v1.json`, including the fixture
`5 DUP * 17 +`. It lowers directly to Tessera, a different backend from that handoff's MCCT
runtime. `tests/forth_profile.mjs` compares thirteen defined programs with the separate Python
interpreter in `reference.py`, native execution and WebAssembly output, and checks nine refusals.
