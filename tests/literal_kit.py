"""r002 literal kit: (f64 decimal) literals bit-for-bit against exact rational rounding.

Usage: python -B tests/literal_kit.py <compiler.exe> <seed>"""
from __future__ import annotations

import random
import struct
import subprocess
import sys
from fractions import Fraction
from pathlib import Path

HERE = Path(__file__).resolve().parent
WORK = HERE.parent / "build" / "tests"
MIN_NORMAL = Fraction(1, 2 ** 1022)


def expected(text: str):
    """Bits, or None when the compiler must refuse."""
    try:
        return _expected(text)
    except (ValueError, ZeroDivisionError):
        return None


def _expected(text: str):
    body = text[1:] if text.startswith("-") else text
    mant, _, exp = body.partition("e")
    whole, _, frac = mant.partition(".")
    digits = (whole + frac).lstrip("0")
    if len(digits) > 40 or (exp and abs(int(exp)) >= 1000):
        return None
    value = Fraction(int(whole + frac or "0"), 10 ** len(frac)) * Fraction(10) ** int(exp or "0")
    shift = int(exp or "0") - len(frac)
    if value != 0 and abs(shift) > 400:
        return None
    f = float(text)
    if f in (float("inf"), float("-inf")):
        return None
    if value != 0 and abs(f) < float(MIN_NORMAL):
        return None
    return struct.unpack("<Q", struct.pack("<d", f))[0]


def program(lits: list[str]) -> bytes:
    lines = [f"(module littest (profile sh2) (entry main)",
             f" (fuel 1000000) (effects bounded_stream) (input 1) (output {8 * len(lits)})",
             " (fn w (params (base u64) (bits u64)) (locals (i u64)) (returns u64)",
             "  (block (assign i (u64 0))",
             "   (while 8 (lt i (u64 8)) (block",
             "    (put output byte (add base i) (cast u8 (band (lshr bits (mul i (u64 8))) (u64 255))))",
             "    (assign i (add i (u64 1)))))",
             "   (return (u64 0))))",
             " (fn main (params) (locals (d u64)) (returns u64)",
             "  (block"]
    for k, lit in enumerate(lits):
        lines.append(f"   (assign d (call w (u64 {8 * k}) (cast u64 (f64 {lit}))))")
    lines.append(f"   (return (u64 {8 * len(lits)})))))")
    return ("\n".join(lines) + "\n").encode()


def cases(seed: int) -> list[str]:
    rng = random.Random(seed)
    fixed = ["0", "0.0", "-0.0", "1", "-1", "0.1", "0.5", "1.5", "3.75", "1e23", "8.98846567431158e307",
             "1.7976931348623157e308", "1.7976931348623158e308", "1.7976931348623159e308", "2e308",
             "2.2250738585072014e-308", "2.2250738585072011e-308", "2.2250738585072012e-308",
             "2.225073858507201136057409796709131975934e-308",
             "2.225073858507201136057409796709131975935e-308", "4.9e-324", "1e-400",
             "9007199254740993", "9007199254740995", "9007199254740992.5", "123456789012345678901234567890",
             "0.30000000000000004", "1.00000000000000011102230246251565404236316680908203125",
             "1.0000000000000001110223024625156540423631668090820312", "1.0000000000000001110223024625156540",
             "3.141592653589793238462643383279502884197", "1e-307", "1e-308", "00.5", "1.", "-.5",
             "1e0", "1e+5", "1e-5", "1E5", "1e", "1e+", "1.2.3", "5e-324", "0e999", "0.000000001", "123.456e-10"]
    out = list(fixed)
    for _ in range(600):
        kind = rng.randrange(4)
        if kind == 0:   # random double, printed to 17 digits
            f = struct.unpack("<d", struct.pack("<Q", rng.getrandbits(64)))[0]
            if f != f or abs(f) == float("inf"):
                continue
            out.append(f"{f:.16e}")
        elif kind == 1:   # exact halfway between two doubles
            f = abs(struct.unpack("<d", struct.pack("<Q", rng.getrandbits(63)))[0])
            if not (1e-300 < f < 1e300):
                continue
            g = struct.unpack("<d", struct.pack("<Q", struct.unpack("<Q", struct.pack("<d", f))[0] + 1))[0]
            mid = (Fraction(f) + Fraction(g)) / 2
            text = f"{mid.numerator / mid.denominator:.30e}"   # approximate; exact form below
            n, d = mid.numerator, mid.denominator
            k = 0
            while d % 10 != 0 and d != 1:
                n *= 5 if d % 2 == 0 else 2
                d *= 5 if d % 2 == 0 else 2
                k += 1
            s = str(n * (10 ** 0))
            e = -len(str(d)) + 1 if d != 1 else 0
            s = s.rstrip("0") or "0"
            # value = n / d with d a power of ten
            out.append(f"{n}e{e}" if len(str(n)) <= 40 else text)
        elif kind == 2:   # random digits and exponent
            nd = rng.randrange(1, 41)
            digits = "".join(rng.choice("0123456789") for _ in range(nd)).lstrip("0") or "7"
            point = rng.randrange(len(digits) + 1)
            out.append(f"{'-' if rng.random() < 0.3 else ''}{digits[:point] or '0'}.{digits[point:] or '0'}e{rng.randrange(-330, 310)}")
        else:   # short decimals
            out.append(f"{rng.randrange(1, 10**rng.randrange(1, 9))}e{rng.randrange(-25, 25)}")
    return out


def run(exe: str, lits: list[str], tag: str) -> tuple[int, list[str]]:
    src = program(lits)
    done = subprocess.run([exe], input=src, capture_output=True)
    bad = []
    if done.returncode != 0:
        return done.returncode, bad
    WORK.mkdir(parents=True, exist_ok=True)
    path = WORK / f"literal-{tag}.exe"
    path.write_bytes(done.stdout)
    ran = subprocess.run([str(path)], input=b"\0", capture_output=True)
    for k, lit in enumerate(lits):
        got = int.from_bytes(ran.stdout[8 * k:8 * k + 8], "little")
        want = expected(lit)
        if want != got:
            bad.append(f"{lit}: got {got:016x} want {want if want is None else format(want, '016x')}")
    return 0, bad


def main(exe: str) -> None:
    lits = cases(int(sys.argv[2]) if len(sys.argv) > 2 else 1)
    accepted, refused, wrong = [], 0, []
    for lit in lits:
        try:
            want = expected(lit)
        except (ValueError, ZeroDivisionError):
            want = None
        code, _ = run(exe, [lit], "one") if want is None else (0, [])
        if want is None:
            if code & 255 != 17 and code & 255 != 12:
                wrong.append(f"{lit}: expected refusal, exit {code}")
            refused += 1
        else:
            accepted.append(lit)
    for start in range(0, len(accepted), 100):
        code, bad = run(exe, accepted[start:start + 100], f"batch{start}")
        if code:
            wrong.append(f"batch {start} refused {code & 255} at {code >> 8}")
        wrong += bad
    print(f"{len(accepted)} literals bit-exact checked, {refused} refusals checked, {len(wrong)} wrong")
    for line in wrong[:20]:
        print(" ", line)
    sys.exit(1 if wrong else 0)


if __name__ == "__main__":
    main(sys.argv[1])
