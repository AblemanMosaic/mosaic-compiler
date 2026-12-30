// The library function bodies (nan2, trig, fma) as the JS target emits them, for a program with
// `functions` program functions. Prints JSON {nan2, trig, fma}: each the hex of a body's content
// (local groups + code + end), without its size prefix.
// Usage: node wasm_library.js <functions>
"use strict";
const path = require("path");
const W = require(path.join(__dirname, "..", "wasm", "sh2-wasm-f64.js"));

const count = Number(process.argv[2] || 1);
let source = "(module lib (profile sh2) (entry main) (fuel 100) (effects bounded_stream) (input 8) (output 8)\n";
source += " (fn main (params) (locals) (returns u64) (block (return (ftoi (ffma (fsin (f64 1)) (f64 1) (f64 1))))))\n";
for (let k = 1; k < count; k++) source += ` (fn f${k} (params) (locals) (returns u64) (block (return (u64 0))))\n`;
source += ")\n";
const bytes = W.compile(source).bytes;

let at = 8;
const uleb = () => { let v = 0, s = 0, b; do { b = bytes[at++]; v += (b & 127) * 2 ** s; s += 7; } while (b & 128); return v; };
const bodies = [];
while (at < bytes.length) {
  const id = bytes[at++], size = uleb(), end = at + size;
  if (id === 10) {
    const n = uleb();
    for (let k = 0; k < n; k++) { const z = uleb(); bodies.push(Buffer.from(bytes.slice(at, at + z)).toString("hex")); at += z; }
  }
  at = end;
}
const lib = bodies.slice(count);
console.log(JSON.stringify({functions: count, nan2: lib[0], trig: lib[1], fma: lib[2]}));
