# Playground

`index.html` is the whole playground: one static file with the compiler, both languages and the
examples inside it. Open it from disk (`file://`) or serve it from any static host (GitHub Pages
works). It loads nothing from anywhere, and it stores and sends nothing.

What it does:

- **Tessera** and **Calima** modes, each with the repository's examples and their cases.
  In Calima mode the generated Tessera is shown beside the source as you type.
- **Run** (Ctrl+Enter): output as hex, text and 64-bit words (for Calima: the decoded value, and
  the reference evaluator's answer beside it), the halt code in words, fuel used and declared.
- **Refusals**: the source is compiled by the real compiler, which is written in Tessera and runs
  in the page as WebAssembly. Its category and byte offset are explained as `tools/explain.mjs`
  explains them: line, column, caret, a sentence and likely causes.
- **Two implementations**: the JS target (`wasm/sh2-wasm-f64-strict.js`) and the compiler must
  agree on every source, and their wasm modules must be equal byte for byte. If they ever differ
  the page says "Targets disagree": that is a bug worth reporting.
- **Downloads**: the `.wasm` module and the native Windows `.exe`, both made in the page.
  A platform module (`(effects platform)`) can be compiled and downloaded, not run: the page is
  not a host.
- **Inspect** (the View switch): the source beside a hex dump of the compiled output, for the
  WebAssembly module or the Windows program. Pick a function or statement (click, or Tab and the
  arrow keys, then Enter) to see the bytes that are its code, with the statements inside it in
  deeper shades; click a byte to find its statement. A summary line and a table of bytes per
  function come with it. The maps are the ones `tools/sourcemap.mjs` prints: the JS target's
  `sourceMap` for the module, and the compiler's `(target map)` output for the program, read by
  that tool's own functions. In Calima mode the map is of the generated Tessera. A map that
  breaks its rules is shown as "The map is not sound": a compiler bug worth reporting.

`index.html` is generated. Do not edit it: edit `src/` and run

```
node tools/make_playground.mjs          write playground/index.html
node tools/make_playground.mjs --check  exit 1 if it is stale
node tests/playground_test.mjs          check it, in Node and in a headless Edge or Chrome
```

The generator copies, without editing them, the JS target, `calima/calima.mjs` (without its
command line), the pure parts of `tools/explain.mjs`, `tools/bootstrap.mjs` and
`tools/sourcemap.mjs`,
`tools/refusals.json`, the compiler's source and the examples. A change in any of them makes the
page stale, and the test says so. `src/logic.js` is everything that is not the DOM; the test runs
it in Node, cut from the generated page.

A link can name a mode and an example: `index.html#calima/gcd`, `index.html#tessera/06_loops`.
With `/inspect` after it the Inspect view opens on the WebAssembly module, with `/inspect/win64`
on the Windows program: `index.html#tessera/06_loops/inspect`, `index.html#calima/gcd/inspect/win64`.
