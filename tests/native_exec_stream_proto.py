"""Exercise a 920-call, large-region replay without a C carrier."""
from __future__ import annotations

import ctypes as C
import struct
import subprocess
import sys
from pathlib import Path

from new_forms_kit import edge_programs

ROOT = Path(__file__).resolve().parent.parent
U = C.c_uint64
P = C.c_void_p
CALLS = 920
REGION = 9600
PAYLOAD = bytes(REGION) + b"A" * REGION


def run(path: Path, data: bytes) -> bytes:
    return subprocess.run([str(path)], input=data, capture_output=True,
                          timeout=30, check=True).stdout


def state_for(projected: bytes, meta: tuple[int, ...], bad_tick: bool = False):
    total, fuel = meta[10], meta[11]
    words = total + 367 + 64 * CALLS + (len(PAYLOAD) + 7) // 8
    state = (U * words)()
    state[0], state[1], state[2], state[3] = len(projected) - 32, fuel, 0, total
    state[total + 6], state[total + 7], state[total + 8] = 6, meta[7], CALLS
    state[total + 365] = len(PAYLOAD)
    first = total + 367
    state[first + 0], state[first + 1] = 0, REGION
    state[first + 5], state[first + 6] = 1, 1
    state[first + 20:first + 25] = (0, 0, 136, REGION, 0)
    state[first + 40:first + 46] = (2, 136, REGION, REGION, REGION, 0)
    for k in range(1, CALLS):
        at = first + 64 * k
        state[at + 0], state[at + 1], state[at + 3] = 1, 1, 1
        state[at + 8] = k - 1 + (1 if bad_tick and k == 500 else 0)
    payload_at = first + 64 * CALLS
    for k in range(0, len(PAYLOAD), 8):
        state[payload_at + k // 8] = int.from_bytes(PAYLOAD[k:k + 8], "little")
    return state


def main() -> None:
    if len(sys.argv) != 4:
        raise SystemExit("usage: native_exec_stream_proto.py COMPILER VALIDATOR PROJECTOR")
    compiler, validator, projector = (Path(a).resolve() for a in sys.argv[1:])
    if sys.platform == "win32":
        from native_exec_win64_proto import Executable, shim_bytes
        executable = Executable(shim_bytes(ROOT / "build/native-exec-win64-stream-proto"))
        bridge = C.WINFUNCTYPE(U, P, U, P, U, P)(executable.address)
        def invoke(packed, n, state, size):
            return bridge(packed, n, state, size, executable.ops)
    else:
        from native_exec_linux_proto import Executable, shim_bytes
        blob, entry = shim_bytes(ROOT / "build/native-exec-linux-stream-proto")
        executable = Executable(blob)
        bridge = C.CFUNCTYPE(U, P, U, P, U)(executable.address + entry)
        def invoke(packed, n, state, size):
            return bridge(packed, n, state, size)
    try:
        raw = run(compiler, (ROOT / "tests/native_exec_callback_stream.hlir").read_bytes())
        descriptor = run(validator, raw)
        if len(descriptor) != 120 or descriptor[0] != 1:
            raise RuntimeError("stream callback body was refused")
        projected = run(projector, descriptor + raw)
        meta = struct.unpack_from("<14Q", descriptor, 8)
        if meta[8] != 2 or meta[7] >= meta[10]:
            raise RuntimeError("stream callback descriptor differs")
        packed = C.create_string_buffer(projected)
        state = state_for(projected, meta)
        if invoke(packed, len(projected), state, C.sizeof(state)) != 1:
            raise RuntimeError("stream native callback did not run")
        start = 4 + meta[12]
        output = bytes(state[start + i] & 255 for i in range(16))
        expected = b"AA" + bytes(6) + struct.pack("<Q", CALLS - 1)
        if (state[0], state[meta[10] + 9], state[meta[10] + 330], output) != (
                16, CALLS, 0, expected):
            raise RuntimeError(f"stream callback differed: "
                               f"{(state[0], state[meta[10] + 9], state[meta[10] + 330], output)}")
        raw = run(compiler, (ROOT / "tests/native_exec_callback_regions.hlir").read_bytes())
        descriptor = run(validator, raw)
        if len(descriptor) != 120 or descriptor[0] != 1:
            raise RuntimeError("multiple-region callback body was refused")
        projected_regions = run(projector, descriptor + raw)
        meta_regions = struct.unpack_from("<14Q", descriptor, 8)
        total = meta_regions[10]
        payload = b"A" + bytes(3) + b"B" + bytes(7) + b"CD"
        words = total + 367 + 64 + (len(payload) + 7) // 8
        region_state = (U * words)()
        region_state[0], region_state[1], region_state[2], region_state[3] = (
            len(projected_regions) - 32, meta_regions[11], 0, total)
        region_state[total + 6], region_state[total + 7], region_state[total + 8] = (
            6, meta_regions[7], 1)
        region_state[total + 365] = len(payload)
        first = total + 367
        region_state[first + 1], region_state[first + 3], region_state[first + 4] = 42, 2, 2
        region_state[first + 5], region_state[first + 6] = 2, 2
        region_state[first + 8] = 7
        region_state[first + 9] = struct.unpack("<Q", struct.pack("<d", 1.5))[0]
        region_state[first + 20:first + 25] = (2, 0, 136, 4, 0)
        region_state[first + 25:first + 30] = (4, 0, 144, 8, 4)
        region_state[first + 40:first + 46] = (6, 152, 4, 1, 12, 0)
        region_state[first + 46:first + 52] = (8, 160, 8, 1, 13, 0)
        payload_at = first + 64
        for k in range(0, len(payload), 8):
            region_state[payload_at + k // 8] = int.from_bytes(payload[k:k + 8], "little")
        packed_regions = C.create_string_buffer(projected_regions)
        if invoke(packed_regions, len(projected_regions), region_state,
                  C.sizeof(region_state)) != 1:
            raise RuntimeError("multiple-region native callback did not run")
        start = 4 + meta_regions[12]
        result = bytes(region_state[start + i] & 255 for i in range(16))
        if (region_state[0], region_state[total + 9], region_state[total + 330], result) != (
                16, 1, 0, b"CD" + bytes(6) + struct.pack("<Q", 42)):
            raise RuntimeError(f"multiple-region callback differed: "
                               f"{(region_state[0], region_state[total + 9], region_state[total + 330], result)}")
        short = state_for(projected, meta)
        if invoke(packed, len(projected), short, C.sizeof(short) - 8) != 0:
            raise RuntimeError("short stream state was accepted")
        bad = state_for(projected, meta, bad_tick=True)
        if invoke(packed, len(projected), bad, C.sizeof(bad)) != 1 or bad[meta[10] + 330] == 0:
            raise RuntimeError("wrong stream scalar argument was not refused")
        source = next(text for name, text in edge_programs() if name == "bind_many_params")
        raw = run(compiler, source)
        descriptor = run(validator, raw)
        wide_image = run(projector, descriptor + raw)
        wide_meta = struct.unpack_from("<14Q", descriptor, 8)
        wide_total = wide_meta[10]
        scalar = [struct.unpack("<Q", struct.pack("<d", 1.0))[0] if k % 3 == 0 else k
                  for k in range(150)]

        def wide_state(wrong=False):
            words = wide_total + 367 + 64 + len(scalar) - 12
            state = (U * words)()
            state[0:4] = (len(wide_image) - 32, wide_meta[11], 0, wide_total)
            state[wide_total + 6:wide_total + 9] = (6, wide_meta[7], 1)
            state[wide_total + 365] = (len(scalar) - 12) * 8
            first = wide_total + 367
            state[first + 3], state[first + 4] = len(scalar), 9
            state[first + 8:first + 20] = scalar[:12]
            state[first + 64:first + 64 + len(scalar) - 12] = scalar[12:]
            if wrong:
                state[first + 64 + 100 - 12] ^= 1
            return state

        wide_packed = C.create_string_buffer(wide_image)
        good = wide_state()
        if (invoke(wide_packed, len(wide_image), good, C.sizeof(good)) != 1 or
                (good[wide_total + 9], good[wide_total + 330]) != (1, 0)):
            raise RuntimeError("150-scalar callback differed")
        wrong = wide_state(True)
        if (invoke(wide_packed, len(wide_image), wrong, C.sizeof(wrong)) != 1 or
                wrong[wide_total + 330] == 0):
            raise RuntimeError("wide scalar mismatch was not refused")
        def nan_case(argument, mismatch):
            source = ("(module nan_callback (profile sh2) (entry main) (fuel 1000) "
                      "(effects platform) (input 8) (output 8) "
                      "(bind h (class sink) (params (x f64))) "
                      "(fn main (params) (locals) (returns u64) "
                      f"(block (host h {argument}) (return (u64 0)))))").encode()
            raw = run(compiler, source)
            descriptor = run(validator, raw)
            image = run(projector, descriptor + raw)
            info = struct.unpack_from("<14Q", descriptor, 8)
            total = info[10]
            state = (U * (total + 367 + 64 + 4))()
            state[0:4] = (len(image) - 32, info[11], 0, total)
            state[total + 6:total + 9] = (6, info[7], 1)
            state[total + 365] = 32
            first = total + 367
            state[first + 3], state[first + 4] = 1, (1 << 63) | 1
            state[first + 8] = 0x7ff8000000000000
            state[first + 64] = 1
            packed = C.create_string_buffer(image)
            if (invoke(packed, len(image), state, C.sizeof(state)) != 1 or
                    state[total + 9] != 1 or bool(state[total + 330]) != mismatch):
                raise RuntimeError("NaN scalar matching differs")

        nan_case("(fsqrt (f64 -1.0))", False)
        nan_case("(f64 1.0)", True)
        print(f"RESULT PASS native stream callbacks on {sys.platform}: 920 calls, 9600-byte read/write, 150 scalars, NaN matching and refusals")
    finally:
        executable.close()


if __name__ == "__main__":
    main()
