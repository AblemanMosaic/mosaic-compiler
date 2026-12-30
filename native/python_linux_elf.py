"""Project a compiler-produced Linux ELF body into the GCC-free Python carrier.

The ELF envelope and body instruction stream are checked before mapping, including the
host-call and branch restrictions enforced by mosaic-loader.c.
"""
from __future__ import annotations

import ctypes as C
import hashlib
import json
import struct
import subprocess
import sys
from pathlib import Path

from python_carrier import GUARD, Platform, jobs_of
from python_linux_carrier import Image, bridge_bytes, thunks_for
from python_body_validator import verify_body
from mosaic_body_projector import read_list


def u32(data, at): return struct.unpack_from("<I", data, at)[0]
def s32(data, at): return struct.unpack_from("<i", data, at)[0]
def u64(data, at): return struct.unpack_from("<Q", data, at)[0]


def project_elf(raw):
    if len(raw) < 0x1000 or raw[:7] != b"\x7fELF\x02\x01\x01" or struct.unpack_from("<H", raw, 18)[0] != 62 or u64(raw, 32) != 64:
        raise ValueError("not a Mosaic Linux x64 ELF")
    offset, address, size, process_entry = u64(raw, 72), u64(raw, 80), u64(raw, 96), u64(raw, 24)
    if offset != 0 or size != len(raw) or not address + 0x1000 <= process_entry < address + size:
        raise ValueError("ELF program header differs")
    text = raw[0x1000:]
    start = process_entry - address - 0x1000
    if text[start] != 0xe9: raise ValueError("startup jump differs")
    first = start + 5
    startup_at = first + u32(text, start + 1)
    if (startup_at - first) % 24: raise ValueError("halt exits differ")
    stubs = (startup_at - first) // 24
    if stubs not in (32, 33): raise ValueError("halt exits differ")
    for k in range(stubs):
        stub = text[first + 24 * k:first + 24 * (k + 1)]
        if stub[:2] != b"\x48\xbf" or u64(stub, 2) != k or stub[10:20] != b"\x48\xb8\x3c" + bytes(7) or stub[-2:] != b"\x0f\x0b":
            raise ValueError("halt exit differs")
    entry_call = startup_at + 214
    body_start = startup_at + 376
    if text[entry_call:entry_call + 2] != b"\x49\xbe":
        if text[startup_at + 45:startup_at + 57] != b"\x48\xb8\x09" + bytes(7) + b"\x0f\x05":
            raise ValueError("large arena wrapper differs")
        entry_call += 16
        body_start += 16
    if text[entry_call:entry_call + 2] != b"\x49\xbe" or text[entry_call + 10] != 0xe8:
        raise ValueError("entry call differs")
    if text[body_start:body_start + 4] != b"\x55\x48\x89\xe5":
        raise ValueError("body start differs")
    marker = text.find(b"\x48\xb9", startup_at, entry_call)
    while marker >= 0 and text[marker + 10:marker + 14] != b"\xfc\xf3\x48\xab":
        marker = text.find(b"\x48\xb9", marker + 1, entry_call)
    if marker < 0: raise ValueError("cell count differs")
    total = u64(text, marker + 2)
    fuel = u64(text, entry_call + 2)
    main_at = entry_call + 15 + s32(text, entry_call + 11)
    output = u32(text, entry_call + 18)
    out_at = entry_call + 15 + 0x28
    if text[out_at:out_at + 3] != b"\x48\x8b\x90" or u32(text, out_at + 3) % 8:
        raise ValueError("input extent differs")
    given = u32(text, out_at + 3) // 8
    if text[main_at:main_at + 4] != b"\x55\x48\x89\xe5" or given + output > total:
        raise ValueError("entry function or extents differ")
    data_offset, host_cell, data, bindings = 0, -1, [], 0
    if text[-8:] == b"MOSAICN1":
        data_offset, list_at, list_size, host, count = struct.unpack_from("<QQQQQ", text, len(text) - 48)
        if not main_at < data_offset <= list_at or list_at + list_size + 48 != len(text) or count != total:
            raise ValueError("binding tail differs")
        host_cell = -1 if host == (1 << 64) - 1 else host
        if host_cell >= total: raise ValueError("host cell differs")
        listing = read_list(text[list_at:list_at + list_size])
        bindings = len(listing["bindings"])
        data = [data_offset + item["offset"] for item in listing["data"]]
        if (host_cell < 0) != (bindings == 0): raise ValueError("host binding list differs")
    verify_body(text, body_start, data_offset if data_offset else len(text),
                first, 24, stubs, main_at, host_cell, bindings, data)
    entry = (len(text) + 15) & ~15
    image = bytearray(entry + 32)
    image[:len(text)] = text
    image[:first] = b"\xcc" * first
    image[startup_at:body_start] = b"\xcc" * (body_start - startup_at)
    slot = total * 8
    for k in range(stubs):
        at = first + k * 24
        image[at:at + 21] = (b"\x49\xc7\x84\x24" + struct.pack("<II", slot + 8, k) +
                             b"\x49\x8b\xa4\x24" + struct.pack("<I", slot) + b"\xc3")
    image[first:first + 2] = b"\x0f\x0b"
    image[entry:entry + 21] = (b"\x55\x48\x8d\x44\x24\xf8\x49\x89\x84\x24" + struct.pack("<I", slot) +
                               b"\xe8" + struct.pack("<i", main_at - (entry + 19)) + b"\x5d\xc3")
    return bytes(image), {"entry": entry, "fuel": fuel, "input": given, "output": output,
                          "total": total, "host_cell": host_cell, "depth_cell": total - 1 if stubs == 33 else -1,
                          "data_offset": data_offset}


