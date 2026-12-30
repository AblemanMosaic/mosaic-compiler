"""Exercise the Windows native-call shim on validated Tessera bodies, without C."""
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


def shim_bytes(work: Path) -> bytes:
    work.mkdir(parents=True, exist_ok=True)
    obj = work / "native-exec-win64.o"
    blob = work / "native-exec-win64.bin"
    subprocess.run(["as", "--64", str(ROOT / "native/native-exec-win64.S"),
                    "-o", str(obj)], check=True)
    relocations = subprocess.run(["objdump", "-r", str(obj)], capture_output=True,
                                 text=True, check=True).stdout
    if "RELOCATION RECORDS" in relocations:
        raise RuntimeError("native execution shim needs a relocation")
    subprocess.run(["objcopy", "-O", "binary", "-j", ".text", str(obj), str(blob)],
                   check=True)
    return blob.read_bytes()


class Executable:
    def __init__(self, code: bytes):
        kernel = C.WinDLL("kernel32", use_last_error=True)
        kernel.VirtualAlloc.argtypes = [P, C.c_size_t, C.c_ulong, C.c_ulong]
        kernel.VirtualAlloc.restype = P
        kernel.VirtualProtect.argtypes = [P, C.c_size_t, C.c_ulong, C.POINTER(C.c_ulong)]
        kernel.VirtualProtect.restype = C.c_int
        kernel.VirtualFree.argtypes = [P, C.c_size_t, C.c_ulong]
        kernel.VirtualFree.restype = C.c_int
        self.kernel, self.size = kernel, len(code)
        self.address = kernel.VirtualAlloc(None, self.size, 0x3000, 4)
        if not self.address:
            raise OSError(C.get_last_error(), "VirtualAlloc")
        C.memmove(self.address, code, self.size)
        previous = C.c_ulong()
        if not kernel.VirtualProtect(self.address, self.size, 0x20, C.byref(previous)):
            raise OSError(C.get_last_error(), "VirtualProtect")
        self.ops = (P * 3)(*(C.cast(getattr(kernel, name), P).value for name in
                              ("VirtualAlloc", "VirtualProtect", "VirtualFree")))

    def close(self):
        if self.address:
            self.kernel.VirtualFree(self.address, 0, 0x8000)
            self.address = None


def main() -> None:
    if sys.platform != "win32" or len(sys.argv) != 4:
        raise SystemExit("usage on Windows: native_exec_win64_proto.py COMPILER VALIDATOR PROJECTOR")
    compiler, validator, projector = (Path(arg).resolve() for arg in sys.argv[1:])
    executable = Executable(shim_bytes(ROOT / "build/native-exec-win64-proto"))
    bridge = C.WINFUNCTYPE(U, P, U, P, U, P)(executable.address)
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
            if bridge(packed, len(projected), state, C.sizeof(state), executable.ops) != 1:
                raise RuntimeError(f"{name}: native call refused")
            halt, result_len = state[2], state[0]
            result = (bytes(state[4 + input_cells + i] & 255 for i in range(result_len))
                      if halt == 0 and result_len <= output_cells else b"")
            if (halt, result) != (want_halt, want_output) or state[1] > fuel:
                raise RuntimeError(f"{name}: {(halt, result, state[1])} differs")
            state[0] = len(projected)
            if bridge(packed, len(projected), state, C.sizeof(state), executable.ops) != 0:
                raise RuntimeError(f"{name}: out-of-range entry was accepted")
            state[0] = (1 << 64) - 16
            if bridge(packed, len(projected), state, C.sizeof(state), executable.ops) != 0:
                raise RuntimeError(f"{name}: wrapped entry was accepted")
            state[0] = len(projected) - 32
            if bridge(packed, len(projected), state, 24, executable.ops) != 0:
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
        if bridge(packed, len(projected), state, C.sizeof(state), executable.ops) != 1:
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
        if bridge(packed, len(projected), state, C.sizeof(state), executable.ops) != 1:
            raise RuntimeError("callback tape body did not run")
        output = bytes(state[4 + input_cells + i] & 255 for i in range(16))
        if (state[0], state[total + 9], output, state[total + 13], state[total + 14]) != (
                16, 2, struct.pack("<QQ", 0x11223344, 0x55667788), 7, 9):
            raise RuntimeError("callback tape result or arguments differ")
        state[0] = len(projected) - 32
        if bridge(packed, len(projected), state, C.sizeof(state) - 8, executable.ops) != 0:
            raise RuntimeError("short callback tape was accepted")
        short_tape = (U * (total + 13))()
        short_tape[0], short_tape[1], short_tape[2], short_tape[3] = len(projected) - 32, fuel, 0, total
        short_tape[total + 6], short_tape[total + 7], short_tape[total + 8] = 2, meta[7], 1
        short_tape[total + 11] = 0x11223344
        if bridge(packed, len(projected), short_tape, C.sizeof(short_tape), executable.ops) != 1:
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
        if bridge(packed, len(projected), state, C.sizeof(state), executable.ops) != 1:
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
        if bridge(packed, len(projected), state, C.sizeof(state), executable.ops) != 1:
            raise RuntimeError("region callback did not run")
        output = bytes(state[4 + input_cells + i] & 255 for i in range(2))
        if (state[0], state[total + 9], state[total + 13], output) != (2, 2, 0, b"AB"):
            raise RuntimeError("region callback did not write synchronously")
        state[0] = len(projected) - 32
        if bridge(packed, len(projected), state, C.sizeof(state) - 8, executable.ops) != 0:
            raise RuntimeError("short region tape was accepted")
        state[total + 11] = 25
        if bridge(packed, len(projected), state, C.sizeof(state), executable.ops) != 1:
            raise RuntimeError("wrong-region body did not return")
        if state[total + 13] != 2:
            raise RuntimeError("wrong region was not counted")
        print("RESULT PASS Windows native shim: bodies, refusals and four callback modes")
    finally:
        executable.close()


if __name__ == "__main__":
    main()
