// Refuse malformed container offsets before the C loader reads or runs a body.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const work = path.join(root, "build/loader-header-bounds", process.platform);
fs.mkdirSync(work, {recursive: true});
const compiler = path.join(root, "build", process.platform === "win32" ?
  "mosaic-compiler.exe" : "mosaic-compiler-linux");
const source = fs.readFileSync(path.join(root, "tests/fixtures/accept/data_bytes.hlir"));
const built = spawnSync(compiler, [], {input: source, maxBuffer: 1 << 24});
assert.equal(built.status, 0, built.stderr.toString());
const program = built.stdout;
const loader = path.join(work, process.platform === "win32" ? "load-only.exe" : "load-only");
const compiled = spawnSync("gcc", ["-O2", "-std=c11", "-D_GNU_SOURCE", "-I", path.join(root, "native"),
  path.join(root, "tests/dump_loader_image.c"), path.join(root, "native/mosaic-loader.c"),
  "-o", loader], {cwd: root, encoding: "utf8"});
assert.equal(compiled.status, 0, compiled.stderr);
const run = (name, bytes) => {
  const file = path.join(work, name + (process.platform === "win32" ? ".exe" : ".elf"));
  fs.writeFileSync(file, bytes);
  return spawnSync(loader, [file], {encoding: "utf8", maxBuffer: 1 << 24});
};
const accepted = run("accepted", program);
assert.equal(accepted.status, 0, accepted.stderr);
for (const name of ["bytes_arena", "platform_min"]) {
  const fixture = fs.readFileSync(path.join(root, `tests/fixtures/accept/${name}.hlir`));
  const built = spawnSync(compiler, [], {input: fixture, maxBuffer: 1 << 24});
  assert.equal(built.status, 0, `${name}: ${built.stderr}`);
  const accepted = run(name, built.stdout);
  assert.equal(accepted.status, 0, `${name}: ${accepted.stderr}`);
}
let textAt, textBytes;
if (process.platform === "win32") {
  const pe = program.readUInt32LE(0x3c);
  const section = pe + 24 + program.readUInt16LE(pe + 20) + 40;
  textAt = program.readUInt32LE(section + 20);
  textBytes = program.readUInt32LE(section + 8);
} else {
  textAt = 0x1000;
  textBytes = program.length - textAt;
}
const tail = textAt + textBytes - 48;
assert.equal(program.subarray(tail + 40, tail + 48).toString(), "MOSAICN1");
const payloadEnd = BigInt(textBytes - 48);
let checks = 8;
for (const [name, listAt, listBytes] of [
  ["wrapped-list-offset", (1n << 64n) - 16n, payloadEnd + 16n],
  ["list-past-text", payloadEnd + 1n, (1n << 64n) - 1n],
]) {
  const changed = Buffer.from(program);
  changed.writeBigUInt64LE(listAt, tail + 8);
  changed.writeBigUInt64LE(listBytes, tail + 16);
  const refused = run(name, changed);
  assert.equal(refused.status, 1, `${name}: ${refused.stderr}`);
  assert.match(refused.stderr, /mosaic-loader: the program's tail differs/);
  checks += 2;
}
{
  const changed = Buffer.from(program);
  const text = changed.subarray(textAt, textAt + textBytes);
  const start = process.platform === "win32" ? (() => {
    const pe = changed.readUInt32LE(0x3c);
    const section = pe + 24 + changed.readUInt16LE(pe + 20) + 40;
    return changed.readUInt32LE(pe + 40) - changed.readUInt32LE(section + 12);
  })() : Number(changed.readBigUInt64LE(24) - changed.readBigUInt64LE(80)) - 0x1000;
  const first = start + 5;
  const after = first + text.readUInt32LE(start + 1);
  let call = -1;
  for (let at = after; at + 62 < textBytes && call < 0; at++) {
    if (text[at] === 0x49 && text[at + 1] === 0xbe && text[at + 10] === 0xe8 &&
        text.subarray(at + 15, at + 18).equals(Buffer.from([0x48, 0x81, 0xf8]))) call = at;
  }
  assert.ok(call > 0);
  changed.writeInt32LE(-1, textAt + call + 11);
  const refused = run("backward-entry", changed);
  assert.equal(refused.status, 1, refused.stderr);
  assert.match(refused.stderr, /mosaic-loader: the entry function is not where the start-up code says/);
  checks += 4;
}
if (process.platform === "linux") {
  const changed = Buffer.from(program);
  changed.writeBigUInt64LE((1n << 64n) - 4095n, 80);
  changed.writeBigUInt64LE(1n, 24);
  const refused = run("wrapped-elf-address", changed);
  assert.equal(refused.status, 1, refused.stderr);
  assert.match(refused.stderr, /mosaic-loader: the program header differs/);
  checks += 2;
}
console.log(`RESULT PASS ${checks} loader container-bound checks on ${process.platform}`);
