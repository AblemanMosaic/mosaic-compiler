"""CANDIDATE (compiler r005): a copy of the game's arena-native/world-mosaic/sight_projector.py that
imports the candidate mosaic_body_projector.py beside it and takes a body with constant bytes or
platform bindings as that one does ("r005" below). Other programs give the same image as before.

Project the world-sight test module as mosaic_body_projector.project_win64_body projects a body,
for a module whose memory is too large for the compiler's stack wrapper.

The r002 compiler gives a module's cells a stack allocation when they are small and an mmap
(syscall 9) when they are large (world-geo and world-sight: about 24 MiB). The mmap wrapper is
0x13 bytes longer, so every wrapper offset mosaic_body_projector checks (and its USER_CODE and
WRAPPER_TAIL) moves by 0x13; the guard stubs (0x273 + 27 * code) and the user code itself are
unchanged. mosaic_body_projector is not edited: this file imports its constants and does the same
steps with the offsets moved by `delta`. With delta 0 it must give exactly the shared projector's
image (self_test() checks that on arena-walk.hlir and arena-bot-brain.hlir).

The image is called through the game's bridge like any projected body; the bridge sets r12 to the
cells (input, output, arenas), which the user code addresses exactly as in the PE.
"""
from __future__ import annotations

import os
import re
import struct
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import mosaic_body_projector as mbp  # noqa: E402

MMAP_DELTA = 0x13


def text_of(raw: bytes) -> tuple[bytes, int]:
    pe = struct.unpack_from("<I", raw, 0x3c)[0]
    if raw[:2] != b"MZ" or raw[pe:pe + 8] != b"PE\0\0\x64\x86\x02\0":
        raise ValueError("Unexpected Mosaic PE envelope")
    optional = pe + 24
    base = struct.unpack_from("<Q", raw, optional + 24)[0]
    sections = optional + struct.unpack_from("<H", raw, pe + 20)[0]
    name, length, rva, _, offset = struct.unpack_from("<8sIIII", raw, sections + 40)
    if name != b".text\0\0\0" or rva != 0x2000 or length > len(raw) - offset:
        raise ValueError("Unexpected Mosaic PE text section")
    return raw[offset:offset + length], base + rva


def wrapper_delta(text: bytes, bounds: tuple[int, int, int]) -> int:
    fuel, capacity, result = bounds
    for delta in (0, MMAP_DELTA):
        if (text[0x62d + delta:0x637 + delta] == b"\x48\xba" + struct.pack("<Q", capacity + 1)
                and text[0x6ac + delta:0x6b7 + delta] == b"\x49\xbe" + struct.pack("<Q", fuel) + b"\xe8"
                and text[0x6bb + delta:0x6c2 + delta] == b"\x48\x81\xf8" + struct.pack("<I", result)
                and text[0x6e3 + delta:0x6ea + delta] == b"\x48\x8b\x90" + struct.pack("<I", capacity * 8)
                and text[mbp.WRAPPER_TAIL + delta] == 0xE9):
            return delta
    raise ValueError("Mosaic PE wrapper differs")


