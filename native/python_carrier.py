"""Run projected Win64 Mosaic bodies without a C compiler.

This accepts the same jobs file and writes the same JSONL shape as carrier.c. The projected
images have already passed the two projectors' instruction and branch checks in native_kit.
"""
from __future__ import annotations

import ctypes as C
import hashlib
import json
import os
import re
import struct
import sys
from pathlib import Path

MASK = (1 << 64) - 1
GUARD = 0x1122334455667788


def c_bytes(name: str, windows: bool = False) -> bytes:
    text = (Path(__file__).parent / name).read_text(encoding="ascii")
    if windows:
        text = text.split("#ifdef _WIN32", 1)[1].split("#else", 1)[0]
    body = text.split("{", 1)[1].split("}", 1)[0]
    return bytes(int(x, 16) for x in re.findall(r"0x([0-9a-fA-F]{2})", body))


class Image:
    def __init__(self, data: bytes):
        if os.name != "nt":
            raise RuntimeError("Win64 Python carrier currently requires Windows")
        kernel = C.WinDLL("kernel32", use_last_error=True)
        kernel.VirtualAlloc.argtypes = [C.c_void_p, C.c_size_t, C.c_ulong, C.c_ulong]
        kernel.VirtualAlloc.restype = C.c_void_p
        kernel.VirtualProtect.argtypes = [C.c_void_p, C.c_size_t, C.c_ulong, C.POINTER(C.c_ulong)]
        kernel.VirtualProtect.restype = C.c_int
        kernel.VirtualFree.argtypes = [C.c_void_p, C.c_size_t, C.c_ulong]
        kernel.VirtualFree.restype = C.c_int
        kernel.GetCurrentProcess.restype = C.c_void_p
        kernel.FlushInstructionCache.argtypes = [C.c_void_p, C.c_void_p, C.c_size_t]
        kernel.FlushInstructionCache.restype = C.c_int
        self.kernel = kernel
        self.size = len(data)
        self.address = kernel.VirtualAlloc(None, self.size, 0x3000, 4)
        if not self.address:
            raise OSError(C.get_last_error(), "VirtualAlloc")
        C.memmove(self.address, data, self.size)
        was = C.c_ulong()
        if not kernel.VirtualProtect(self.address, self.size, 0x20, C.byref(was)):
            raise OSError(C.get_last_error(), "VirtualProtect")
        kernel.FlushInstructionCache(kernel.GetCurrentProcess(), C.c_void_p(self.address), self.size)

    def close(self):
        if self.address:
            self.kernel.VirtualFree(self.address, 0, 0x8000)
            self.address = None


def jobs_of(path: Path):
    words = iter(path.read_text(encoding="ascii").split())
    def take(): return next(words)
    while True:
        try:
            mark = take()
        except StopIteration:
            return
        if mark != "job":
            raise ValueError("expected job")
        job = {"id": take(), "path": Path(take())}
        for field in ("fuel", "input", "output", "total", "host_cell", "data_offset", "seed", "max_log"):
            job[field] = int(take())
        job["table"] = take()
        if take() != "arenas": raise ValueError("expected arenas")
        job["arenas"] = [(int(take()), int(take()), take()) for _ in range(int(take()))]
        if take() != "binds": raise ValueError("expected binds")
        job["binds"] = [(take(), int(take()), take(), take(), int(take()), int(take()), int(take()), int(take()))
                        for _ in range(int(take()))]
        if take() != "frames": raise ValueError("expected frames")
        job["frames"] = [take() for _ in range(int(take()))]
        yield job


