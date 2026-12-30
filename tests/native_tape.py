"""Pack independent WebAssembly callback traces for the Tessera carrier."""
from __future__ import annotations

import struct


def pack_frame(job, trace):
    records = []
    payload = bytearray()
    if len(trace) > 1024:
        raise RuntimeError("callback frame exceeds the indexed tape bound")
    for entry in trace:
        index, scalar, read_hex, write_hex, result_bits = entry
        if index >= len(job["binds"]):
            raise RuntimeError("WebAssembly binding index differs")
        name, source, params, result_kind, reads, offset, length, writes = job["binds"][index]
        params = "" if params == "-" else params
        if len(scalar) != len(params) or len(scalar) > 256:
            raise RuntimeError(f"WebAssembly scalar count differs: {name}")
        words = [0] * 64
        words[0] = index
        words[1] = int(result_bits)
        words[2] = int(result_kind == "f")
        words[3] = len(params)
        words[4] = sum(1 << k for k, kind in enumerate(params[:4]) if kind == "f")
        words[5] = int(reads >= 0)
        words[6] = int(bool(source) and writes >= 0)
        for k, bits in enumerate(scalar[:12]):
            words[8 + k] = int(bits)
        words[7] = len(payload)
        nan_mask = bytearray(32)
        for k, (kind, bits) in enumerate(zip(params, scalar)):
            raw = int(bits)
            if kind == "f" and raw & 0x7ff0000000000000 == 0x7ff0000000000000 and \
                    raw & 0x000fffffffffffff:
                nan_mask[k // 8] |= 1 << (k % 8)
        if any(nan_mask):
            words[4] |= 1 << 63
            payload.extend(nan_mask)
        for bits in scalar[12:]:
            payload.extend(struct.pack("<Q", int(bits)))
        at = len(params)
        if reads >= 0:
            if read_hex is None:
                raise RuntimeError(f"WebAssembly read missing: {name}")
            data = bytes.fromhex(read_hex)
            if len(data) != length:
                raise RuntimeError(f"WebAssembly read extent differs: {name}")
            words[20:25] = [at, reads, job["data_offset"] + offset if reads else offset,
                            length, len(payload)]
            payload.extend(data)
            at += 2
        elif read_hex is not None:
            raise RuntimeError(f"unexpected WebAssembly read: {name}")
        if source and writes >= 0:
            arena_at, capacity, _ = job["arenas"][writes]
            data = bytes.fromhex(write_hex) if write_hex is not None else b""
            if len(data) > capacity:
                raise RuntimeError(f"WebAssembly write extent differs: {name}")
            words[40:46] = [at, arena_at, capacity, len(data), len(payload), 0]
            payload.extend(data)
        elif write_hex is not None:
            raise RuntimeError(f"unexpected WebAssembly write: {name}")
        records.append(struct.pack("<64Q", *words))
    if len(payload) > 1000000:
        raise RuntimeError("WebAssembly callback payload exceeds the indexed tape bound")
    return records, bytes(payload)
