"""r002 operator kit: new expression forms end to end (compile, run, compare).

Usage: python -B tests/operator_kit.py <compiler.exe> <seed> [report.json]"""
from __future__ import annotations

import json
import math
import random
import struct
import subprocess
import sys
from decimal import Decimal, getcontext
from fractions import Fraction
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "source"))
import mosaic_libm as libm

EXE = str(Path(sys.argv[1]).resolve())
OUT = HERE.parent / "build" / "tests"
REPORT: dict = {}
FAILS: list[str] = []


def f2b(f: float) -> int:
    return struct.unpack("<Q", struct.pack("<d", f))[0]


def b2f(b: int) -> float:
    return struct.unpack("<d", struct.pack("<Q", b))[0]


def compile_run(name: str, src: str, data: bytes) -> tuple[int, bytes]:
    built = subprocess.run([EXE], input=src.encode(), capture_output=True)
    if built.returncode:
        code = built.returncode
        raise SystemExit(f"{name}: compile refused {code & 255} at {code >> 8}: {src[code >> 8:(code >> 8) + 60]!r}")
    path = OUT / f"{name}.exe"
    path.write_bytes(built.stdout)
    ran = subprocess.run([str(path)], input=data or b"\0", capture_output=True)
    return ran.returncode, ran.stdout


def words_program(name: str, n_in: int, per: int, body: str, fuel: int = 4000000) -> str:
    """A program reading n_in words and writing per words for each; body uses x (u64 bits) and k (output word index)."""
    return f"""(module test_{name} (profile sh2) (entry main)
 (fuel {fuel}) (effects bounded_stream) (input {8 * n_in}) (output {8 * n_in * per})
 ; r002 operator test: one input word in, {per} result words out
 (define per (u64 {per}))
 (fn main (params) (locals (i u64) (x u64) (k u64)) (returns u64)
  (block
   (assign i (u64 0))
   (while {n_in + 1} (lt i (u64 {n_in})) (block
    (assign x (getword input byte (mul i (u64 8))))
    (assign k (mul (mul i per) (u64 8)))
{body}
    (assign i (add i (u64 1)))))
   (return (mul (u64 {8 * n_in}) per)))))
"""


def pack(ws) -> bytes:
    return b"".join(struct.pack("<Q", w) for w in ws)


