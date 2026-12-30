// Stock Go comparison for the Native profile's declaration ceilings.
// Usage: node tests/go_native_capacity_reference.mjs [GO_BINARY]
import {booleanEquality, deepEquality} from "./fixtures/profile-conditions.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {compileProfile} from "../polyglot/profiles/compile.mjs";
import {nativeHostTarget} from "../tools/compiler-engine.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const P = createRequire(import.meta.url)("../polyglot/profiles/core.cjs");
const W = createRequire(import.meta.url)("../wasm/sh2-wasm-f64-strict.js");
const host = nativeHostTarget();
if (!host) throw new Error("Native Go reference needs Windows or Linux");
const go = process.argv[2] || "go";
const version = spawnSync(go, ["version"], {encoding: "utf8"});
assert.equal(version.status, 0, version.error?.message || version.stderr);
assert.match(version.stdout, /go version go1\.27\.5 /);
const work = path.join(root, "build/go-native-capacity-reference", process.platform);
fs.mkdirSync(work, {recursive: true});
const env = {...process.env, GOCACHE: path.join(work, "cache"), GOTOOLCHAIN: "local",
  GOPROXY: "off", GOSUMDB: "off", GO111MODULE: "off", CGO_ENABLED: "0"};
const cases = [
  ["depth48-equal", deepEquality, [2n, 3n], "1"],
  ["depth48-unequal", deepEquality, [2n, -3n], "0"],
  ["boolean-equal", booleanEquality, [2n, 3n], "1"],
  ["boolean-unequal", booleanEquality, [2n, -3n], "0"],
  ["parameters", `function sum_many(${Array.from({length: 12},
    (_, i) => `p${i}: i32`).join(", ")}) -> i32:\n    effects none\n` +
    "    return p0 + p11", [21n, ...Array(10).fill(0n), 21n], "42"],
  ["locals", "function local_chain(x: i32) -> i32:\n    effects none\n" +
    Array.from({length: 32}, (_, i) =>
      `    var v${i}: i32 = ${i ? `v${i - 1}` : "x"} + 1\n`).join("") +
    "    return v31", [10n], "42"],
  ["assignments", "function many_sets(x: i32) -> i32:\n    effects none\n" +
    "    var y: i32 = x\n" + "    y = y\n".repeat(300) + "    return y", [1n], "1"],
  ["loops", "function forty_runs(x: i32) -> i32:\n    effects none\n" +
    "    var y: i32 = x\n" +
    "    y = -1\n    while y < 0 limit 1:\n        y = 0\n".repeat(40) +
    "    return y", [1n], "0"],
];
let checks = 1;
for (const [name, calima, args, expected] of cases) {
  const canonical = P.parse(calima, "Calima");
  const source = P.project(canonical, "Go");
  const retained = compileProfile(source, "Go");
  const sourceFile = path.join(work, `${name}.go`);
  fs.writeFileSync(sourceFile, source);
  const referenceFile = path.join(work, `${name}-reference.go`);
  fs.writeFileSync(referenceFile, `package main\nimport "fmt"\n` +
    `func mosaic_add(a, b int32) int32 { return a + b }\n${source}\n` +
    `func main() { fmt.Print(${canonical.name}(${args.join(", ")})) }\n`);
  const goExe = path.join(work, `${name}-reference` +
    (process.platform === "win32" ? ".exe" : ""));
  const goBuild = spawnSync(go, ["build", "-o", goExe, referenceFile],
    {cwd: root, env, encoding: "utf8", maxBuffer: 1 << 20});
  assert.equal(goBuild.status, 0, goBuild.error?.message || goBuild.stderr);
  const reference = spawnSync(goExe, [], {encoding: "utf8"});
  assert.equal(reference.status, 0, reference.error?.message || reference.stderr);
  assert.equal(reference.stdout, expected);
  checks += 3;
  const nativeExe = path.join(work, `${name}-native` +
    (process.platform === "win32" ? ".exe" : ""));
  const command = process.platform === "win32" ? "powershell.exe" : "bash";
  const buildArgs = process.platform === "win32" ?
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(root, "native/build-go.ps1"),
      "-Source", sourceFile, "-Output", nativeExe] :
    [path.join(root, "native/build-go.sh"), sourceFile, nativeExe];
  const built = spawnSync(command, buildArgs, {cwd: root, windowsHide: true, maxBuffer: 1 << 20});
  assert.equal(built.status, 0, built.error?.message || built.stderr.toString());
  const input = Buffer.alloc(args.length * 8);
  args.forEach((value, i) => input.writeBigInt64LE(value, 8 * i));
  const native = spawnSync(nativeExe, [], {input});
  assert.equal(native.status, 0, native.error?.message || native.stderr.toString());
  assert.equal(native.stdout.readBigInt64LE(0).toString(), reference.stdout);
  checks += 3;
  const web = W.instantiate(W.compile(retained.tessera)).run(input);
  assert.equal(web.halt, 0);
  assert.equal(Buffer.from(web.output).readBigInt64LE(0).toString(), reference.stdout);
  const evaluated = P.execute(retained.program, args.map(String));
  assert.equal(evaluated.value, reference.stdout);
  checks += 3;
  if (name === "loops") {
    assert.equal(evaluated.iterations, 40);
    checks++;
  }
}
console.log(`RESULT PASS ${checks} stock Go, Native and WebAssembly capacity comparisons on ${process.platform}`);