def project(program: Path, raw: bytes, bounds: tuple[int, int, int]) -> tuple[bytes, dict]:
    fuel, capacity, result = bounds
    text, address = text_of(raw)
    length = len(text)
    delta = wrapper_delta(text, bounds)
    if delta == MMAP_DELTA:
        # the part that differs: mmap(0, cells, 3, 0x22, -1, 0) in place of the stack probe
        if b"\x48\xc7\xc0\x09\x00\x00\x00" not in text[0x5e0:0x640] and b"\x48\xb8\x09\0\0\0\0\0\0\0" not in text[0x5e0:0x640]:
            raise ValueError("Mosaic PE mmap wrapper not found")
    user = mbp.USER_CODE + delta
    pack64 = lambda value: struct.pack("<Q", value)
    main = 0x6bb + delta + struct.unpack_from("<i", text, 0x6b7 + delta)[0]
    if text[user:user + 4] != mbp.PROLOGUE or text[main:main + 4] != mbp.PROLOGUE:
        raise ValueError("Mosaic PE user code does not start where expected")
    tail = mbp.read_tail(text)                         # r005
    end = tail["code_end"] if tail else length
    forms = mbp.HostForms(tail)
    if not user <= main < end or text[end - 5:end] != mbp.EPILOGUE:
        raise ValueError("Mosaic PE user code extent differs")
    byte_mode = os.environ.get("MOSAIC_BYTE_PROJECTOR") == "1"
    if byte_mode:
        from byte_projector import inventory
        instructions, spare, forms.calls = inventory(text, user, end, main, tail, address)
    else:
        listing = subprocess.check_output(
        [os.environ.get("MOSAIC_OBJDUMP", "objdump"), "-dw", "-j", ".text", f"--start-address={address + user:#x}",
         f"--stop-address={address + end:#x}", str(program)], text=True)
        instructions: dict[int, tuple[bytes, str, str]] = {}
        position = user
        for line in listing.splitlines():
            row = re.match(r"^\s*([0-9a-f]+):\s+((?:[0-9a-f]{2}\s+)+)\s*(\S+)(?:\s+(.*))?$", line)
            if row is None:
                continue
            at, encoded, op, operands = row.groups()
            at, encoded, operands = int(at, 16) - address, bytes.fromhex(encoded), (operands or "").strip()
            if at != position or text[at:at + len(encoded)] != encoded:
                raise ValueError(f"Mosaic PE body disassembly is not contiguous at {at:#x}")
            forms.see(encoded)
            if ("%rip" in operands or op in mbp.FORBIDDEN or "*" in operands) and not forms.allows(at, encoded, op, operands):
                raise ValueError(f"Mosaic PE body is not closed at {at:#x}: {op} {operands}")
            instructions[at] = (encoded, op, operands)
            position += len(encoded)
        if position != end:
            raise ValueError("Mosaic PE body extent differs")
        everything = " ".join(operands for _, _, operands in instructions.values())
        spare = next((reg for reg, pattern in mbp.SPARE.items() if not re.search(pattern, everything)), None)
        if spare is None:
            raise ValueError("Mosaic PE body uses every spare register")
    functions = {main}
    for at, (encoded, op, operands) in instructions.items():
        if op.startswith("call") and "*" not in operands:
            if encoded[0] != 0xE8 or len(encoded) != 5:
                raise ValueError(f"Unexpected Mosaic PE call form at {at:#x}")
            target = at + 5 + struct.unpack_from("<i", encoded, 1)[0]
            if target not in instructions or text[target:target + 4] != mbp.PROLOGUE:
                raise ValueError(f"Mosaic PE call leaves the user code at {at:#x}")
            functions.add(target)
    entry = b"\x55" + mbp.SAVE[spare] + b"\xe8\0\0\0\0" + b"\x5d\xc3"
    call_at = 1 + len(mbp.SAVE[spare])
    shift = len(entry) - user
    image = bytearray(entry + text[user:end + (tail["data_bytes"] if tail else 0)])
    struct.pack_into("<i", image, call_at + 1, (main + shift) - (call_at + 5))
    stubs: dict[int, int] = {}
    for at, (encoded, op, operands) in instructions.items():
        if not op.startswith("j"):
            continue
        if not re.fullmatch(r"0x[0-9a-f]+", operands):
            raise ValueError("Unexpected indirect Mosaic PE branch")
        target = int(operands, 16) - address
        if target in instructions:
            continue
        code, residue = divmod(target - 0x273, 27)
        expected_stub = (b"\x48\xbf" + pack64(code) + b"\x48\xb8" + pack64(60)
                         + b"\xe8" + struct.pack("<i", -target - 25) + b"\x0f\x0b") if 1 <= code <= 31 else b""
        if (not expected_stub or residue or text[target:target + 27] != expected_stub
                or len(encoded) != 6 or encoded[0] != 0x0F or not 0x80 <= encoded[1] <= 0x8F):
            raise ValueError(f"Mosaic PE guard differs at {at:#x}")
        if code not in stubs:
            stubs[code] = len(image)
            image.extend(b"\x48\xc7\xc0" + struct.pack("<i", -code) + mbp.RESTORE[spare] + b"\x5d\xc3")
        struct.pack_into("<i", image, at + shift + 2, stubs[code] - (at + shift) - 6)
    return bytes(image), {"image_sha256": mbp.digest(bytes(image)), "image_bytes": len(image),
                          "wrapper_delta": delta, "functions": len(functions), "saved_stack_register": spare,
                          "guard_codes": sorted(stubs), "projector": "sight_projector (mosaic_body_projector.v1 steps)",
                          **mbp.native_evidence(tail, forms, shift)}

