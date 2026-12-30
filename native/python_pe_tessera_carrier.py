"""Run compiler-built PE bodies after Tessera validates and projects them.

Python still maps executable memory, supplies the ABI bridge and services host
callbacks. The executed image bytes are the Tessera projector's output; the
retained Python projector and job metadata are independent comparisons.
"""
from __future__ import annotations

import ctypes as C
import hashlib
import json
import struct
import subprocess
import sys
from pathlib import Path

from python_carrier import GUARD, Image, Platform, c_bytes, jobs_of, thunks_for

U = C.c_uint64
P = C.c_void_p


def validated_image(raw: bytes, validator: Path, projector: Path):
    descriptor = subprocess.run([str(validator)], input=raw, capture_output=True,
                                timeout=30, check=True).stdout
    if len(descriptor) != 120 or descriptor[:8] != b"\x01" + bytes(7):
        raise ValueError("Tessera validator refused a compiler-built PE")
    fields = struct.unpack_from("<14Q", descriptor, 8)
    base, body, end, first, stub, stubs, entry, host, binds, data_count, cells, fuel, given, output = fields
    if base >= len(raw) or stub != 27 or stubs not in (32, 33):
        raise ValueError("Tessera PE descriptor differs")
    projected = subprocess.run([str(projector)], input=descriptor + raw,
                               capture_output=True, timeout=30, check=True).stdout
    pe = struct.unpack_from("<I", raw, 0x3c)[0]
    section = pe + 24 + struct.unpack_from("<H", raw, pe + 20)[0] + 40
    text_size = struct.unpack_from("<I", raw, section + 8)[0]
    if base != struct.unpack_from("<I", raw, section + 20)[0]:
        raise ValueError("Tessera PE text base differs")
    image_entry = (text_size + 15) & ~15
    if len(projected) != image_entry + 32 or entry >= end or body > entry:
        raise ValueError("Tessera PE image extent differs")
    return projected, {"entry": image_entry, "fuel": fuel, "input": given,
                       "output": output, "total": cells,
                       "host_cell": -1 if host == (1 << 64) - 1 else host,
                       "depth_cell": cells - 1 if stubs == 33 else -1,
                       "data_offset": end if raw[base + text_size - 8:base + text_size] == b"MOSAICN1" else 0}


def run_job(job, raw: bytes, bridge, validator: Path, projector: Path,
            platform_type=Platform):
    projected, meta = validated_image(raw, validator, projector)
    for field in ("fuel", "input", "output", "total", "host_cell"):
        if job[field] != meta[field]:
            raise ValueError(field + " differs from PE job")
    job = {**job, "data_offset": meta["data_offset"]}
    image = Image(projected)
    cells = (U * (meta["total"] + 3))()
    cells[meta["total"] + 2] = GUARD
    platform = platform_type(job, image, cells)
    thunk_image = callback = table = None
    if meta["host_cell"] >= 0 and job["table"] != "none":
        thunk_image, callback = thunks_for(platform)
        table = (U * 320)(*(thunk_image.address + k * 16 for k in range(320)))
        if job["table"] != "full":
            table[int(job["table"])] = 0
        cells[meta["host_cell"]] = C.addressof(table)
    frames = []
    try:
        for frame in job["frames"]:
            data = bytes.fromhex(frame) if frame != "-" else b""
            if len(data) > meta["input"]:
                frames.append([2, str(meta["fuel"]), ""])
                continue
            for i, byte in enumerate(data):
                cells[i] = byte
            if meta["host_cell"] >= 0:
                cells[meta["host_cell"]] = C.addressof(table) if table is not None else 0
            if meta["depth_cell"] >= 0:
                cells[meta["depth_cell"]] = 0
            cells[meta["total"] + 1] = 0
            left = U(meta["fuel"])
            value = bridge(image.address + meta["entry"], cells, len(data), C.byref(left))
            if platform.error is not None:
                raise RuntimeError("host callback failed") from platform.error
            signed = C.c_int64(value).value
            # Preserve the qualification carrier's signed result convention for
            # a returned value in -31..-1, after the projected exit's halt cell.
            halt = cells[meta["total"] + 1] or (-signed if -31 <= signed < 0 else 0)
            if halt:
                result = ""
            elif value > meta["output"]:
                result = "over"
            else:
                result = bytes(cells[meta["input"] + i] & 255 for i in range(value)).hex()
            frames.append([halt, str(left.value), result])
            if hasattr(platform, "end_frame"):
                platform.end_frame()
        arenas = [hashlib.sha256(C.string_at(C.addressof(cells) + at, n)).hexdigest()
                  for at, n, _ in job["arenas"]]
        problems = platform.problems + int(cells[meta["total"] + 2] != GUARD)
        return {"id": job["id"], "log": platform.log, "frames": frames,
                "calls": platform.calls, "log_sha256": platform.log_sha.hexdigest(),
                "arenas": arenas, "problems": problems}
    finally:
        if thunk_image:
            thunk_image.close()
        image.close()


def main():
    if len(sys.argv) != 5:
        raise SystemExit("usage: python_pe_tessera_carrier.py VALIDATOR PROJECTOR JOBS.TXT RESULT.JSONL")
    validator, projector = (Path(arg).resolve() for arg in sys.argv[1:3])
    bridge_image = Image(c_bytes("mosaic-bridge-bytes.h", windows=True))
    bridge_type = C.WINFUNCTYPE(U, P, C.POINTER(U), U, C.POINTER(U))
    bridge = bridge_type(bridge_image.address)
    try:
        with open(sys.argv[4], "w", encoding="ascii", newline="\n") as out:
            for job in jobs_of(Path(sys.argv[3])):
                pe = job["path"].with_suffix(".exe")
                out.write(json.dumps(run_job(job, pe.read_bytes(), bridge, validator, projector),
                                     separators=(",", ":")) + "\n")
    finally:
        bridge_image.close()


if __name__ == "__main__":
    main()
