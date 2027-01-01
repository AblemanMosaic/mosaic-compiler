# Contributing

Issues and pull requests are welcome. This is a small project with one maintainer; replies can
take a while.

## Before you send a change

```
node tools/bootstrap.mjs . build/mosaic-compiler.exe     Node 22
python -B qualify.py                                      Windows x64, Python 3.12, GCC (MinGW-w64)
```

`qualify.py` must end with `"status": "PASS"`. If you have no Windows machine, run the Node
suites (`node tests/run.mjs`, `node examples/run.mjs`, `node calima/test.mjs`,
`node tools/check_language_json.mjs`) and say so in the pull request.

## Rules the project keeps

- **Two implementations agree.** A change to the language is made in the compiler's source
  (`source/growable-compiler-v1.hlir`) and in the JavaScript target (`wasm/`), with generated
  tests that compare them: the same bytes for `(target wasm)`, the same output and halt
  natively. `AGENTS.md` describes the steps.
- **Old programs keep their bytes.** A source that compiled before must compile to the same
  bytes after (`tests/r005_compat.mjs`), unless the changelog names the exception: the target, the
  reason, and who should compile again. [UPGRADING.md](UPGRADING.md) is what projects rely on.
- **Every form is bounded and defined.** No form may loop, allocate or fail without a stated
  limit and a stated halt.
- **Derived files are derived.** `source/win64-growable-compiler-v1.hlir`, `LANGUAGE.json`'s
  tables and `playground/index.html` are generated; change their inputs and regenerate.
- **Files are pinned by hash.** Keep line ends as they are (LF; `.gitattributes` turns
  conversion off) and keep Tessera and Calima sources ASCII.
- Python is run with `-B`; nothing is installed from the network.

## Licence

Contributions are accepted under the Apache License 2.0, as section 5 of `LICENSE` says.
