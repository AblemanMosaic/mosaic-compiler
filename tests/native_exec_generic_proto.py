"""Exercise mixed Win64 callback registers and regions in the no-C shim."""
from __future__ import annotations

import ctypes as C
import struct
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
U = C.c_uint64
P = C.c_void_p


def run(path: Path, data: bytes) -> bytes:
    return subprocess.run([str(path)], input=data, capture_output=True,
                          timeout=30, check=True).stdout


def main() -> None:
    if len(sys.argv) != 4:
        raise SystemExit("usage: native_exec_generic_proto.py COMPILER VALIDATOR PROJECTOR")
    compiler, validator, projector = (Path(a).resolve() for a in sys.argv[1:])
    if sys.platform == "win32":
        from native_exec_win64_proto import Executable, shim_bytes
        executable = Executable(shim_bytes(ROOT / "build/native-exec-win64-proto"))
        bridge = C.WINFUNCTYPE(U, P, U, P, U, P)(executable.address)
        def invoke(packed, state, n):
            return bridge(packed, len(projected), state, n, executable.ops)
    else:
        from native_exec_linux_proto import Executable, shim_bytes
        blob, entry = shim_bytes(ROOT / "build/native-exec-linux-proto")
        executable = Executable(blob)
        bridge = C.CFUNCTYPE(U, P, U, P, U)(executable.address + entry)
        def invoke(packed, state, n):
            return bridge(packed, len(projected), state, n)
    try:
        raw = run(compiler, (ROOT / "tests/native_exec_callback_generic.hlir").read_bytes())
        descriptor = run(validator, raw)
        if len(descriptor) != 120 or descriptor[0] != 1:
            raise RuntimeError("generic callback body was refused")
        projected = run(projector, descriptor + raw)
        meta = struct.unpack_from("<14Q", descriptor, 8)
        total, fuel, input_cells = meta[10], meta[11], meta[12]
        if meta[8] != 3 or meta[7] >= total:
            raise RuntimeError("generic callback descriptor differs")
        packed = C.create_string_buffer(projected)
        state = (U * (total + 352 + 93 * 3))()
        state[0], state[1], state[2], state[3] = len(projected) - 32, fuel, 0, total
        state[total + 6], state[total + 7], state[total + 8] = 5, meta[7], 3

        def record(k: int, index: int, response: int, float_return: int,
                   arguments: tuple[int, ...], float_mask: int = 0,
                   read_slot: int = 16, read_at: int = 0, read_bytes: bytes = b"",
                   write_slot: int = 16, write_at: int = 0, write_cap: int = 0,
                   write_bytes: bytes = b"", read_base: int = 0) -> None:
            at = total + 352 + 93 * k
            state[at + 0], state[at + 1], state[at + 2] = index, response, float_return
            state[at + 3], state[at + 4] = len(arguments), float_mask
            state[at + 5], state[at + 6], state[at + 7] = read_slot, read_at, len(read_bytes)
            state[at + 8], state[at + 9], state[at + 10] = write_slot, write_at, write_cap
            state[at + 11], state[at + 12] = len(write_bytes), read_base
            for i, value in enumerate(arguments): state[at + 13 + i] = value
            for i in range(0, len(write_bytes), 8):
                state[at + 29 + i // 8] = int.from_bytes(write_bytes[i:i + 8], "little")
            for i in range(0, len(read_bytes), 8):
                state[at + 61 + i // 8] = int.from_bytes(read_bytes[i:i + 8], "little")

        float_bits = struct.unpack("<Q", struct.pack("<d", 1.5))[0]
        record(0, 0, float_bits, 1, ())
        record(1, 1, 2, 0, (2,), read_slot=1, read_at=136,
               read_bytes=bytes(4), write_slot=3, write_at=136,
               write_cap=4, write_bytes=b"AB")
        record(2, 2, 0, 0, (float_bits,), float_mask=1,
               read_slot=1, read_at=136, read_bytes=b"AB\0\0")
        if invoke(packed, state, C.sizeof(state)) != 1:
            raise RuntimeError("generic native callback did not run")
        output = bytes(state[4 + input_cells + i] & 255 for i in range(10))
        if (state[0], state[total + 9], state[total + 330], output) != (
                10, 3, 0, struct.pack("<Q", float_bits) + b"AB"):
            raise RuntimeError(f"generic callback mismatch: {(state[0], state[total + 9], state[total + 330], output)}")
        state[0] = len(projected) - 32
        if invoke(packed, state, C.sizeof(state) - 8) != 0:
            raise RuntimeError("short generic replay state was accepted")
        state[total + 352 + 93 + 13] = 3  # wrong scalar argument in fill
        if invoke(packed, state, C.sizeof(state)) != 1 or state[total + 330] == 0:
            raise RuntimeError("wrong generic scalar argument was not refused")
        raw = run(compiler, (ROOT / "tests/native_exec_callback_stack.hlir").read_bytes())
        descriptor = run(validator, raw)
        if len(descriptor) != 120 or descriptor[0] != 1:
            raise RuntimeError("mixed stack callback body was refused")
        projected = run(projector, descriptor + raw)
        meta = struct.unpack_from("<14Q", descriptor, 8)
        total, fuel, input_cells = meta[10], meta[11], meta[12]
        packed = C.create_string_buffer(projected)
        state = (U * (total + 352 + 93))()
        state[0], state[1], state[2], state[3] = len(projected) - 32, fuel, 0, total
        state[total + 6], state[total + 7], state[total + 8] = 5, meta[7], 1
        float_bits_2 = struct.unpack("<Q", struct.pack("<d", 2.5))[0]
        record(0, 0, 99, 0, (11, float_bits, 33, float_bits_2, 55, 66, 77, 88),
               float_mask=0b1010)
        if invoke(packed, state, C.sizeof(state)) != 1 or (
                state[0], state[total + 9], state[total + 330], state[4 + input_cells]) != (8, 1, 0, 99):
            raise RuntimeError(f"mixed register and stack arguments differed: "
                               f"{(state[0], state[total + 9], state[total + 330], state[4 + input_cells])} "
                               f"{list(state[total + 332:total + 352])}")
        raw = run(compiler, (ROOT / "tests/native_exec_callback_data.hlir").read_bytes())
        descriptor = run(validator, raw)
        if len(descriptor) != 120 or descriptor[0] != 1:
            raise RuntimeError("constant data callback body was refused")
        projected = run(projector, descriptor + raw)
        marker = b"byte-marker-297"
        marker_at = projected.find(marker)
        if marker_at < 0 or projected.find(marker, marker_at + 1) >= 0:
            raise RuntimeError("constant data marker not unique")
        meta = struct.unpack_from("<14Q", descriptor, 8)
        total, fuel, input_cells = meta[10], meta[11], meta[12]
        packed = C.create_string_buffer(projected)
        state = (U * (total + 352 + 93))()
        state[0], state[1], state[2], state[3] = len(projected) - 32, fuel, 0, total
        state[total + 6], state[total + 7], state[total + 8] = 5, meta[7], 1
        record(0, 0, 0, 0, (15,), read_slot=1, read_at=marker_at,
               read_bytes=marker, read_base=1)
        if invoke(packed, state, C.sizeof(state)) != 1 or (
                state[0], state[total + 9], state[total + 330], state[4 + input_cells]) != (1, 1, 0, 1):
            raise RuntimeError("constant data callback differed")
        raw = run(compiler, (ROOT / "tests/native_exec_callback_wide.hlir").read_bytes())
        descriptor = run(validator, raw)
        if len(descriptor) != 120 or descriptor[0] != 1:
            raise RuntimeError("wide region callback body was refused")
        projected = run(projector, descriptor + raw)
        meta = struct.unpack_from("<14Q", descriptor, 8)
        total, fuel, input_cells = meta[10], meta[11], meta[12]
        packed = C.create_string_buffer(projected)
        state = (U * (total + 352 + 93))()
        state[0], state[1], state[2], state[3] = len(projected) - 32, fuel, 0, total
        state[total + 6], state[total + 7], state[total + 8] = 5, meta[7], 1
        record(0, 0, 1, 0, tuple(range(1, 13)), read_slot=12,
               read_at=136, read_bytes=bytes(4), write_slot=14,
               write_at=136, write_cap=4, write_bytes=b"Z")
        if invoke(packed, state, C.sizeof(state)) != 1 or (
                state[0], state[total + 9], state[total + 330]) != (2, 1, 0) or (
                state[4 + input_cells], state[5 + input_cells]) != (ord("Z"), 1):
            raise RuntimeError(f"wide register and region callback differed: "
                               f"{(state[0], state[total + 9], state[total + 330])}")
        print(f"RESULT PASS generic native callbacks on {sys.platform}: f64, scalar, read, write, stack, refusal")
    finally:
        executable.close()


if __name__ == "__main__":
    main()
