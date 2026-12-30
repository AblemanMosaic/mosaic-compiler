"""The WASM library functions of the r003 compiler, as HLIR byte emitters.

The JS target (wasm/sh2-wasm-f64.js, the W3 specification) appends library functions after a
program's own: nan2 always, trig when fsin/fcos are used, fma when ffma is used. Their bodies
are fixed bytes, except that fma calls nan2, whose function index is the program's function
count. This file asks the JS target for the bodies (tests/wasm_library.js) and prints the three
HLIR emitters that the compiler source carries (wlib_nan2, wlib_trig, wlib_fma). qualify.py
checks that the bytes in the source are exactly the JS target's, for several function counts.

Usage: python -B source/make_wasm_library.py      (prints the HLIR text)
"""
from __future__ import annotations

import json
import re
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent
TOOL = HERE.parent / "tests" / "wasm_library.js"


def uleb(n: int) -> bytes:
    out = bytearray()
    while True:
        b = n & 127
        n >>= 7
        out.append(b | (128 if n else 0))
        if not n:
            return bytes(out)


def js_bodies(functions: int) -> dict[str, bytes]:
    done = subprocess.run(["node", str(TOOL), str(functions)], capture_output=True, text=True, check=True)
    value = json.loads(done.stdout)
    return {k: bytes.fromhex(value[k]) for k in ("nan2", "trig", "fma")}


def split_fma(functions: int = 1) -> tuple[bytes, bytes, bytes, bytes]:
    """nan2, trig, and fma split around the call index of nan2 (part A ends with the call opcode)."""
    bodies = js_bodies(functions)
    call = b"\x10" + uleb(functions)
    fma = bodies["fma"]
    assert fma.count(call) == 1, "the nan2 call must occur once in fma"
    at = fma.index(call) + 1
    return bodies["nan2"], bodies["trig"], fma[:at], fma[at + len(uleb(functions)):]


def emitter_lines(value: bytes) -> list[str]:
    lines = []
    for at in range(0, len(value), 8):
        chunk = value[at:at + 8]
        lines.append(f"  (assign discard (call le (u64 {int.from_bytes(chunk, 'little')}) (u64 {len(chunk)})))")
    return lines


def hlir() -> str:
    nan2, trig, fma_a, fma_b = split_fma()
    out = []
    out.append(" (fn wlib_nan2 (params ) (locals (discard u64)) (returns u64)\n  (block\n  ; nan2(a, b): the x64 NaN rule (wasm/sh2-wasm-f64.js), body content without its size")
    out += emitter_lines(nan2)
    out.append("  (return (u64 0))))")
    out.append(" (fn wlib_trig (params ) (locals (discard u64)) (returns u64)\n  (block\n  ; trig(x, cosine): Mosaic's fsin/fcos (wasm/sh2-wasm-f64.js), body content without its size")
    out += emitter_lines(trig)
    out.append("  (return (u64 0))))")
    out.append(" (fn wlib_fma (params (nan u64)) (locals (discard u64)) (returns u64)\n  (block\n  ; fma(a, b, c): exact fused multiply-add (wasm/sh2-wasm-f64.js); calls nan2 at index nan")
    out += emitter_lines(fma_a)
    out.append("  (assign discard (call wu nan))")
    out += emitter_lines(fma_b)
    out.append("  (return (u64 0))))")
    return "\n".join(out) + "\n"


def library_in_source(text: str) -> tuple[bytes, bytes, bytes, bytes]:
    """The bytes the source's wlib_* emitters write (fma as its two parts)."""
    parts = []
    for name in ("wlib_nan2", "wlib_trig", "wlib_fma"):
        start = text.index(f" (fn {name} ")
        end = text.index("\n (fn ", start + 1)
        body = text[start:end]
        if name == "wlib_fma":
            a, b = body.split("(call wu nan)")
            sections = [a, b]
        else:
            sections = [body]
        for section in sections:
            out = bytearray()
            for value, count in re.findall(r"\(call le \(u64 (\d+)\) \(u64 (\d+)\)\)", section):
                out += int(value).to_bytes(8, "little")[:int(count)]
            parts.append(bytes(out))
    return tuple(parts)  # nan2, trig, fma_a, fma_b


if __name__ == "__main__":
    print(hlir(), end="")
