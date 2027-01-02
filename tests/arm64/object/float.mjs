//   node float.mjs COMPILER OUT
// Which objects use the floating-point registers: those of programs with the type f64, and no others.
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {readObject} from "../objlink.mjs";
const [cc, out] = process.argv.slice(2), count = [0, 0]; let bad = 0;
const folders = [...fs.readdirSync(path.join(out, "cases")).map(d => path.join(out, "cases", d)), path.join(out, "arm64/cases"), path.join(out, "object")];
for (const folder of folders) for (const name of fs.readdirSync(folder).filter(f => f.endsWith(".hlir"))) {
  const source = fs.readFileSync(path.join(folder, name)), ran = spawnSync(cc, {input: source, maxBuffer: 1 << 26});
  if (ran.status || ran.stdout.readUInt32BE(0) !== 0x7f454c46) continue;
  const typed = /\(?\bf64\b/.test(source.toString("latin1").replace(/;[^\n]*/g, "")), used = readObject(ran.stdout).float > 0;
  count[+used]++;
  if (used && !typed) { bad++; console.log(`FAIL ${name}: floating-point instructions in a program without f64`); }
}
console.log(`object: ${count[0]} programs without a floating-point instruction, ${count[1]} with, failures ${bad}`);
process.exitCode = bad || !count[0] || !count[1] ? 1 : 0;
