// C and Rust profile-stage refusal locations from Tessera diagnostic companions.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {compilerEngine, nativeHostTarget} from "../tools/compiler-engine.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);
const P = require("../polyglot/profiles/core.cjs");
const W = require("../wasm/sh2-wasm-f64-strict.js");
const host = nativeHostTarget();
assert.ok(host, "Native C/Rust diagnostic requires Windows or Linux");
const generated = spawnSync(process.execPath, ["tools/make_profile_diagnostic.mjs", "--check"],
  {cwd: root, encoding: "utf8"});
assert.equal(generated.status, 0, generated.stderr);
let checks = 1;
const engine = compilerEngine(root, host, "compare");
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "mosaic-profile-diagnostic-"));
let seed = 20261231;
const random = () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return seed >>> 0;
};
const alphabet = " abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789(){}!<>=+-_/,;:\n";
try {
  for (const language of ["C", "Rust"]) {
    const name = language.toLowerCase();
    const primarySource = fs.readFileSync(path.join(root, `native/${name}_profile_frontend.hlir`));
    const diagnosticSource = fs.readFileSync(path.join(root, `native/${name}_profile_diagnostic.hlir`));
    const primary = W.compile(primarySource.toString("ascii"));
    const diagnostic = W.compile(diagnosticSource.toString("ascii"));
    const nativePrimary = engine.run(primarySource);
    const nativeDiagnostic = engine.run(diagnosticSource);
    assert.equal(nativePrimary.halt, 0);
    assert.equal(nativeDiagnostic.halt, 0);
    checks += 2;
    const exe = path.join(scratch, name + (process.platform === "win32" ? ".exe" : ""));
    fs.writeFileSync(exe, nativeDiagnostic.output);
    if (process.platform !== "win32") fs.chmodSync(exe, 0o700);
    const base = P.project(P.parse(P.SAMPLES[4].src, "Calima"), language);
    const edge = P.project(P.parse(P.SAMPLES[8].src, "Calima"), language);
    const wide = P.project(P.parse(P.SAMPLES[1].src, "Calima"), language);
    const cases = [
      ["accepted", base, 0, 0],
      ["marker", base.replace("// @mosaic checked-integer.v0.1\n", ""), 1, 1],
      ["helper", base.replace("mosaic_mul", "unadmitted"), 4, 22],
      ["semicolon", base.replace("return mosaic_mul(x, 2);", "return mosaic_mul(x, 2)"), 4, 28],
      ["type", base.replace(language === "C" ? "int32_t" : "i32", "i16"),
        2, language === "C" ? 1 : 13],
      ["negative-zero", edge.replace("y == 0", "y == -0"),
        5, language === "C" ? 16 : 15],
      ["negative-name", edge.replace("mosaic_add(x, 1)", "mosaic_add(-x, 1)"),
        4, language === "C" ? 29 : 34],
      ["internal-minus", wide.replace("18446744073709551615", "18446744-73709551615"),
        3, 33],
    ];
    for (const [label, source, line, column] of cases) {
      const input = Buffer.from(source);
      const original = W.instantiate(primary).run(input);
      const web = W.instantiate(diagnostic).run(input);
      const native = spawnSync(exe, [], {input, maxBuffer: 1 << 20, windowsHide: true});
      assert.equal(web.halt, 0, `${language} ${label} web diagnostic`);
      assert.equal(native.status, 0, `${language} ${label} native diagnostic: ${native.stderr}`);
      assert.deepEqual(Buffer.from(web.output), native.stdout, `${language} ${label} target output`);
      const record = JSON.parse(native.stdout.toString());
      assert.deepEqual(record, {schema: "mosaic.profile-native-diagnostic.v1",
        language, code: 13, line, column, stage: language}, `${language} ${label}`);
      assert.equal(original.halt === 0, line === 0, `${language} ${label} admission`);
      checks += 5;
    }
    const bases = P.SAMPLES.map(sample => P.project(P.parse(sample.src, "Calima"), language));
    for (let index = 0; index < 3600; index++) {
      const source = bases[random() % bases.length];
      const at = random() % source.length;
      const character = alphabet[random() % alphabet.length];
      const changed = index % 3 === 0 ?
        source.slice(0, at) + character + source.slice(at + 1) : index % 3 === 1 ?
          source.slice(0, at) + character + source.slice(at) :
          source.slice(0, at) + source.slice(at + 1);
      const original = W.instantiate(primary).run(Buffer.from(changed));
      const traced = W.instantiate(diagnostic).run(Buffer.from(changed));
      assert.equal(traced.halt, 0, `${language} edit ${index} diagnostic run`);
      const record = JSON.parse(Buffer.from(traced.output).toString());
      assert.equal(record.line === 0, original.halt === 0,
        `${language} edit ${index} admission`);
      if (record.line !== 0) assert.ok(record.column > 0);
      checks += 2;
    }
    seed = 20270104;
    for (let index = 0; index < 10000; index++) {
      const length = 1 + random() % 4096;
      let source = "";
      for (let i = 0; i < length; i++) source += alphabet[random() % alphabet.length];
      const input = Buffer.from(source);
      const original = W.instantiate(primary).run(input);
      const traced = W.instantiate(diagnostic).run(input);
      assert.equal(traced.halt, 0, `${language} arbitrary input ${index} diagnostic run`);
      const record = JSON.parse(Buffer.from(traced.output).toString());
      assert.equal(record.line === 0, original.halt === 0,
        `${language} arbitrary input ${index} admission`);
      checks += 2;
    }
  }
} finally {
  engine.dispose();
  fs.rmSync(scratch, {recursive: true, force: true});
}
console.log(`RESULT PASS ${checks} C/Rust diagnostic checks on ${process.platform}`);
