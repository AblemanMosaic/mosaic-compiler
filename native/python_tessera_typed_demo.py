"""Retained typed callbacks over a Tessera-validated and projected PE image."""
from __future__ import annotations

import ctypes as C
import struct
import sys
from pathlib import Path

from python_carrier import Image, c_bytes
from python_pe_tessera_carrier import validated_image
from python_typed_demo import bits, fold

U = C.c_uint64
P = C.c_void_p
D = C.c_double


def run(pe_path: Path, validator: Path, projector: Path,
        fuel: int, input_cells: int, total_cells: int, host_cell: int,
        callback_hook=None, frame_hook=None):
    projected, meta = validated_image(pe_path.read_bytes(), validator, projector)
    if (fuel, input_cells, total_cells, host_cell) != (
            meta["fuel"], meta["input"], meta["total"], meta["host_cell"]):
        raise ValueError("typed demo metadata differs from Tessera descriptor")
    image = Image(projected)
    bridge_image = Image(c_bytes("mosaic-bridge-bytes.h", windows=True))
    bridge_type = C.WINFUNCTYPE(U, P, C.POINTER(U), U, C.POINTER(U))
    bridge = bridge_type(bridge_image.address)
    cells = (U * (total_cells + 3))()
    frame = [0]

    def gfx_upload(slot, count, verts, length):
        print(f"gfx_upload {slot} {count} {fold(verts, length):016x} {length}")

    def gfx_draw(first, count, scale):
        print(f"gfx_draw {first} {count} {bits(scale):016x}")

    def text_draw(x, y, n, label, length):
        print(f"text_draw {bits(x):016x} {bits(y):016x} {n} {fold(label, length):016x} {length}")

    def clock_ms():
        return 16.5 * frame[0] + 0.25

    def input_poll(limit, at, length):
        n = frame[0] * 7 % (limit + 1)
        for k in range(n):
            if 16 * k + 16 > length:
                break
            C.memmove(at + 16 * k, struct.pack("<Qd", frame[0] + k, (frame[0] * 3 + k) / 8.0), 16)
        return 16 * n

    def store_get(key, label, label_length, saved, length):
        for k in range(length):
            C.c_ubyte.from_address(saved + k).value = key * 5 + k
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
    def observed(index, fn):
        def invoke(*args):
            return callback_hook(index, fn, args, image, cells)
        return invoke
    callbacks = [C.WINFUNCTYPE(result, *args)(
        observed(k, fn) if callback_hook is not None else fn)
        for k, (result, args, fn) in enumerate(signatures)]
    table = (U * len(callbacks))(*(C.cast(cb, P).value for cb in callbacks))
    cells[host_cell] = C.addressof(table)
    try:
        for frame[0] in range(200):
            left = U(fuel)
            for k in range(8):
                cells[k] = (frame[0] >> (8 * k)) & 255
            cells[host_cell] = C.addressof(table)
            cells[total_cells + 1] = 0
            n = bridge(image.address + meta["entry"], cells, 8, C.byref(left))
            if cells[total_cells + 1] or n > meta["output"]:
                raise RuntimeError("typed demo body halted or exceeded its output")
            result = bytes(cells[input_cells + k] & 255 for k in range(n)).hex()
            print(f"run {n} {left.value} {result}")
            if frame_hook is not None:
                frame_hook(frame[0], cells)
    finally:
        bridge_image.close()
        image.close()


if __name__ == "__main__":
    if len(sys.argv) != 8:
        raise SystemExit("usage: python_tessera_typed_demo.py PE VALIDATOR PROJECTOR FUEL INPUT_CELLS TOTAL_CELLS HOST_CELL")
    run(*(Path(arg).resolve() for arg in sys.argv[1:4]), *(int(value) for value in sys.argv[4:]))
