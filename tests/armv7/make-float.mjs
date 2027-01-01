// Writes the floating-point cross-target program and its records:  node make-float.mjs DIR [RECORDS]
//   DIR/float.hlir     reads 25-byte records (operation, a, b, c as 64 bits each); writes the 8 result
//                      bytes of each and one byte: 0, or the halt the operation would have given
//   DIR/float.records  edge values in every operation, then pseudo-random bit patterns
import fs from "node:fs";
import path from "node:path";
const dir = process.argv[2], N = Number(process.argv[3] || 260000); fs.mkdirSync(dir, {recursive: true});
const ops = {0: "(add a b)", 1: "(sub a b)", 2: "(mul a b)", 3: "(fdiv a b)", 4: "(ffma a b c)", 5: "(fsqrt a)", 6: "(ffloor a)",
  7: "(fceil a)", 8: "(fround a)", 9: "(ftrunc a)", 10: "(fabs a)", 11: "(fnegate a)", 12: "(itof (bitsof a))", 13: "(utof (bitsof a))",
  14: "(fsin a)", 15: "(fcos a)", 16: "(ftoi a)", 17: "(eq a b)", 18: "(lt a b)", 19: "(itof (cast i64 (bitsof a)))", 20: "(itof (cast i32 (bitsof a)))"};
const NOPS = 21;
const text = k => k === 16 ? "(ftoi a)" : k === 17 || k === 18 ? `(cast u64 ${ops[k]})` : `(cast u64 ${ops[k]})`;
const branch = k => {
  const v = k === 17 || k === 18 ? `(if ${ops[k]} (block (assign r (u64 1))) (block (assign r (u64 0))))` : k === 16 ? "(assign r (ftoi a))" : `(assign r (cast u64 ${ops[k]}))`;
  const run = v.replace(/\(bitsof a\)/g, "(cast u64 a)");
  // the operations that halt: the record is answered with the code instead
  if (k === 14 || k === 15) return `(if (lt (band (cast u64 a) (u64 9223372036854775807)) (u64 4699825052353298432)) (block ${run}) (block (assign h (u8 5))))`;
  if (k === 16) return `(if (andthen (not (lt a (cast f64 (u64 14114281232179134464)))) (lt a (cast f64 (u64 4890909195324358656)))) (block ${run}) (block (assign h (u8 5))))`;
  return run;
};
let tree = ""; for (let k = NOPS - 1; k >= 0; k--) tree = `(if (eq k (u64 ${k})) (block ${branch(k)}) (block ${tree}))`;
fs.writeFileSync(path.join(dir, "float.hlir"), `(module float_ops (profile sh2) (entry main)
 (fuel 150000000) (effects bounded_stream) (input 2000000) (output 1000000)
 (fn apply (params (k u64) (a f64) (b f64) (c f64) (at u64)) (locals (r u64) (h u8) (z u64)) (returns u64)
  (block
   ${tree}
   (putword output byte at r) (put output byte (add at (u64 8)) h)
   (return (u64 0))))
 (fn main (params) (locals (i u64) (at u64) (z u64)) (returns u64)
  (block
   (while 150000000 (lt at (len input)) (block
    (assign z (call apply (cast u64 (get input byte at)) (cast f64 (getword input byte (add at (u64 1))))
     (cast f64 (getword input byte (add at (u64 9)))) (cast f64 (getword input byte (add at (u64 17)))) i))
    (assign at (add at (u64 25))) (assign i (add i (u64 9)))))
   (return i))))
`);
let x = 0x9E3779B97F4A7C15n; const M = (1n << 64n) - 1n;
const rnd = () => { x ^= (x << 13n) & M; x ^= x >> 7n; x ^= (x << 17n) & M; return x; };
const f = new DataView(new ArrayBuffer(8)), bits = v => { f.setFloat64(0, v); return f.getBigUint64(0); };
const S = 1n << 63n, edge = [0, 0.5, 1, 1.5, 2, 2.5, 3.5, 0.49999999999999994, Math.PI, Math.PI / 2, Math.PI / 4, 1e-300, 1e300, 1647099.5, 1647100, 2 ** 31, 2 ** 32, 2 ** 52, 2 ** 52 - 0.5, 2 ** 53, 2 ** 62, 2 ** 63, 2 ** 64, 0.7853981633974483, 0.3, 0.7]
  .map(bits).concat([1n, 0xFFFFFFFFFFFFFn, 1n << 52n, 0x7FEFFFFFFFFFFFFFn, 0x7FF0000000000000n, 0x7FF0000000000001n, 0x7FF8000000000000n, 0x7FF80000000ABCDEn, 0x7FF7FFFFFFFFFFFFn, 0x43DFFFFFFFFFFFFFn, 0x7FFFFFFFFFFFFFFFn]).flatMap(v => [v, v | S]);
const rows = []; const row = (k, a, b, c) => { const r = Buffer.alloc(25); r[0] = k; r.writeBigUInt64LE(a, 1); r.writeBigUInt64LE(b, 9); r.writeBigUInt64LE(c, 17); rows.push(r); };
for (let k = 0; k < NOPS; k++) for (const a of edge) {
  if (k < 5 || k === 17 || k === 18) for (const b of edge) { if (k === 4) { for (let j = 0; j < 6; j++) row(k, a, b, edge[Number(rnd() % BigInt(edge.length))]); } else row(k, a, b, 0n); }
  else row(k, a, 0n, 0n);
}
const near = e => { const v = rnd(); return (v & 0x800FFFFFFFFFFFFFn) | (BigInt(1023 + e) << 52n); };
while (rows.length < N) {
  const k = Number(rnd() % BigInt(NOPS)), m = Number(rnd() % 4n), e = Number(rnd() % 22n) - 2;
  let a = rnd(), b = rnd(), c = rnd();
  if (m === 1 || k === 14 || k === 15) { a = near(e); b = near(Number(rnd() % 70n) - 35); c = near(Number(rnd() % 120n) - 60); }
  if (m === 2) { a = near(Number(rnd() % 66n)); b = a ^ (rnd() & 3n); }
  if (m === 3 && k === 4) { a = near(0); b = near(0); f.setBigUint64(0, a); const p = f.getFloat64(0); f.setBigUint64(0, b); c = bits(-p * f.getFloat64(0)) ^ (rnd() & 1n); }   // near-cancellation
  if (k === 12 || k === 13 || k >= 19) a = rnd() >> (rnd() & 63n);
  row(k, a, b, c);
}
fs.writeFileSync(path.join(dir, "float.records"), Buffer.concat(rows));
console.log(`${rows.length} floating-point records`);
