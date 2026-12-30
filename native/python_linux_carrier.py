"""Run validated, projected Mosaic bodies in a Linux Python host without GCC.

The body uses the same Win64 host-call convention on both native systems. The tracked
System V thunk bytes preserve its nonvolatile registers around Python callbacks.
"""
from __future__ import annotations

import ctypes as C
import hashlib
import json
import os
import struct
import sys
from pathlib import Path

from python_carrier import GUARD, Platform, c_bytes, jobs_of


class Image:
    def __init__(self, data: bytes):
        libc = C.CDLL(None, use_errno=True)
        libc.mmap.argtypes = [C.c_void_p, C.c_size_t, C.c_int, C.c_int, C.c_int, C.c_long]
        libc.mmap.restype = C.c_void_p
        libc.mprotect.argtypes = [C.c_void_p, C.c_size_t, C.c_int]
        libc.mprotect.restype = C.c_int
        libc.munmap.argtypes = [C.c_void_p, C.c_size_t]
        libc.munmap.restype = C.c_int
        self.libc = libc
        self.size = len(data)
        self.address = libc.mmap(None, self.size, 3, 0x22, -1, 0)
        if self.address == C.c_void_p(-1).value:
            raise OSError(C.get_errno(), "mmap")
        C.memmove(self.address, data, self.size)
        if libc.mprotect(self.address, self.size, 5):
            raise OSError(C.get_errno(), "mprotect")

    def close(self):
        if self.address:
            self.libc.munmap(self.address, self.size)
            self.address = None


def bridge_bytes():
    text = (Path(__file__).parent / "mosaic-bridge-bytes.h").read_text(encoding="ascii")
    other = text.split("#else", 1)[1].split("#endif", 1)[0]
    import re
    return bytes(int(x, 16) for x in re.findall(r"0x([0-9a-fA-F]{2})", other.split("{", 1)[1].split("}", 1)[0]))


def thunks_for(platform):
    common = c_bytes("carrier-thunk-sysv-bytes.h")
    callback_type = C.CFUNCTYPE(None, C.c_uint32, C.POINTER(C.c_uint64), C.POINTER(C.c_uint64))
    def invoke(index, regs, stack):
        try:
            platform.call(index, regs, stack)
        except BaseException as error:
            platform.error = error
            regs[8] = regs[9] = 0
    callback = callback_type(invoke)
    address = C.cast(callback, C.c_void_p).value
    call_at = common.index(b"\xe8\x00\x00\x00\x00")
    common = common[:call_at] + b"\x48\xb8" + struct.pack("<Q", address) + b"\xff\xd0" + common[call_at + 5:]
    code = bytearray(320 * 16 + len(common))
    common_at = 320 * 16
    for k in range(320):
        at = k * 16
        code[at:at + 16] = (b"\xb8" + struct.pack("<I", k) + b"\xe9" +
                            struct.pack("<i", common_at - (at + 10)) + b"\x90" * 6)
    code[common_at:] = common
    return Image(bytes(code)), callback


def run_job(job, bridge):
    path = str(job["path"])
    if len(path) >= 3 and path[1:3] == ":/":
        path = "/mnt/" + path[0].lower() + path[2:]
    image = Image(Path(path).read_bytes())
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
            data = "" if halt else ("over" if value > output else
                                  bytes(cells[given + i] & 255 for i in range(value)).hex())
            frames.append([halt, str(left.value), data])
        arenas = [hashlib.sha256(C.string_at(C.addressof(cells) + at, n)).hexdigest()
                  for at, n, _ in job["arenas"]]
        problems = platform.problems + int(cells[total] != GUARD)
        if job["host_cell"] >= 0 and cells[job["host_cell"]] != (C.addressof(table) if table is not None else 0):
            problems += 1
        return {"id": job["id"], "log": platform.log, "frames": frames, "calls": platform.calls,
                "log_sha256": platform.log_sha.hexdigest(), "arenas": arenas, "problems": problems}
    finally:
        if thunk_image: thunk_image.close()
        image.close()


def main():
    if os.name != "posix" or len(sys.argv) != 3:
        raise SystemExit("usage on Linux: python_linux_carrier.py jobs.txt native.jsonl")
    bridge_image = Image(bridge_bytes())
    bridge_type = C.CFUNCTYPE(C.c_uint64, C.c_void_p, C.POINTER(C.c_uint64), C.c_uint64, C.POINTER(C.c_uint64))
    bridge = bridge_type(bridge_image.address)
    try:
        with open(sys.argv[2], "w", encoding="ascii", newline="\n") as out:
            for job in jobs_of(Path(sys.argv[1])):
                out.write(json.dumps(run_job(job, bridge), separators=(",", ":")) + "\n")
    finally:
        bridge_image.close()


if __name__ == "__main__":
    main()
