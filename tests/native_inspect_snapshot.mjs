// Inspect must keep lowering, source positions and byte maps on one input.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import P from "../polyglot/profiles/core.cjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const windows = process.platform === "win32";
const work = fs.mkdtempSync(path.join(os.tmpdir(), "mosaic-inspect-"));
const env = {...process.env};
let checks = 0;
try {
  if (!windows) {
    // A real build, with a deterministic edit after the script reads the file.
    const hook = path.join(work, "edit-and-compile");
    env.REAL_COMPILER = env.MOSAIC_NATIVE_COMPILER || path.join(root, "build/mosaic-compiler-linux");
    env.MOSAIC_NATIVE_COMPILER = hook;
    env.FRONTEND = path.join(root, "native/calima_pilot.hlir");
    fs.writeFileSync(hook, `#!/bin/sh
set -eu
printf "edited" > "$FIXTURE"
cat > "$FIXTURE.request.$$"
if cmp -s "$FIXTURE.request.$$" "$FRONTEND"; then printf x >> "$FIXTURE.builds"; fi
exec "$REAL_COMPILER" "$@" < "$FIXTURE.request.$$"
`, {mode: 0o700});
  }
  function check(ext, source, build) {
    const file = path.join(work, "input." + ext);
    fs.writeFileSync(file, source);
    fs.writeFileSync(file + ".builds", "");
    const args = windows ? ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
      "native/mosaic.ps1", "inspect", file, "-Target", "wasm"] : build ?
      ["native/build-" + build + ".sh", file, path.join(work, "unused"), "--map"] :
      ["native/mosaic.sh", "inspect", file, "--target", "wasm"];
    const baseline = windows ? null : spawnSync("bash", args, {cwd: root, encoding: "utf8"});
    const result = spawnSync(windows ? "powershell.exe" : "bash", args,
      {cwd: root, env: {...env, FIXTURE: file}, windowsHide: true, encoding: "utf8"});
    assert.equal(result.status, 0, ext + " " + (build || "inspect") + ": " + result.stderr);
    if (!windows) {
      assert.equal(fs.readFileSync(file, "ascii"), "edited");
      assert.equal(baseline.status, 0, baseline.stderr);
      assert.equal(result.stdout, baseline.stdout, ext + " map changed after edit");
      if (!build && ["go","rs","py","c","hs","calima"].includes(ext))
        assert.equal(fs.readFileSync(file + ".builds", "ascii"), "x", ext + " Calima frontend builds");
    }
    if (build) assert.ok(JSON.parse(result.stdout).entries.length > 0);
    else {
      assert.match(result.stdout, /^kind\tgeneratedLine\tsourceLine\tsourceColumn/);
      const rows = result.stdout.trim().split(/\r?\n/).slice(1);
      assert.ok(rows.some(row => Number(row.split("\t")[2]) > 0), ext);
    }
    checks++;
  }
  const sample = P.parse(P.SAMPLES[4].src, "Calima");
  const multi = fs.readFileSync(path.join(root, "calima/examples/lcm.calima"));
  if (!windows) {
    // Direct composition must also keep the source used to select the frontend.
    for (const [script, source] of [["calima", P.project(sample, "Calima")],
                                   ["calima", multi], ["calima-multi", multi]]) {
      const file = path.join(work, "direct.calima");
      fs.writeFileSync(file, source);
      const build = (out, environment) => {
        const result = spawnSync("bash", ["native/build-" + script + ".sh", file, out, "--inspect-spans"],
          {cwd: root, env: environment, encoding: "utf8"});
        assert.equal(result.status, 0, script + ": " + result.stderr);
        return ["", ".map.json", ".expr.csv"].map(suffix => fs.readFileSync(out + suffix));
      };
      const expected = build(path.join(work, "before"), process.env);
      const actual = build(path.join(work, "after"), {...env, FIXTURE: file});
      assert.equal(fs.readFileSync(file, "ascii"), "edited");
      assert.deepEqual(actual, expected, script);
      checks++;
    }
  }
  check("calima", multi);
  for (const [lang, ext] of [["Python","py"], ["Go","go"], ["C","c"], ["Rust","rs"],
    ["Haskell","hs"], ["Calima","calima"]]) check(ext, P.project(sample, lang));
  for (const [lang, ext] of [["basic","bas"], ["forth","forth"], ["cobol","cob"], ["scheme","scm"]]) {
    const source = fs.readFileSync(path.join(root, "polyglot", lang, "examples", "r025." + ext));
    check(ext, source);
    if (!windows) check(ext, source, lang);
  }
} finally { fs.rmSync(work, {recursive: true, force: true}); }
console.log("RESULT PASS", checks, "Native snapshot maps on", process.platform);
