"""The typed platform demo, run natively without a C compiler.

The projected image is validated by native_kit before this process maps it. This script
supplies the six declared Win64 host functions and prints typed_demo.c's record format.
"""
from __future__ import annotations

import ctypes as C
import struct
import sys
from pathlib import Path

from python_carrier import Image, c_bytes

U = C.c_uint64
P = C.c_void_p
D = C.c_double
MASK = (1 << 64) - 1


def bits(value):
    return struct.unpack("<Q", struct.pack("<d", value))[0]


def fold(at, length):
    value = 0xcbf29ce484222325
    for byte in C.string_at(at, length): value = ((value ^ byte) * 0x100000001b3) & MASK
    return value


def run(image_path: Path, fuel: int, input_cells: int, total_cells: int, host_cell: int):
    image = Image(image_path.read_bytes())
    bridge_image = Image(c_bytes("mosaic-bridge-bytes.h", windows=True))
    bridge_type = C.WINFUNCTYPE(U, P, C.POINTER(U), U, C.POINTER(U))
    bridge = bridge_type(bridge_image.address)
    cells = (U * total_cells)()
    frame = [0]

    def gfx_upload(slot, count, verts, length):
        print(f"gfx_upload {slot} {count} {fold(verts, length):016x} {length}")

    def gfx_draw(first, count, scale):
        print(f"gfx_draw {first} {count} {bits(scale):016x}")

    def text_draw(x, y, n, label, length):
        print(f"text_draw {bits(x):016x} {bits(y):016x} {n} {fold(label, length):016x} {length}")

    def clock_ms(): return 16.5 * frame[0] + 0.25

    def input_poll(limit, at, length):
        n = frame[0] * 7 % (limit + 1)
        for k in range(n):
            if 16 * k + 16 > length: break
            C.memmove(at + 16 * k, struct.pack("<Qd", frame[0] + k, (frame[0] * 3 + k) / 8.0), 16)
        return 16 * n

    def store_get(key, label, label_length, saved, length):
        for k in range(length): C.c_ubyte.from_address(saved + k).value = key * 5 + k
        print(f"store_get {key} {fold(label, label_length):016x}")
        return length

    signatures = [
        (None, (U, U, P, U), gfx_upload),
        (None, (U, U, D), gfx_draw),
        (None, (D, D, U, P, U), text_draw),
        (D, (), clock_ms),
        (U, (U, P, U), input_poll),
        (U, (U, P, U, P, U), store_get),
    ]
    callbacks = [C.WINFUNCTYPE(result, *args)(fn) for result, args, fn in signatures]
    table = (U * len(callbacks))(*(C.cast(cb, P).value for cb in callbacks))
    cells[host_cell] = C.addressof(table)
    try:
        for frame[0] in range(200):
            left = U(fuel)
            for k in range(8): cells[k] = (frame[0] >> (8 * k)) & 255
            n = C.c_int64(bridge(image.address, cells, 8, C.byref(left))).value
            result = bytes(cells[input_cells + k] & 255 for k in range(n)).hex() if n > 0 else ""
            print(f"run {n} {left.value} {result}")
    finally:
        bridge_image.close()
        image.close()


if __name__ == "__main__":
    if len(sys.argv) != 6:
        raise SystemExit("usage: python_typed_demo.py IMAGE FUEL INPUT_CELLS TOTAL_CELLS HOST_CELL")
    run(Path(sys.argv[1]), *(int(x) for x in sys.argv[2:]))
