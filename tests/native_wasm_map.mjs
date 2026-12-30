// The Tessera compiler owns the WebAssembly fine map. Check both host-source
// variants against the retained, independently implemented WebAssembly target.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {createRequire} from "node:module";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {wasmCompiler, compileWith} from "../tools/bootstrap.mjs";
import {defaultNativeCompiler, nativeHostTarget} from "../tools/compiler-engine.mjs";
import {readNativeMap2} from "../tools/sourcemap.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const baseSource = fs.readFileSync(path.join(root, "source/growable-compiler-v1.hlir"));
const generator = fs.readFileSync(path.join(root, "source/make_win64_compiler_source.py"), "utf8");
const pinnedBase = generator.match(/EXPECTED_BASE_SHA256 = "([a-f0-9]{64})"/);
assert.ok(pinnedBase, "Windows source generator base pin missing");
assert.equal(createHash("sha256").update(baseSource).digest("hex"), pinnedBase[1],
  "Windows source generator base pin is stale");
const target = createRequire(import.meta.url)(path.join(root, "wasm/sh2-wasm-f64-strict.js"));
const sources = [];
for (const directory of ["examples", "tests/fixtures/accept", "tests/modules", "lib"]) {
  const folder = path.join(root, directory);
  if (!fs.existsSync(folder)) continue;
  for (const name of fs.readdirSync(folder).filter(n => n.endsWith(".hlir")).sort()) {
    const text = fs.readFileSync(path.join(folder, name), "latin1")
      .replace(/^\s*\(target wasm\)\s*/, "");
    let reference;
    try { reference = target.compile(text); } catch { continue; }
    sources.push({name: directory + "/" + name, text, reference});
  }
}
assert.ok(sources.length >= 40, "WebAssembly source-map corpus shrank");
let checks = 1;
for (const source of ["source/win64-growable-compiler-v1.hlir", "source/growable-compiler-v1.hlir"]) {
  const compiler = wasmCompiler(root, source);
  for (const {name, text, reference} of sources) {
    const mapped = compileWith(compiler, Buffer.from("(target mapw2)\n" + text, "latin1"));
    assert.equal(mapped.halt, 0, `${source}: ${name} map refused`);
    assert.equal(Buffer.from(mapped.output).readBigUInt64LE(8), BigInt(reference.bytes.length),
      `${source}: ${name} map code length`);
    assert.deepEqual(readNativeMap2(mapped.output, 15).entries, reference.sourceMapFine,
      `${source}: ${name} fine map`);
    const built = compileWith(compiler, Buffer.from("(target wasm)\n" + text, "latin1"));
    assert.equal(built.halt, 0, `${source}: ${name} build refused`);
    assert.deepEqual(Buffer.from(built.output), Buffer.from(reference.bytes),
      `${source}: ${name} module bytes`);
    checks += 4;
  }
}
const host = nativeHostTarget();
assert.ok(host, "Native WebAssembly map stress check needs a native host");
const ownSource = fs.readFileSync(path.join(root, host === "win64" ?
  "source/win64-growable-compiler-v1.hlir" : "source/growable-compiler-v1.hlir"), "latin1");
const ownReference = target.compile(ownSource);
const ownMap = spawnSync(defaultNativeCompiler(root), [], {
  input: Buffer.from("(target mapw2)\n" + ownSource, "latin1"),
  maxBuffer: 1 << 25, timeout: 60000, windowsHide: true,
});
assert.equal(ownMap.status, 0, "Native compiler did not map its own source");
assert.equal(ownMap.stdout.readBigUInt64LE(8), BigInt(ownReference.bytes.length));
assert.deepEqual(readNativeMap2(ownMap.stdout, 15).entries, ownReference.sourceMapFine);
checks += 3;
console.log(`RESULT PASS ${checks} Native WebAssembly map checks across ${sources.length} sources, both compiler variants and the host compiler's own source`);
