"""Exercise the relocation-free Linux native-call shim on validated Tessera bodies.

This is an ABI development check. The final carrier must call the shim from a
compiler-emitted Tessera system binding, with callback routing added afterward.
"""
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


def shim_bytes(work: Path) -> tuple[bytes, int]:
    work.mkdir(parents=True, exist_ok=True)
    obj = work / "native-exec-linux.o"
    blob = work / "native-exec-linux.bin"
    subprocess.run(["as", "--64", str(ROOT / "native/native-exec-linux.S"),
                    "-o", str(obj)], check=True)
    relocations = subprocess.run(["readelf", "-r", str(obj)], capture_output=True,
                                 text=True, check=True).stdout
    if "There are no relocations" not in relocations:
        raise RuntimeError("native execution shim needs a relocation")
    symbols = subprocess.run(["nm", "-n", str(obj)], capture_output=True,
                             text=True, check=True).stdout
    offset = next(int(line.split()[0], 16) for line in symbols.splitlines()
                  if line.endswith(" mosaic_native_exec_linux_sysv"))
    subprocess.run(["objcopy", "-O", "binary", "-j", ".text", str(obj), str(blob)],
                   check=True)
    return blob.read_bytes(), offset


class Executable:
    def __init__(self, code: bytes):
        libc = C.CDLL(None, use_errno=True)
        libc.mmap.argtypes = [P, C.c_size_t, C.c_int, C.c_int, C.c_int, C.c_long]
        libc.mmap.restype = P
        libc.mprotect.argtypes = [P, C.c_size_t, C.c_int]
        libc.mprotect.restype = C.c_int
        libc.munmap.argtypes = [P, C.c_size_t]
        libc.munmap.restype = C.c_int
        self.libc, self.size = libc, len(code)
        self.address = libc.mmap(None, self.size, 3, 0x22, -1, 0)
        if self.address == P(-1).value:
            raise OSError(C.get_errno(), "mmap")
        C.memmove(self.address, code, self.size)
        if libc.mprotect(self.address, self.size, 5):
            raise OSError(C.get_errno(), "mprotect")

    def close(self):
        if self.address:
            self.libc.munmap(self.address, self.size)
            self.address = None


