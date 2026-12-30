# Mosaic Compiler Explorer

Build with `node explorer/build.mjs` from the repository root. Open
`build/Mosaic-Compiler-Explorer.html` in a current Chromium browser. This one
file contains the compiler sources and examples. It needs no server. The
application is Hosted. It uses the Playground's checked Calima frontend,
the Tessera compiler running as WebAssembly and Polyglot's scalar model.
The compiler core and its qualification do not depend on Explorer.

## Try a change

1. Run **Double a number** with 21. Change the multiplier to 3 and run again.
   The result changes from 42 to 63. Calima arguments are decimal. Select
   **Tessera byte loops** for a module with hex input. Examples replace the
   current editor text. Save any edits you need before switching examples.
2. Open **Semantics** and choose a projection. A round trip is reported only
   when the projected text parses back to the same canonical model. The nine
   view names belong to the Polyglot scalar profile. See
   [language coverage](../LANGUAGE-COVERAGE.md) for Native admission.
3. Select **Lower** on the compiler path. **Atlas** reads definitions and
   direct calls from the bundled Win64 writer. It links callers and callees.
4. In **Observatory**, advance past the declarations and watch the byte count
   grow. The highlighted position refers to the input Tessera, which includes
   generated wrappers for Calima. Save a step as JSON to compare runs.
5. **Targets** shows complete Windows x64, Linux x64 and WebAssembly products
   with SHA-256 and an offset inspector. Source maps in this view cover
   Windows and WebAssembly. The browser runs bounded WebAssembly. Modules
   requiring host bindings need an appropriate host.
6. In **Bootstrap**, rebuild each writer from source. The reference digests
   are computed during bundling. For an independent native self-rebuild use
   the repository's fixed-point procedures on Windows and Linux.

## Observation contract

`observer.mjs` inserts calls into a private copy of the Win64 writer by
matching named sites in main exactly once. `observe.hlir` emits a record at
the requested step. The browser and Native command use the same instrumented
source. Only the observer is executed by the Native command. It takes a
plain Tessera module and one positive step number, for example

```
node explorer/native.mjs examples/06_loops.hlir 1
```

Build the host compiler first with `node tools/build-native.mjs`. The Node
adapter builds the observer with that compiler and removes the temporary
executable. No WSL is needed on Windows. Each new step replays compilation
up to the selected point. The browser caches prior steps for the current
source. The observer has its own capacity and fuel costs. An observation
failure does not determine source admission.

The request prepends a six-byte comment (semicolon, four decimal digits,
LF). The response holds nine little-endian unsigned 32-bit values. They are
version 1, step, phase number, original Tessera byte offset, node count,
function count, storage cells, relocations and output bytes. Phases in
order are scan, declaration per function, runtime, lowering per function,
resource check, relocation and PE packaging. The exported
`mosaic.compiler.step.v1` event adds the phase name, target, one-based line
and column, instrumented source SHA-256 and input SHA-256. The byte offset
is zero-based. It points to the module or function keyword.

## Local verification

- `node tests/explorer_observer.mjs` compares native and WebAssembly records
  and checks the final size against the ordinary writer.
- `node tests/explorer_ui.mjs` drives the offline file in a temporary
  headless Chrome profile. Set `PLAYGROUND_BROWSER` if needed. Optional
  arguments are a Mosaic skin v1 JSON file and, on Windows, the reviewed
  HeadlessRunner Universal projection HLIR. The latter check rebuilds the
  pinned projection and compares the geometry and disabled states of
  actual browser buttons. It does not attach a native input driver.
- Appearance imports data-only Mosaic skin v1 files, checks both palettes
  and retains local settings where browser storage is available. The six
  color roles are surface, card, text, secondary, accent and onAccent.
  Desktop controls use the skin size as a CSS pixel height. There is no
  dependency on an Android appearance provider.