def run_job(job, elf, validator=None, projector=None, platform_type=Platform):
    projected, meta = project_elf(elf)
    if validator is not None:
        descriptor = subprocess.run([str(validator)], input=elf, capture_output=True,
                                    timeout=30, check=True).stdout
        if len(descriptor) != 120 or descriptor[:8] != b"\x01" + bytes(7):
            raise ValueError("Tessera validator refused an ELF accepted by Python")
        fields = struct.unpack_from("<14Q", descriptor, 8)
        if (fields[0], fields[10:]) != (4096, (meta["total"], meta["fuel"], meta["input"], meta["output"])):
            raise ValueError("Tessera ELF run descriptor differs")
        tessera_image = subprocess.run([str(projector)], input=descriptor + elf,
                                       capture_output=True, timeout=30, check=True).stdout
        if tessera_image != projected:
            raise ValueError("Tessera ELF projection differs")
        projected = tessera_image
    for field in ("fuel", "input", "output", "total", "host_cell"):
        if job[field] != meta[field]: raise ValueError(field + " differs from PE job")
    job = {**job, "data_offset": meta["data_offset"]}
    image = Image(projected)
    bridge_image = Image(bridge_bytes())
    bridge_type = C.CFUNCTYPE(C.c_uint64, C.c_void_p, C.POINTER(C.c_uint64), C.c_uint64, C.POINTER(C.c_uint64))
    bridge = bridge_type(bridge_image.address)
    cells = (C.c_uint64 * (meta["total"] + 3))()
    cells[meta["total"] + 2] = GUARD
    platform = platform_type(job, image, cells)
    thunk_image = callback = table = None
    if meta["host_cell"] >= 0 and job["table"] != "none":
        thunk_image, callback = thunks_for(platform)
        table = (C.c_uint64 * 320)(*(thunk_image.address + k * 16 for k in range(320)))
        if job["table"] != "full": table[int(job["table"])] = 0
        cells[meta["host_cell"]] = C.addressof(table)
    frames = []
    try:
        for frame in job["frames"]:
            raw = bytes.fromhex(frame) if frame != "-" else b""
            if len(raw) > meta["input"]:
                frames.append([2, str(meta["fuel"]), ""])
                continue
            for i, byte in enumerate(raw): cells[i] = byte
            if meta["host_cell"] >= 0:
                cells[meta["host_cell"]] = C.addressof(table) if table is not None else 0
            if meta["depth_cell"] >= 0: cells[meta["depth_cell"]] = 0
            cells[meta["total"] + 1] = 0
            left = C.c_uint64(meta["fuel"])
            value = bridge(image.address + meta["entry"], cells, len(raw), C.byref(left))
            if platform.error is not None: raise RuntimeError("host callback failed") from platform.error
            signed = C.c_int64(value).value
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
        return {"id": job["id"], "log": platform.log, "frames": frames, "calls": platform.calls,
                "log_sha256": platform.log_sha.hexdigest(), "arenas": arenas, "problems": problems}
    finally:
        if thunk_image: thunk_image.close()
        bridge_image.close()
        image.close()


if __name__ == "__main__":
    if len(sys.argv) == 3:
        validator = projector = None
        jobs_path, result_path = sys.argv[1:]
    elif len(sys.argv) == 6 and sys.argv[1] == "--tessera":
        validator, projector = (Path(arg).resolve() for arg in sys.argv[2:4])
        jobs_path, result_path = sys.argv[4:]
    else:
        raise SystemExit("usage: python_linux_elf.py [--tessera VALIDATOR PROJECTOR] JOBS.TXT RESULT.JSONL")
    with open(result_path, "w", encoding="ascii", newline="\n") as out:
        for job in jobs_of(Path(jobs_path)):
            elf = Path(str(job["path"]).removesuffix(".image") + ".elf")
            out.write(json.dumps(run_job(job, elf.read_bytes(), validator, projector), separators=(",", ":")) + "\n")
