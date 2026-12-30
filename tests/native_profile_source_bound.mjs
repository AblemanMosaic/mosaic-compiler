// File boundaries and command framing for the nine bounded Native routes.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const P = createRequire(import.meta.url)("../polyglot/profiles/core.cjs");
const work = path.join(root, "build/native-profile-source-bound", process.platform);
fs.mkdirSync(work, {recursive: true});
const routes = [
  ["C", "c"], ["Rust", "rs"], ["Go", "go"], ["Python", "py"],
  ["Haskell", "hs"],
];
const invoke = (language, source, output, mode) => {
  const stem = language.toLowerCase();
  const script = path.join(root, `native/build-${stem}.${process.platform === "win32" ? "ps1" : "sh"}`);
  const args = process.platform === "win32" ?
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script,
      "-Source", source, "-Output", output, "-Mode", mode] :
    [script, source, output, `--${mode}`];
  const result = spawnSync(process.platform === "win32" ? "powershell.exe" : "bash",
    args, {cwd: root, windowsHide: true, maxBuffer: 1 << 20});
  if (result.error) throw result.error;
  return result;
};
let checks = 0;
for (const [language, extension] of routes) {
  const base = P.project(P.parse(P.SAMPLES[4].src, "Calima"), language);
  assert.ok(Buffer.byteLength(base) < 4096);
  const padded = Buffer.from(base + " ".repeat(4096 - Buffer.byteLength(base)));
  assert.equal(padded.length, 4096);
  const source = path.join(work, `over-${language.toLowerCase()}.${extension}`);
  fs.writeFileSync(source, Buffer.concat([padded, Buffer.from("X")]));
  const output = path.join(work, `${language.toLowerCase()}-refused`);
  fs.rmSync(output, {force: true});
  const explain = invoke(language, source, output, "explain");
  assert.equal(explain.status, 1, explain.stderr.toString());
  const line = 1 + [...padded].filter(byte => byte === 10).length;
  const lastLf = padded.lastIndexOf(10);
  const column = padded.length - lastLf;
  const expected = {schema: "mosaic.profile-native-diagnostic.v1", language,
    code: 13, line, column, ...(language === "Python" ? {} : {stage: language})};
  assert.deepEqual(JSON.parse(explain.stderr.toString().trim()), expected, language);
  assert.equal(fs.existsSync(output), false);
  checks += 4;
  if (language === "C") {
    const cli = path.join(root, `native/mosaic.${process.platform === "win32" ? "ps1" : "sh"}`);
    const args = process.platform === "win32" ?
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", cli, "explain", source] :
      [cli, "explain", source];
    const result = spawnSync(process.platform === "win32" ? "powershell.exe" : "bash",
      args, {cwd: root, windowsHide: true, maxBuffer: 1 << 20});
    assert.equal(result.status, 1, result.stderr.toString());
    assert.deepEqual(JSON.parse(result.stderr.toString().trim()), expected);
    checks += 2;
    const crlf = path.join(work, "over-crlf.c");
    fs.writeFileSync(crlf, base + " ".repeat(4094 - Buffer.byteLength(base)) + "\r\nX");
    const nextLine = invoke(language, crlf, output, "explain");
    assert.equal(nextLine.status, 1, nextLine.stderr.toString());
    assert.deepEqual(JSON.parse(nextLine.stderr.toString().trim()),
      {...expected, line: expected.line + 1, column: 1});
    checks += 2;
  }
  const check = invoke(language, source, output, "check");
  assert.equal(check.status, 1, check.stderr.toString());
  assert.equal(check.stderr.toString().trim(),
    `Native ${language} profile source exceeds 4096 bytes`);
  assert.equal(fs.existsSync(output), false);
  checks += 3;
  const shortSource = path.join(work, `short-${language.toLowerCase()}.${extension}`);
  fs.writeFileSync(shortSource, base);
  const accepted = invoke(language, shortSource, output, "check");
  assert.equal(accepted.status, 0, `${language}: ${accepted.stderr}`);
  checks++;

  const terminated = language === "C" ? shortSource :
    path.join(root, "polyglot/profiles/examples/scale." + extension);
  if (language === "C") fs.writeFileSync(terminated, base + "\n");
  assert.equal(fs.readFileSync(terminated, "ascii"), base + "\n");
  const projection = invoke(language, terminated, output, "calima");
  assert.equal(projection.status, 0, projection.stderr.toString());
  assert.equal(fs.readFileSync(output, "ascii"), P.project(P.parse(base, language), "Calima"));
  checks += 3;

  const unknown = base.slice(0, base.lastIndexOf("x")) + "missing" + base.slice(base.lastIndexOf("x") + 1);
  fs.writeFileSync(shortSource, unknown + "\n");
  const fault = invoke(language, shortSource, output, "explain");
  assert.equal(fault.status, 1, language);
  const record = JSON.parse(fault.stderr.toString());
  const lines = unknown.slice(0, unknown.indexOf("missing")).split("\n");
  assert.deepEqual([record.language, record.code, record.line, record.column],
    [language, 6, lines.length, lines.at(-1).length + 1], language);
  checks += 2;

  for (const bad of [base + "\n\n", base + "\r\n", base + " \n", padded.toString() + "\n"]) {
    fs.writeFileSync(shortSource, bad);
    fs.writeFileSync(output, "preserve");
    const result = invoke(language, shortSource, output, "calima");
    assert.equal(result.status, 1, language + " file framing " + JSON.stringify(bad.slice(-4)));
    if (bad.length > 4096) assert.match(result.stderr.toString(), /exceeds 4096 bytes/);
    assert.equal(fs.readFileSync(output, "ascii"), "preserve");
    checks += 2;
  }
}
// Source bytes cannot select lowering, mapping or diagnostics. Preserve
// the original first byte and any existing destination on refusal.
for (const [language, ext, kind, code] of [
  ["basic", "bas", "diagnostic", 5], ["scheme", "scm", "diagnostic", 4],
  ["forth", "forth", "refusal", 4], ["cobol", "cob", "refusal", 3]
]) {
  const valid = fs.readFileSync(path.join(root, "polyglot", language, "examples", "r025." + ext));
  const input = path.join(work, "command." + ext);
  const output = path.join(work, language + "-existing");
  fs.writeFileSync(output, "preserve");
  for (const byte of [0, 1, 2]) {
    fs.writeFileSync(input, Buffer.concat([Buffer.from([byte]), valid]));
    const explain = invoke(language, input, output, "explain");
    assert.equal(explain.status, 1, language + " leading byte " + byte);
    assert.deepEqual(JSON.parse(explain.stderr), {
      schema: `mosaic.${language}-native-${kind}.v1`, code, line: 1, column: 1
    });
    assert.equal(explain.stdout.length, 0);
    const lower = invoke(language, input, output, "lower");
    assert.equal(lower.status, 1, language + " lower leading byte " + byte);
    assert.equal(fs.readFileSync(output, "ascii"), "preserve");
    checks += 5;
  }
}
console.log(`RESULT PASS ${checks} Native profile file checks on ${process.platform}`);