class Platform:
    def __init__(self, job, image, cells):
        self.job, self.image, self.cells = job, image, cells
        self.state = job["seed"]
        self.calls = self.problems = 0
        self.error = None
        self.log = []
        self.log_sha = hashlib.sha256()

    def next(self):
        self.state = (self.state * 6364136223846793005 + 1442695040888963407) & MASK
        return self.state >> 33

    def some_f64(self):
        return struct.unpack("<Q", struct.pack("<d", (self.next() - 1073741824.0) / 1024.0))[0]

    def fill(self, arena, at, n):
        _, size, types = arena
        if types == "*":
            for k in range(n): C.c_ubyte.from_address(at + k).value = self.next() & 255
            return
        for k in range((n + 7) // 8):
            kind = types[k % len(types)]
            if kind == "c": value = self.next() & 255
            elif kind == "w": value = self.next()
            elif kind == "b": value = self.next() & 1
            elif kind == "f": value = self.some_f64()
            else: value = ((self.next() << 33) ^ self.next()) & MASK
            C.memmove(at + 8 * k, struct.pack("<Q", value), min(8, n - 8 * k))

    @staticmethod
    def scalar(value, kind):
        if kind != "f": return str(value)
        return "nan" if (value & 0x7fffffffffffffff) > 0x7ff0000000000000 else f"{value:016x}"

    def call(self, index, regs, stack):
        if index >= len(self.job["binds"]):
            self.problems += 1
            return
        if C.cast(stack, C.c_void_p).value & 15:
            self.problems += 1
        name, source, params, result_kind, reads, offset, length, writes = self.job["binds"][index]
        params = "" if params == "-" else params
        def slot(k): return regs[k] if k < 4 else stack[k - 4]
        arguments = [self.scalar(regs[4 + k] if kind == "f" and k < 4 else slot(k), kind)
                     for k, kind in enumerate(params)]
        at = len(params)
        read = None
        if reads >= 0:
            want = (self.image.address + self.job["data_offset"] if reads else C.addressof(self.cells)) + offset
            pointer, n = slot(at), slot(at + 1)
            at += 2
            if pointer != want or n != length:
                self.problems += 1
                read = "BAD POINTER"
            else:
                read = hashlib.sha256(C.string_at(pointer, n)).hexdigest()
        value, written = 0, None
        if source:
            if writes >= 0:
                arena = self.job["arenas"][writes]
                expected = C.addressof(self.cells) + arena[0]
                pointer, n = slot(at), slot(at + 1)
                if pointer != expected or n != arena[1]:
                    self.problems += 1
                    pointer = 0
                if self.next() % 24 == 0:
                    value = arena[1] + 1 + self.next() % 9
                else:
                    value = self.next() % (arena[1] + 1)
                    if pointer: self.fill(arena, pointer, value)
                if pointer and value <= arena[1]: written = C.string_at(pointer, value).hex()
            elif result_kind == "f":
                r = self.next() & 7
                value = 0x7ff8000000000123 if r == 0 else (1 << 63 if r == 1 else
                        (struct.unpack("<Q", struct.pack("<d", 1e300))[0] if r == 2 else self.some_f64()))
            else:
                r = self.next() & 7
                value = 0 if r == 0 else (self.next() if r == 1 else MASK if r == 2 else self.next() & 63)
        entry = ["source" if source else "sink", name, arguments, read]
        if source: entry.extend((self.scalar(value, result_kind), written))
        raw = json.dumps(entry, separators=(",", ":"), ensure_ascii=True)
        self.log_sha.update((raw + "\n").encode("ascii"))
        if self.calls < self.job["max_log"]: self.log.append(entry)
        self.calls += 1
        regs[8] = value if result_kind == "u" else 0x5a5a5a5a5a5a5a5a
        regs[9] = value if result_kind == "f" else 0x5a5a5a5a5a5a5a5a


def thunks_for(platform):
    common = c_bytes("carrier-thunk-bytes.h")
    callback_type = C.WINFUNCTYPE(None, C.c_uint32, C.POINTER(C.c_uint64), C.POINTER(C.c_uint64))
    def invoke(index, regs, stack):
        try:
            platform.call(index, regs, stack)
        except BaseException as error:
            platform.error = error
            regs[8] = regs[9] = 0
    callback = callback_type(invoke)
    address = C.cast(callback, C.c_void_p).value
    common = common[:66] + b"\x48\xb8" + struct.pack("<Q", address) + b"\xff\xd0" + common[71:]
    bridge = c_bytes("mosaic-bridge-bytes.h", windows=True)
    code = bytearray(320 * 16 + len(common) + len(bridge))
    common_at = 320 * 16
    for k in range(320):
        at = k * 16
        code[at:at + 16] = (b"\xb8" + struct.pack("<I", k) + b"\xe9" +
                            struct.pack("<i", common_at - (at + 10)) + b"\x90" * 6)
    code[common_at:common_at + len(common)] = common
    code[common_at + len(common):] = bridge
    return Image(bytes(code)), callback


def run_job(job, bridge):
    image = Image(job["path"].read_bytes())
    total, given, output = job["total"], job["input"], job["output"]
    cells = (C.c_uint64 * (total + 1))()
    cells[total] = GUARD
    platform = Platform(job, image, cells)
    thunk_image = callback = table = None
    if job["host_cell"] >= 0 and job["table"] != "none":
        thunk_image, callback = thunks_for(platform)
        table = (C.c_uint64 * 320)(*(thunk_image.address + k * 16 for k in range(320)))
        if job["table"] != "full": table[int(job["table"])] = 0
        cells[job["host_cell"]] = C.addressof(table)
    frames = []
    try:
        for frame in job["frames"]:
            raw = bytes.fromhex(frame) if frame != "-" else b""
            if len(raw) > given: raise ValueError("input too long")
            for i, byte in enumerate(raw): cells[i] = byte
            left = C.c_uint64(job["fuel"])
            value = bridge(image.address, cells, len(raw), C.byref(left))
            if platform.error is not None: raise RuntimeError("host callback failed") from platform.error
            signed = C.c_int64(value).value
            halt = -signed if -31 <= signed < 0 else 0
            if halt:
                data = ""
            elif value > output:
                data = "over"
            else:
                data = bytes(cells[given + i] & 255 for i in range(value)).hex()
            frames.append([halt, str(left.value), data])
        arena_hashes = [hashlib.sha256(C.string_at(C.addressof(cells) + at, n)).hexdigest()
                        for at, n, _ in job["arenas"]]
        problems = platform.problems + int(cells[total] != GUARD)
        if job["host_cell"] >= 0 and cells[job["host_cell"]] != (C.addressof(table) if table is not None else 0):
            problems += 1
        return {"id": job["id"], "log": platform.log, "frames": frames, "calls": platform.calls,
                "log_sha256": platform.log_sha.hexdigest(), "arenas": arena_hashes,
                "problems": problems}
    finally:
        if thunk_image: thunk_image.close()
        image.close()


def main():
    if len(sys.argv) != 3:
        raise SystemExit("usage: python_carrier.py jobs.txt native.jsonl")
    bridge_image = Image(c_bytes("mosaic-bridge-bytes.h", windows=True))
    bridge_type = C.WINFUNCTYPE(C.c_uint64, C.c_void_p, C.POINTER(C.c_uint64), C.c_uint64, C.POINTER(C.c_uint64))
    bridge = bridge_type(bridge_image.address)
    try:
        with open(sys.argv[2], "w", encoding="ascii", newline="\n") as out:
            for job in jobs_of(Path(sys.argv[1])):
                out.write(json.dumps(run_job(job, bridge), separators=(",", ":")) + "\n")
    finally:
        bridge_image.close()


if __name__ == "__main__":
    main()