def unpack(b: bytes) -> list[int]:
    return [struct.unpack_from("<Q", b, 8 * k)[0] for k in range(len(b) // 8)]


def check(name, got, want, inputs, per, labels, same):
    bad = 0
    for i, x in enumerate(inputs):
        for j in range(per):
            g, w = got[i * per + j], want[i][j]
            if w is None:
                continue
            if not same(g, w):
                bad += 1
                if bad <= 5:
                    FAILS.append(f"{name} {labels[j]}({x:#018x}) got {g:#018x} want {w:#018x}")
    REPORT[name] = {"inputs": len(inputs), "results": len(inputs) * per, "wrong": bad}


def nan_aware(g, w):
    if math.isnan(b2f(w)):
        return math.isnan(b2f(g))
    return g == w


def sample_doubles(rng, n):
    out = [f2b(v) for v in (0.0, -0.0, 0.5, -0.5, 1.5, 2.5, -2.5, 0.49999999999999994, 4503599627370495.5,
                            4503599627370497.0, 1e300, -1e300, 2.0 ** -1074, float("inf"), float("-inf"),
                            float("nan"), 9.2233720368547758e18, -9.2233720368547758e18, 123.456, -7.999999999999999)]
    while len(out) < n:
        kind = rng.randrange(3)
        if kind == 0:
            out.append(rng.getrandbits(64))
        elif kind == 1:
            out.append(f2b(rng.uniform(-1e6, 1e6)))
        else:
            out.append(f2b(rng.choice([-1, 1]) * rng.randrange(0, 2 ** 20) / 4))
    return out


def unary_tests(rng):
    xs = sample_doubles(rng, 3000)
    ops = ["fsqrt", "ffloor", "fceil", "ftrunc", "fround", "fabs", "fnegate", "itof", "utof"]
    lines = []
    for j, op in enumerate(ops):
        arg = "x" if op in ("itof", "utof") else "(cast f64 x)"
        lines.append(f"    (putword output byte (add k (u64 {8 * j})) (cast u64 ({op} {arg})))")
    code, out = compile_run("unary", words_program("unary", len(xs), len(ops), "\n".join(lines)), pack(xs))
    if code:
        FAILS.append(f"unary program halted {code}")
        return
    want = []
    for x in xs:
        f = b2f(x)
        row = []
        row.append(None if math.isnan(f) else (f2b(math.sqrt(f)) if f >= 0 else f2b(float("nan"))))
        finite = math.isfinite(f)
        for fn in (math.floor, math.ceil, math.trunc, round):
            if not finite:
                row.append(x)
            else:
                v = float(fn(f))
                row.append(f2b(math.copysign(v, f) if v == 0 else v))
        row.append(x & 0x7FFFFFFFFFFFFFFF)
        row.append(x ^ 0x8000000000000000)
        row.append(f2b(float(x - (1 << 64) if x >> 63 else x)))
        row.append(f2b(float(x)))
        want.append(row)
    check("unary", unpack(out), want, xs, len(ops), ops, nan_aware)


def ftoi_tests(rng):
    xs = [f2b(v) for v in (0.0, -0.0, 0.9, -0.9, 1.5, -1.5, 9.2233720368547748e18, -9.2233720368547758e18, -1e-300)]
    while len(xs) < 2000:
        v = rng.uniform(-1, 1) * 2.0 ** rng.randrange(0, 63)
        xs.append(f2b(v))
    code, out = compile_run("ftoi", words_program("ftoi", len(xs), 1,
                            "    (putword output byte k (ftoi (cast f64 x)))"), pack(xs))
    if code:
        FAILS.append(f"ftoi program halted {code}")
        return
    want = [[int(b2f(x)) & 0xFFFFFFFFFFFFFFFF] for x in xs]
    check("ftoi", unpack(out), want, xs, 1, ["ftoi"], lambda g, w: g == w)
    halts = {}
    for v in (9.2233720368547758e18, -9.223372036854777e18, float("inf"), float("nan"), 1e300):
        code, _ = compile_run("ftoi_halt", words_program("ftoi_halt", 1, 1,
                              "    (putword output byte k (ftoi (cast f64 x)))"), pack([f2b(v)]))
        halts[repr(v)] = code
        if code != 5:
            FAILS.append(f"ftoi({v}) exit {code}, want 5")
    REPORT["ftoi_halts"] = halts


def ffma_tests(rng):
    triples = []
    for _ in range(3000):
        a, b = rng.uniform(-4, 4), rng.uniform(-4, 4)
        c = -a * b if rng.random() < 0.3 else rng.uniform(-16, 16)   # cancellation cases
        if rng.random() < 0.2:
            a, b, c = (b2f(rng.getrandbits(64) & 0x3FFFFFFFFFFFFFFF ^ (rng.getrandbits(1) << 63)) for _ in range(3))
        triples.append((a, b, c))
    flat = [f2b(v) for t in triples for v in t]
    body = """    (if (eq (urem i (u64 3)) (u64 0)) (block
     (putword output byte (mul i (u64 8)) (cast u64 (ffma (cast f64 x)
        (cast f64 (getword input byte (add (mul i (u64 8)) (u64 8))))
        (cast f64 (getword input byte (add (mul i (u64 8)) (u64 16)))))))) (block))"""
    code, out = compile_run("ffma", words_program("ffma", len(flat), 1, body), pack(flat))
    if code:
        FAILS.append(f"ffma program halted {code}")
        return
    got = unpack(out)
    bad = 0
    for t, (a, b, c) in enumerate(triples):
        exact = Fraction(a) * Fraction(b) + Fraction(c)
        try:
            w = float(exact)
        except OverflowError:
            continue
        if not math.isfinite(w):
            continue
        g = b2f(got[3 * t])
        if w == 0:
            ok = g == 0
        else:
            ok = g == w
        if not ok:
            bad += 1
            if bad <= 5:
                FAILS.append(f"ffma({a!r},{b!r},{c!r}) got {g!r} want {w!r}")
    REPORT["ffma"] = {"triples": len(triples), "wrong": bad}


getcontext().prec = 120
PI = Decimal("3.14159265358979323846264338327950288419716939937510582097494459230781640628620899862803482534211706798214808651328230664709384460955058223172535940812848111745028410270193852110555964462294895493038196")


def dsin_cos(x: float):
    d = Decimal(x)
    k = (d / (2 * PI)).to_integral_value()
    r = d - k * 2 * PI
    s, c, term_s, term_c = Decimal(0), Decimal(0), r, Decimal(1)
    n = 0
    while True:
        s += term_s
        c += term_c
        term_s = -term_s * r * r / ((2 * n + 2) * (2 * n + 3))
        term_c = -term_c * r * r / ((2 * n + 1) * (2 * n + 2))
        n += 1
        if abs(term_s) < Decimal("1e-60") and abs(term_c) < Decimal("1e-60"):
            return s, c


def ulp_error(got: float, true: Decimal) -> float:
    t = float(true)
    if t == 0:
        return 0.0 if got == 0 else float("inf")
    ulp = math.ulp(t)
    return float(abs(Decimal(got) - true) / Decimal(ulp))


def sincos_tests(rng):
    xs = [0.0, -0.0, 1e-300, 1e-10, 0.5, 1.0, math.pi / 4, math.pi / 2, math.pi, 2 * math.pi, 3.0, 100.0, 1e5,
          1647099.0, -1647099.0, 7.0, 22.0, 355.0, 103993.0, 0.3, 0.78125, 0.78126, -0.29999999999999993]
    while len(xs) < 4000:
        kind = rng.randrange(4)
        if kind == 0:
            xs.append(rng.uniform(-4, 4))
        elif kind == 1:
            xs.append(rng.uniform(-1000, 1000))
        elif kind == 2:
            xs.append(rng.uniform(-1647099.0, 1647099.0))
        else:   # near multiples of pi/2, where reduction is hardest
            k = rng.randrange(-1048000, 1048000)
            xs.append(k * math.pi / 2 + rng.uniform(-1e-9, 1e-9))
    xs = [x for x in xs if (f2b(x) & 0x7FFFFFFFFFFFFFFF) < libm.DOMAIN]
    body = """    (putword output byte k (cast u64 (fsin (cast f64 x))))
    (putword output byte (add k (u64 8)) (cast u64 (fcos (cast f64 x))))"""
    code, out = compile_run("sincos", words_program("sincos", len(xs), 2, body), pack([f2b(x) for x in xs]))
    if code:
        FAILS.append(f"sincos program halted {code}")
        return
    got = unpack(out)
    model_bad, worst, over1 = 0, 0.0, 0
    worst_at = None
    for i, x in enumerate(xs):
        gs, gc = b2f(got[2 * i]), b2f(got[2 * i + 1])
        ms, mc = libm.model(x, False), libm.model(x, True)
        if f2b(gs) != f2b(ms) or f2b(gc) != f2b(mc):
            model_bad += 1
            if model_bad <= 5:
                FAILS.append(f"sin/cos({x!r}) got {gs!r},{gc!r} model {ms!r},{mc!r}")
        ts, tc = dsin_cos(x)
        for g, t in ((gs, ts), (gc, tc)):
            e = ulp_error(g, t)
            if e > worst:
                worst, worst_at = e, x
            if e > 1.0:
                over1 += 1
    REPORT["sincos"] = {"inputs": len(xs), "not_model_exact": model_bad, "worst_ulp": round(worst, 4),
                        "worst_at": worst_at, "results_over_1_ulp": over1}
    if over1:
        FAILS.append(f"sin/cos: {over1} results above 1 ulp, worst {worst} at {worst_at!r}")
    halts = {}
    for v in (1647100.0, -1e7, float("inf"), float("nan")):
        code, _ = compile_run("sin_halt", words_program("sin_halt", 1, 2, body), pack([f2b(v)]))
        halts[repr(v)] = code
        if code != 5:
            FAILS.append(f"fsin({v}) exit {code}, want 5")
    REPORT["sincos_halts"] = halts


def short_circuit_tests():
    src = """(module sc (profile sh2) (entry main)
 (fuel 100000) (effects bounded_stream) (input 1) (output 8)
 (arena vals 4 (record (v u64)))
 (fn boom (params) (locals) (returns bool)
  (block (require false 23) (return true)))
 (fn main (params) (locals (i u64) (n u64)) (returns u64)
  (block
   (assign n (u64 0))
   (assign i (u64 9))
   ; the right-hand sides would halt if evaluated
   (if (andthen (lt i (u64 4)) (eq (get vals v i) (u64 0))) (block (assign n (add n (u64 100)))) (block (assign n (add n (u64 1)))))
   (if (orelse (lt (u64 4) i) (call boom)) (block (assign n (add n (u64 2)))) (block))
   (if (andthen true true) (block (assign n (add n (u64 4)))) (block))
   (if (andthen true false) (block (assign n (add n (u64 1000)))) (block))
   (if (orelse false true) (block (assign n (add n (u64 8)))) (block))
   (if (orelse false false) (block (assign n (add n (u64 1000)))) (block))
   (if (andthen false (call boom)) (block (assign n (add n (u64 1000)))) (block))
   (putword output byte (u64 0) n)
   (return (u64 8)))))
"""
    code, out = compile_run("shortc", src, b"\0")
    got = unpack(out)[0] if not code else None
    REPORT["short_circuit"] = {"exit": code, "value": got, "want": 15}
    if code or got != 15:
        FAILS.append(f"short circuit: exit {code}, value {got}, want 15")


def word_tests(rng):
    src = """(module words (profile sh2) (entry main)
 (fuel 100000) (effects bounded_stream) (input 24) (output 40)
 (arena cells 16 (record (byte u8) (other u64)))
 (fn main (params) (locals (w u64)) (returns u64)
  (block
   (putword output byte (u64 0) (getword input byte (u64 0)))
   (putword output byte (u64 8) (getword input byte (u64 13)))
   (putword cells byte (u64 3) (getword input byte (u64 16)))
   (putword output byte (u64 16) (getword cells byte (u64 3)))
   (putword output byte (u64 24) (cast u64 (get cells other (u64 5))))
   (putword output byte (u64 32) (getword input byte (u64 16)))
   (return (u64 40)))))
"""
    data = bytes(rng.getrandbits(8) for _ in range(24))
    code, out = compile_run("words", src, data)
    w = lambda b, k: int.from_bytes(b[k:k + 8], "little")
    want = [w(data, 0), w(data, 13) if 13 + 8 <= 24 else None, w(data, 16), 0, w(data, 16)]
    got = unpack(out) if not code else []
    ok = (not code) and got[0] == want[0] and got[1] == w(data, 13) and got[2] == want[2] and got[3] == 0 and got[4] == want[4]
    REPORT["words"] = {"exit": code, "ok": ok}
    if not ok:
        FAILS.append(f"words: exit {code} got {[hex(g) for g in got]} want {[hex(v) for v in want if v is not None]}")
    # bounds: at + 7 must be inside the region; at near 2^64 must not wrap
    for at, region, cap in (("17", "input byte", 24), ("9", "cells byte", 16), ("18446744073709551610", "input byte", 24)):
        src2 = f"""(module wb (profile sh2) (entry main)
 (fuel 1000) (effects bounded_stream) (input 24) (output 8)
 (arena cells 16 (record (byte u8)))
 (fn main (params) (locals) (returns u64)
  (block
   (putword output byte (u64 0) (getword {region} (u64 {at})))
   (return (u64 8)))))
"""
        code, _ = compile_run("words_bound", src2, data)
        REPORT.setdefault("word_bounds", {})[f"{region} at {at}"] = code
        if code != 4:
            FAILS.append(f"getword {region} at {at}: exit {code}, want 4")
    src3 = """(module wp (profile sh2) (entry main)
 (fuel 1000) (effects bounded_stream) (input 1) (output 8)
 (fn main (params) (locals) (returns u64)
  (block
   (putword output byte (u64 1) (u64 5))
   (return (u64 8)))))
"""
    code, _ = compile_run("words_put_bound", src3, b"\0")
    REPORT.setdefault("word_bounds", {})["putword output at 1 of 8"] = code
    if code != 4:
        FAILS.append(f"putword output at 1: exit {code}, want 4")


def refusal_tests():
    cases = {
        "fsqrt of u64": ("(fsqrt (u64 4))", 15),
        "itof of f64": ("(cast u64 (itof (f64 1.5)))", 15),
        "ffma arity": ("(cast u64 (ffma (f64 1) (f64 2)))", 16),
        "andthen of u64": ("(cast u64 (andthen (u64 1) true))", 15),
        "getword u64 field": ("(getword cells other (u64 0))", 15),
        "reserved name": None,
    }
    for name, case in cases.items():
        if case is None:
            src = """(module r (profile sh2) (entry main)
 (fuel 1000) (effects bounded_stream) (input 1) (output 8)
 (fn main (params) (locals (fsin u64)) (returns u64)
  (block (return (u64 0)))))
"""
            want = 13
        else:
            expr, want = case
            src = f"""(module r (profile sh2) (entry main)
 (fuel 1000) (effects bounded_stream) (input 1) (output 8)
 (arena cells 16 (record (byte u8) (other u64)))
 (fn main (params) (locals (d u64)) (returns u64)
  (block (assign d {expr}) (return (u64 0)))))
"""
        done = subprocess.run([EXE], input=src.encode(), capture_output=True)
        got = done.returncode & 255
        REPORT.setdefault("refusals", {})[name] = got
        if got != want:
            FAILS.append(f"refusal {name}: exit {got} ({done.returncode}), want {want}")


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    rng = random.Random(int(sys.argv[2]) if len(sys.argv) > 2 else 2)
    for test in (word_tests, unary_tests, ftoi_tests, ffma_tests, sincos_tests):
        test(rng)
    short_circuit_tests()
    refusal_tests()
    print(json.dumps(REPORT, indent=1))
    print(f"{len(FAILS)} failures")
    for f in FAILS[:30]:
        print(" ", f)
    if len(sys.argv) > 3:
        Path(sys.argv[3]).write_text(json.dumps({"report": REPORT, "failures": FAILS}, indent=1))
    sys.exit(1 if FAILS else 0)
