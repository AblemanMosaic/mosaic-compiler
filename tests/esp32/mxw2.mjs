// Run from the repository root with Node 22. No board, key or SDK required.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createRequire} from "node:module";
import {compile, encode} from "../../tools/mxw2.mjs";

const W = createRequire(import.meta.url)("../../wasm/sh2-wasm-f64-strict.js");
const source = W.compile(fs.readFileSync("source/esp32-mxw2.hlir", "ascii"));
const raw = W.instantiate(source);
const digest = b => createHash("sha256").update(b).digest("hex");
const sample = "examples/esp32-mxw2.json";
const full = JSON.parse(fs.readFileSync(sample, "utf8"));
const running = [["xor",37],["prefix_sum",3],["right",1],["add",19],["min",110]];
const clamp = [["sub",11],["max",20],["left",1],["prefix_xor",52],["and",127],["or",8]];
// Match original ESP32 GNU assembler + linker fixtures. The clamp digest was
// revoked in the board trial. Testing a byte identity conveys no execution grant.
const goldens = [
  [full, "da2697bbcb18b51b4756696fde32f35975e53d47d40b816c35b3c914c55e4d03"],
  [running, "94abf44ad5945ca32c2bf74211a63c97b0d513ae3c26acb7b958e34e98312083"],
  [clamp, "ec15b37b4606dfe64047c692a1ff37069a07543a37b83a1c5ec18b1f873bd889"]
];
for (const [p, expected] of goldens) assert.equal(digest(compile(p)), expected);
for (const p of [null, [], [["unknown",1]], [["or",true]], [["and",256]],
                 [["left",0]], [["right",8]], [["xor",-1]], [["or",0.5]],
                 [["prefix_sum",1],["prefix_xor",2]], Array(11).fill(["or",1])])
  assert.throws(() => compile(p));
for (const bytes of [[], [1], [11,1], [9,0], [10,8], [7,0,7,1]]) {
  const result = raw.run(Buffer.from(bytes));
  assert.equal(result.halt, 12);
  assert.equal(result.output.length, 0);
}
// Reference hash over 80 independent assembler outputs, in this order.
const cases = [];
for (const op of ["and","xor","or","add","sub","min","max","prefix_xor","prefix_sum","left","right"])
  for (const k of (["left","right"].includes(op) ? [1,2,3,4,5,6,7] : [0,1,127,128,255]))
    cases.push([[op,k]]);
for (const pair of [["sub",255],["right",2]])
  for (let n = 1; n <= 10; n++) cases.push(Array(n).fill(pair));
cases.push([["left",1],["prefix_xor",7],["xor",8],["and",15],["max",12],
            ["or",64],["min",76],["add",1],["sub",255],["right",1]]);
const products = cases.map(p => compile(p));
assert.equal(digest(Buffer.concat(products)), "73a3ba3277ba4dcfb59f8dcfdbd2bef7ee919e318d9439afa839ad8d0dfa19b3");
for (let i = cases.length - 1; i >= 0; i--) {
  const r = raw.run(encode(cases[i]));
  assert.equal(r.halt, 0);
  assert.deepEqual(Buffer.from(r.output), products[i]);
}
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "mxw2-"));
try {
  const file = path.join(temp, "sample.mxw");
  const run = () => spawnSync(process.execPath, ["tools/mosaic.mjs","mxw2",sample,"-o",file],
                             {windowsHide:true,encoding:"utf8"});
  const first = run();
  assert.equal(first.status, 0, first.stderr);
  assert.equal(digest(fs.readFileSync(file)), goldens[0][1]);
  assert.equal(run().status, 1);
  assert.equal(digest(fs.readFileSync(file)), goldens[0][1]);
} finally {
  fs.rmSync(temp, {recursive:true,force:true});
}
console.log("RESULT PASS MXW2: 3 hardware fixtures, 80 assembler cases, repeated calls, refusals, CLI");
