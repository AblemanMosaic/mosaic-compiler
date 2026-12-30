// Pin the default R009 generator sequence while optional function counts evolve.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {prng, randomProgram9, write} from "../calima/generate.mjs";

const hash = crypto.createHash("sha256");
let count = 0;
for (const seed of [20261231, 20270103, 20270106]) {
  const rng = prng(seed);
  for (let i = 0; i < 100; i++) {
    const source = Buffer.from(write(randomProgram9(rng), rng, "loose"));
    hash.update(String(source.length) + "\n");
    hash.update(source);
    count++;
  }
}
assert.equal(hash.digest("hex"),
  "51568f9f0e7284b0f7427d338c281920180d4f44ba6dff6cd039d6f9dd3bc013");
console.log(`RESULT PASS ${count} unchanged default Calima generator sources`);
