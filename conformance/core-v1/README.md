# Tessera Core v1 conformance cases

Core v1 is a versioned subset of Tessera `sh2`. The source header remains
`(profile sh2)`; `core` is a check applied before compilation. Its limits and
forms are specified in `LANGUAGE.md` section 19 and `LANGUAGE.json`. This suite
fixes observable cases for Core v1. Future incompatible rules need a new suite
version; corrections to a mistaken case need an explained erratum.

`cases.json` is the machine-readable index. Each source in `cases/` is complete
and ASCII. An accepted case must pass `checkProfile(source, "core")`, compile to
the strict JavaScript target's exact WebAssembly bytes, and produce the stated
halt and output on native Windows or Linux and WebAssembly. A refused case must
be rejected by the Core profile checker with the stated diagnostic fragment.
The suite deliberately tests both a successful and a bounded recursive halt.

Run it from the repository root with a locally built compiler:

```text
node conformance/core-v1/run.mjs build/mosaic-compiler.exe
```

On Linux pass the Linux compiler path. The runner writes native programs only
under ignored `build/`. The fixed cases are a conformance baseline, not a proof
that all programs are safe or that a host has enough stack. The supported-host
matrix and stack budget probes are in `SUPPORTED-HOSTS.md` at the repository root.
