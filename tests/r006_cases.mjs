const V = {
  i32: ["0", "1", "-1", "2", "-2", "7", "-7", "31", "32", "46341", "-46341", "65536", "2147483647", "-2147483648", "-2147483647", "1073741824"],
  i64: ["0", "1", "-1", "2", "-7", "63", "64", "3037000500", "-3037000500", "4294967296", "9223372036854775807", "-9223372036854775808", "-9223372036854775807", "4611686018427387904"],
  u8: ["0", "1", "2", "7", "8", "15", "16", "17", "128", "254", "255"],
  u32: ["0", "1", "2", "31", "32", "65535", "65536", "65537", "2147483648", "4294967295"],
  u64: ["0", "1", "2", "63", "64", "4294967295", "4294967296", "4294967297", "9223372036854775808", "18446744073709551615"],
};
const out = e => `(putword output byte (u64 0) (cast u64 ${e}))`;
const cases = [];
for (const t of Object.keys(V)) {
  const signed = t[0] === "i";
  const ops = ["add", "sub", "mul", "cadd", "csub", "cmul", "band", "bor", "bxor", "shl", "eq", "lt",
               ...(signed ? ["sdiv", "srem", "ashr"] : ["udiv", "urem", "lshr"]), ...(signed ? ["udiv", "lshr"] : ["sdiv", "ashr"])];
  for (const op of ops) for (const a of V[t]) for (const b of V[t]) {
    const e = `(${op} (${t} ${a}) (${t} ${b}))`;
    cases.push([op === "eq" || op === "lt" ? `(if ${e} (block (put output byte (u64 0) (u8 1))) (block (put output byte (u64 0) (u8 2))))` : out(e)]);
  }
  for (const a of V[t]) {
    cases.push([out(`(bnot (${t} ${a}))`)]);
    for (const to of Object.keys(V)) cases.push([out(`(cast ${to} (${t} ${a}))`)]);
    if (signed || t === "u64") cases.push([`(putword output byte (u64 0) (cast u64 (itof (${t} ${a}))))`]);
    else cases.push([`(assign u (cast u64 (itof (${t} ${a}))))`]);
    cases.push([`(put ra ${signed ? (t === "i32" ? "v" : "w") : "b"} (u64 2) (${t} ${a}))`]);
  }
}
const more = [
  "(assign x (i64 9223372036854775808))", "(assign y (i32 2147483648))", "(assign y (i32 -2147483649))", "(assign y (i32 -0))", "(assign y (i32 01))",
  "(assign y (i32 -))", "(assign y (i32 1.5))", "(assign y (i64 5))", "(assign x (i32 5))", "(assign y mone) " + out("y"),
  "(put ra v (u64 1) (i32 -3)) (put ra w (u64 1) (i64 -4)) " + out("(add (cast i64 (get ra v (u64 1))) (get ra w (u64 1)))"),
  out("(get32 input byte (u64 0))"), out("(get32 input byte (u64 4))"), out("(get32 input byte (u64 5))"), out("(get32 input byte (u64 18446744073709551615))"),
  out("(get32 dd byte (u64 6))"), out("(get32 dd byte (u64 7))"), out("(get32 ba byte (u64 12))"), out("(get32 ba byte (u64 13))"),
  out("(get32 ca byte (u64 12))"), out("(get32 ca byte (u64 13))"), out("(get32 ra b (u64 0))"), out("(get32 ra b (u64 1))"), "(assign w (get32 ra v (u64 0)))",
  "(put32 ba byte (u64 3) (u32 4000000000)) " + out("(get32 ba byte (u64 3))"),
  "(put32 ba byte (u64 12) (u32 305419896)) " + out("(getword ba byte (u64 8))"),
  "(put32 ca byte (u64 12) (u32 305419896)) " + out("(getword ca byte (u64 8))"),
  "(put32 ca byte (u64 13) (u32 1))", "(put32 ba byte (u64 13) (u32 1))", "(put32 output byte (u64 61) (u32 1))", "(put32 output byte (u64 60) (u32 2864434397))",
  "(put32 input byte (u64 0) (u32 1))", "(put32 dd byte (u64 0) (u32 1))", "(put32 ba byte (u64 0) (u64 1))", "(put32 ra b (u64 0) (u32 67305985)) " + out("(get32 ra b (u64 0))"),
  out("(cap ba)"), out("(cap ra)"), out("(cap input)"), out("(cap output)"), out("(cap dd)"), out("(len dd)"), out("(len input)"),
  "(assign x (cadd (i64 1) (i32 1)))", "(assign u (cadd (f64 1.0) (f64 1.0)))", "(assign u (sdiv (u64 4) (u64 1)))", "(if (cadd true false) (block) (block))",
  "(assign x (ashr (i64 -8) (u64 1)))", "(assign x (shl (i64 -8) (i64 -1)))", out("(shl (i64 -8) (i64 2))"), out("(ashr (i64 -8) (i64 63))"),
  "(assign u (call f7 (u64 1) (u64 2) (u64 3) (u64 4) (u64 5) (u64 6) (u64 7))) (putword output byte (u64 0) u)",
];
for (const m of more) cases.push([m, "(fn f7 (params (a u64) (b u64) (c u64) (d u64) (e u64) (f u64) (g u64)) (locals (t u64)) (returns u64) (block (assign t (add (mul g (u64 1000)) (mul a (u64 100)))) (return (add t (add (mul f (u64 10)) b)))))"]);
const sig = n => Array.from({length: n}, (_, k) => `(p${k} ${["u64", "i32", "f64", "u8", "i64", "bool", "u32"][k % 7]})`).join(" ");
const arg = k => ["(u64 " + (k + 1) + ")", "(i32 -" + (k + 1) + ")", "(f64 " + k + ".5)", "(u8 " + k + ")", "(i64 -" + (k * 1000) + ")", k % 2 ? "true" : "false", "(u32 " + (k * 7) + ")"][k % 7];
for (let n = 0; n <= 13; n++) {
  const sum = Array.from({length: n}, (_, k) => k % 7 === 2 ? `(ftoi p${k})` : k % 7 === 5 ? `(cast u64 (cast u8 (u64 0)))` : `(cast u64 p${k})`).reduce((a, b) => `(add (mul ${a} (u64 3)) ${b})`, "(u64 9)");
  cases.push([`(assign u (call fn${n} ${Array.from({length: n}, (_, k) => arg(k)).join(" ")})) (putword output byte (u64 0) (add u (call rec (u64 5) (i32 1) (u64 2) (u64 3) (u64 4) (u64 5) (u64 6) (u64 7))))`,
    `(fn fn${n} (params ${sig(n)}) (locals (q u64)) (returns u64) (block (assign q ${sum}) (return q)))
 (fn rec (params (n u64) (a i32) (b u64) (c u64) (d u64) (e u64) (f u64) (g u64)) (locals) (returns u64) (block (if (eq n (u64 0)) (block (return (add g (cast u64 a)))) (block)) (return (add b (call rec (sub n (u64 1)) (cadd a (i32 1)) c d e f g b)))))`]);
}
export default cases;
