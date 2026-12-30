# Security

## What is in scope

The compiler takes untrusted source text and is meant to answer every input by writing a
program or refusing with a code, within its own fuel. The programs it writes are meant to stay
inside their declared arenas, fuel and loop limits, and to reach the platform only through
declared bindings. Any input that breaks one of these is a security defect:

- a source that makes the compiler crash, hang, or write outside its output;
- a compiled program that reads or writes outside its arenas, runs past its fuel, or calls
  something it did not declare;
- a difference between the native and WebAssembly behaviour of the same source that a host
  could be misled by.

The bridges and the host header in `native/` pass pointers between a C host and compiled code;
mistakes there are in scope too. The test carriers and the playground are conveniences, not
security boundaries.

## Ordinary module checks

After building the Native compiler, run `node tests/native_runtime_contract.mjs`
on each supported host. The test builds the same Tessera cases with both
compiler engines, checks the WebAssembly bytes against the independent
target and verifies the exact import list. The host executable and WebAssembly
instance each have expected outputs and halt codes.

- The Core fixture covers byte, word and record operations, array fields,
  region parameters, both kinds of copy, input and output lengths, call
  depth, loop limits and fuel. A kept instance also checks that the valid
  input extent shrinks on a shorter frame. Core-f64 repeats array bounds
  with floating-point elements.
- The platform and system cases check missing imports, a missing native
  host, console access, and the single-region write count. Compile-time
  cases cover undeclared effects and attempts to write read-only regions.
- WebAssembly exposes storage after a halt. These checks also verify that a
  failed copy does not commit a partial write. A standalone process exposes
  only its exit status and output streams after a halt.

The fixed cases provide regression evidence for ordinary modules on the
[tested hosts](SUPPORTED-HOSTS.md). They cannot establish memory safety for
arbitrary machine code. The CLI guard is tested separately with
`node tests/native_trust_guard.mjs`.

For the larger comparison run `python -B qualify.py --ordinary` on Windows
or `python3 -B qualify.py --ordinary` on Ubuntu. This checks the existing
compiler's fixed point and compares its WebAssembly output with the strict
JavaScript target. Each host runs its own executable format. The Linux check
also builds a PE writer with Mosaic to supply layout metadata. The carrier
and Tessera replay compare frame results, fuel, host calls and arena contents
against WebAssembly. These tests use trusted qualification tools. They cover
compiler-generated programs and do not authorize loading arbitrary bodies.

## Trusted native body execution

`native_exec` is a trusted qualification capability. A source that declares it
can supply machine-code bytes for execution. Its shim checks extents, and the
Tessera body validator checks instructions, but neither proves that computed
memory addresses stay in bounds. Never grant this effect to untrusted modules or
untrusted body bytes. It is outside all four conformance profiles. Direct
compiler invocation remains a low-level trusted operation.

The Native CLI requires `--trusted-native-exec` (PowerShell
`-TrustedNativeExec`) for build, check, run, inspect and explain when a
Tessera source declares the binding. The guard and compiler use the same
source snapshot. A Tessera scanner distinguishes binding heads from comments,
quoted bytes and longer names. It reports the name's zero-based byte offset
and one-based line and byte column before any target prefix is added.
Scan failures refuse the source. Above the scanner's 2,097,168-byte limit,
the CLI accepts only sources without the literal spelling `native_exec`
unless trust is explicitly granted. The flag provides no execution isolation.

The CLI's Native compiler engine rejects empty successful output, unexpected artifact
headers and malformed refusal frames; Compare mode also requires byte-identical output
from the Hosted engine. These checks guard the compiler process protocol. They do not
validate `native_exec` body addresses or make a supplied compiler executable trustworthy.

The 512 KiB call-frame estimate excludes declared storage and runtime stack
overhead. Fixed Core probes passed with a 2 MiB native stack budget on the
hosts in `SUPPORTED-HOSTS.md`; one Core probe overflowed a deliberately reduced
1 MiB Windows stack. These are measurements, not a bound for arbitrary hosts.

## Reporting

Please use the repository's private vulnerability reporting ("Report a vulnerability" under the
Security tab) rather than a public issue. Include the source text, the command, and what you
saw. There is no bounty.

## Status

The [qualification checks](README.md#qualification) cover the listed
hosts and fixtures. Mosaic has had no independent security review.