def main() -> None:
    if len(sys.argv) != 4:
        raise SystemExit("usage: native_exec_linux_proto.py LINUX_COMPILER VALIDATOR PROJECTOR")
    compiler, validator, projector = (Path(arg).resolve() for arg in sys.argv[1:])
    blob, entry = shim_bytes(ROOT / "build/native-exec-linux-proto")
    executable = Executable(blob)
    bridge = C.CFUNCTYPE(U, P, U, P, U)(executable.address + entry)
    try:
        for name, incoming, want_halt, want_output in (
                ("02_bytes.hlir", b"abcd", 0, b"dcba"),
                ("13_require.hlir", b"", 12, b"")):
            raw = run(compiler, (ROOT / "examples" / name).read_bytes())
            descriptor = run(validator, raw)
            if len(descriptor) != 120 or descriptor[:8] != b"\x01" + bytes(7):
                raise RuntimeError(f"{name}: Tessera validator refused")
            projected = run(projector, descriptor + raw)
            meta = struct.unpack_from("<14Q", descriptor, 8)
            total, fuel, input_cells, output_cells = meta[10:14]
            packed = C.create_string_buffer(projected)
            state = (U * (4 + total + 2))()
            state[0], state[1], state[2], state[3] = len(projected) - 32, fuel, len(incoming), total
            for i, byte in enumerate(incoming):
                state[4 + i] = byte
            if bridge(packed, len(projected), state, C.sizeof(state)) != 1:
                raise RuntimeError(f"{name}: native call refused")
            halt, result_len = state[2], state[0]
            result = (bytes(state[4 + input_cells + i] & 255 for i in range(result_len))
                      if halt == 0 and result_len <= output_cells else b"")
            if (halt, result) != (want_halt, want_output) or state[1] > fuel:
                raise RuntimeError(f"{name}: {(halt, result, state[1])} differs")
            state[0] = len(projected)
            if bridge(packed, len(projected), state, C.sizeof(state)) != 0:
                raise RuntimeError(f"{name}: out-of-range entry was accepted")
            state[0] = (1 << 64) - 16
            if bridge(packed, len(projected), state, C.sizeof(state)) != 0:
                raise RuntimeError(f"{name}: wrapped entry was accepted")
            state[0] = len(projected) - 32
            if bridge(packed, len(projected), state, 24) != 0:
                raise RuntimeError(f"{name}: short state was accepted")
            changed = bytearray(raw)
            changed[meta[0] + meta[1] + 4] = 0xf4
            if run(validator, changed) != b"\x00\x02":
                raise RuntimeError(f"{name}: altered body was accepted")
        raw = run(compiler, (ROOT / "tests/native_exec_callback_one.hlir").read_bytes())
        descriptor = run(validator, raw)
        if len(descriptor) != 120 or descriptor[0] != 1:
            raise RuntimeError("callback body was refused")
        projected = run(projector, descriptor + raw)
        meta = struct.unpack_from("<14Q", descriptor, 8)
        total, fuel, input_cells = meta[10], meta[11], meta[12]
        if meta[8] != 1 or meta[7] >= total:
            raise RuntimeError("callback descriptor lacks one host binding")
        packed = C.create_string_buffer(projected)
        state = (U * (total + 11))()
        state[0], state[1], state[2], state[3] = len(projected) - 32, fuel, 0, total
        state[total + 6], state[total + 7] = 1, meta[7]
        state[total + 8] = 0x11223344
        if bridge(packed, len(projected), state, C.sizeof(state)) != 1:
            raise RuntimeError("callback body did not run")
        output = bytes(state[4 + input_cells + i] & 255 for i in range(8))
        if (state[0], state[total + 9], output) != (8, 1, struct.pack("<Q", 0x11223344)):
            raise RuntimeError("callback result or call count differs")
        raw = run(compiler, (ROOT / "tests/native_exec_callback_tape.hlir").read_bytes())
        descriptor = run(validator, raw)
        if len(descriptor) != 120 or descriptor[0] != 1:
            raise RuntimeError("callback tape body was refused")
        projected = run(projector, descriptor + raw)
        meta = struct.unpack_from("<14Q", descriptor, 8)
        total, fuel, input_cells = meta[10], meta[11], meta[12]
        if meta[8] != 1 or meta[7] >= total:
            raise RuntimeError("callback tape descriptor lacks one host binding")
        packed = C.create_string_buffer(projected)
        state = (U * (total + 15))()
        state[0], state[1], state[2], state[3] = len(projected) - 32, fuel, 0, total
        state[total + 6], state[total + 7], state[total + 8] = 2, meta[7], 2
        state[total + 11], state[total + 12] = 0x11223344, 0x55667788
        if bridge(packed, len(projected), state, C.sizeof(state)) != 1:
            raise RuntimeError("callback tape body did not run")
        output = bytes(state[4 + input_cells + i] & 255 for i in range(16))
        if (state[0], state[total + 9], output, state[total + 13], state[total + 14]) != (
                16, 2, struct.pack("<QQ", 0x11223344, 0x55667788), 7, 9):
            raise RuntimeError("callback tape result or arguments differ")
        state[0] = len(projected) - 32
        if bridge(packed, len(projected), state, C.sizeof(state) - 8) != 0:
            raise RuntimeError("short callback tape was accepted")
        short_tape = (U * (total + 13))()
        short_tape[0], short_tape[1], short_tape[2], short_tape[3] = len(projected) - 32, fuel, 0, total
        short_tape[total + 6], short_tape[total + 7], short_tape[total + 8] = 2, meta[7], 1
        short_tape[total + 11] = 0x11223344
        if bridge(packed, len(projected), short_tape, C.sizeof(short_tape)) != 1:
            raise RuntimeError("bounded callback tape did not run")
        if short_tape[total + 9] != 2:
            raise RuntimeError("callback tape overrun was not counted")
        raw = run(compiler, (ROOT / "tests/native_exec_callback_multi.hlir").read_bytes())
        descriptor = run(validator, raw)
        if len(descriptor) != 120 or descriptor[0] != 1:
            raise RuntimeError("multi-binding body was refused")
        projected = run(projector, descriptor + raw)
        meta = struct.unpack_from("<14Q", descriptor, 8)
        total, fuel, input_cells = meta[10], meta[11], meta[12]
        if meta[8] != 2 or meta[7] >= total:
            raise RuntimeError("multi-binding descriptor differs")
        packed = C.create_string_buffer(projected)
        state = (U * (total + 336))()
        state[0], state[1], state[2], state[3] = len(projected) - 32, fuel, 0, total
        state[total + 6], state[total + 7], state[total + 8] = 3, meta[7], 2
        state[total + 330], state[total + 331] = 0x11223344, 0x55667788
        if bridge(packed, len(projected), state, C.sizeof(state)) != 1:
            raise RuntimeError("multi-binding body did not run")
        output = bytes(state[4 + input_cells + i] & 255 for i in range(16))
        if (state[0], state[total + 9], output, state[total + 332], state[total + 333]) != (
                16, 2, struct.pack("<QQ", 0x11223344, 0x55667788), 1, 0):
            raise RuntimeError("multi-binding calls or responses differ")
        raw = run(compiler, (ROOT / "tests/native_exec_callback_region.hlir").read_bytes())
        descriptor = run(validator, raw)
        if len(descriptor) != 120 or descriptor[0] != 1:
            raise RuntimeError("region callback body was refused")
        projected = run(projector, descriptor + raw)
        meta = struct.unpack_from("<14Q", descriptor, 8)
        total, fuel, input_cells = meta[10], meta[11], meta[12]
        if meta[8] != 1 or meta[7] >= total:
            raise RuntimeError("region callback descriptor differs")
        packed = C.create_string_buffer(projected)
        state = (U * (total + 34))()
        state[0], state[1], state[2], state[3] = len(projected) - 32, fuel, 0, total
        state[total + 6], state[total + 7], state[total + 8] = 4, meta[7], 2
        state[total + 11], state[total + 12] = 24, 4
        state[total + 14], state[total + 15], state[total + 16] = 1, 1, ord("A")
        state[total + 24], state[total + 25], state[total + 26] = 1, 1, ord("B")
        if bridge(packed, len(projected), state, C.sizeof(state)) != 1:
            raise RuntimeError("region callback did not run")
        output = bytes(state[4 + input_cells + i] & 255 for i in range(2))
        if (state[0], state[total + 9], state[total + 13], output) != (2, 2, 0, b"AB"):
            raise RuntimeError("region callback did not write synchronously")
        state[0] = len(projected) - 32
        if bridge(packed, len(projected), state, C.sizeof(state) - 8) != 0:
            raise RuntimeError("short region tape was accepted")
        state[total + 11] = 25
        if bridge(packed, len(projected), state, C.sizeof(state)) != 1:
            raise RuntimeError("wrong-region body did not return")
        if state[total + 13] != 2:
            raise RuntimeError("wrong region was not counted")
        print("RESULT PASS Linux native shim: bodies, refusals and four callback modes")
    finally:
        executable.close()


if __name__ == "__main__":
    main()
