"""CANDIDATE (compiler r005): a copy of the game's windows/mosaic_body_projector.py, extended to
take a body with constant bytes (`data`) and platform bindings (`bind`, `host`). For a program
without them the image is the game projector's, byte for byte (qualify.py checks it). What was
added is marked "r005"; the game's file is not changed.

Project a Mosaic r025-family Win64 PE body that has helper functions.

`build_walk_kernels.project_win64_world` projects a body made of `main` alone and refuses
any `call`. This projector keeps every user function: the compiler lays them out one after
another from text offset 0x751, after its fixed process wrapper, and calls them with
relative `call`s, so the whole span is copied unchanged.

A runtime guard (a failed `require`, a loop bound or the fuel running out) jumps to an
exit stub in the wrapper. Inside a helper, returning from that helper would let `main`
carry on, so the stubs here abandon the whole body instead. A short entry sequence pushes
rbp (bridge.S does not save it), saves the stack pointer in a register the body never uses,
then calls `main`; each guard stub puts `-code` in rax, restores that stack pointer and rbp
and returns straight to the bridge. The push also keeps main's entry stack alignment.

    image = entry sequence + the user functions + one stub per guard code

The caller calls the image's first byte through bridge.S exactly as before, and reads the
same cells. Results are rax: the output length, or -code for a guard. Existing projected
images are made by the old projector and are not affected by this module.

r005: such a program ends with its constant bytes, its binding list and a 48-byte tail (see
read_tail). The code ends where the constant bytes start; they are copied right after it, so each
`lea reg,[rip+d]` that reaches them stays as it is, and the guard stubs follow them:

    image = entry sequence + the user functions + the constant bytes + one stub per guard code

The only indirect call allowed is the host call's `call *%r11`, after r11 was loaded from the host
table's cell. The evidence then holds what a carrier needs under "native" (cells, host_cell,
data_offset in the image, and the binding list).
"""

from __future__ import annotations

import hashlib
import os
import re
import struct
import subprocess
from pathlib import Path

USER_CODE = 0x751            # first byte after the compiler's process wrapper
WRAPPER_TAIL = 0x74C         # the wrapper's last instruction: jmp back into its read loop
PROLOGUE = b"\x55\x48\x89\xe5"
EPILOGUE = b"\x48\x89\xec\x5d\xc3"
FORBIDDEN = {"syscall", "sysenter", "int", "int1", "int3", "ud2", "(bad)", ".byte",
             "hlt", "retf", "iret", "iretq"}
# The saved stack pointer goes in the first of these the body never names.
SPARE = {"r15": r"%r15[dwb]?\b", "rbx": r"%(?:r|e)bx\b|%bx\b|%bl\b|%bh\b"}
SAVE = {"r15": b"\x49\x89\xe7", "rbx": b"\x48\x89\xe3"}        # mov %rsp,<reg>
RESTORE = {"r15": b"\x4c\x89\xfc", "rbx": b"\x48\x89\xdc"}     # mov <reg>,%rsp


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


# ---- r005: the tail of a program with data or bind forms ------------------------------------
TAIL_MARK = b"MOSAICN1"
TYPES = {0x7E: "u64", 0x7C: "f64"}


def read_list(raw: bytes) -> dict:
    """The binding list (the layout of the wasm section mosaic.bindings, version 1 or 2).

    r009: version 2 is written when some bind has two or more regions in (reads ...) or in
    (writes ...). Each item of a version 2 list also has "reads_all" and "writes_all", the lists in
    the order of the bind form; "reads" and "writes" are then the first region or None. A version 1
    list is read as before."""
    at = 0

    def u8() -> int:
        nonlocal at
        if at >= len(raw):
            raise ValueError("Mosaic binding list is truncated")
        at += 1
        return raw[at - 1]

    def uleb() -> int:
        value = shift = 0
        while True:
            byte = u8()
            value |= (byte & 127) << shift
            shift += 7
            if not byte & 128:
                return value

    def name() -> str:
        nonlocal at
        size = uleb()
        if at + size > len(raw):
            raise ValueError("Mosaic binding list is truncated")
        at += size
        return raw[at - size:at].decode("ascii")

    def arena() -> dict:
        return {"name": name(), "offset": uleb(), "bytes": uleb(), "stride": uleb()}

    version = u8()
    if version not in (1, 2):
        raise ValueError("Unknown Mosaic binding list version")
    platform = u8()
    bindings = []
    for _ in range(uleb()):
        item = {"name": name(), "class": "source" if u8() else "sink"}
        item["params"] = [TYPES[u8()] for _ in range(uleb())]
        result = u8()
        item["returns"] = None if result == 0x40 else TYPES[result]
        if version == 1:
            flags = u8()
            item["reads"] = arena() if flags & 1 else None
            item["writes"] = arena() if flags & 2 else None
        else:
            item["reads_all"] = [arena() for _ in range(uleb())]
            item["writes_all"] = [arena() for _ in range(uleb())]
            item["reads"] = item["reads_all"][0] if item["reads_all"] else None
            item["writes"] = item["writes_all"][0] if item["writes_all"] else None
        bindings.append(item)
    data = [{"name": name(), "offset": uleb(), "length": uleb()} for _ in range(uleb())]
    if at != len(raw) or platform != (1 if bindings else 0):
        raise ValueError("Mosaic binding list differs")
    return {"effects": "platform" if platform else "bounded_stream", "bindings": bindings, "data": data}


def read_tail(text: bytes) -> dict | None:
    """The 48-byte tail of a program with data or bind forms, or None: six u64, little-endian:
    the text offsets of the constant bytes and of the binding list, the list's length, the cell
    of the host table (all ones: none), the number of cells, and the mark MOSAICN1. An arena's
    offset in the list counts bytes from the first cell, a data arena's from the first constant byte."""
    if text[-8:] != TAIL_MARK:
        return None
    start, at, size, host, cells = struct.unpack_from("<5Q", text, len(text) - 48)
    if not USER_CODE < start <= at or at + size + 48 != len(text):
        raise ValueError("Mosaic PE tail differs")
    out = read_list(text[at:at + size])
    if sum(d["length"] for d in out["data"]) != at - start:
        raise ValueError("Mosaic PE constant bytes differ")
    if (host == 2 ** 64 - 1) != (not out["bindings"]) or (out["bindings"] and host != cells - 1):
        raise ValueError("Mosaic PE host table cell differs")
    out.update(code_end=start, data_bytes=at - start, cells=cells,
               host_cell=host if out["bindings"] else None, list_sha256=digest(text[at:at + size]))
    return out


class HostForms:
    """The two operand forms a body with a tail may use besides the closed ones."""

    def __init__(self, tail: dict | None):
        self.tail, self.table, self.calls = tail, None, 0
        self.starts = {tail["code_end"] + d["offset"] for d in tail["data"]} if tail else set()

    def allows(self, at: int, encoded: bytes, op: str, operands: str) -> bool:
        if self.tail is None:
            return False
        if "%rip" in operands:
            return (len(encoded) == 7 and encoded[:2] == b"\x48\x8d" and encoded[2] in (0x05, 0x0D)
                    and at + 7 + struct.unpack_from("<i", encoded, 3)[0] in self.starts)
        if self.tail["host_cell"] is not None and encoded == b"\x41\xff\xd3" and self.table:
            self.table, self.calls = None, self.calls + 1
            return True
        return False

    def see(self, encoded: bytes) -> None:
        # mov host_cell*8(%r12),%r11 opens one host call; r11 is used for nothing else
        if self.tail and self.tail["host_cell"] is not None and encoded == (
                b"\x4d\x8b\x9c\x24" + struct.pack("<I", self.tail["host_cell"] * 8)):
            self.table = True


def project_win64_body(program: Path, raw: bytes, bounds: tuple[int, int, int]):
    """Return (image, evidence) for a closed Mosaic body that may call its own helpers."""
    fuel, capacity, result = bounds
    pe = struct.unpack_from("<I", raw, 0x3c)[0]
    if raw[:2] != b"MZ" or raw[pe:pe + 8] != b"PE\0\0\x64\x86\x02\0":
        raise ValueError("Unexpected Mosaic PE envelope")
    optional = pe + 24
    base = struct.unpack_from("<Q", raw, optional + 24)[0]
    sections = optional + struct.unpack_from("<H", raw, pe + 20)[0]
    name, length, rva, _, offset = struct.unpack_from("<8sIIII", raw, sections + 40)
    if name != b".text\0\0\0" or rva != 0x2000 or length > len(raw) - offset:
        raise ValueError("Unexpected Mosaic PE text section")
    text = raw[offset:offset + length]
    address = base + rva
    pack64 = lambda value: struct.pack("<Q", value)
    pack32 = lambda value: struct.pack("<I", value)
    # The same wrapper the old projector checks: input capacity, fuel, output size.
    if (text[0x62d:0x637] != b"\x48\xba" + pack64(capacity + 1)
            or text[0x6ac:0x6b7] != b"\x49\xbe" + pack64(fuel) + b"\xe8"
            or text[0x6bb:0x6c2] != b"\x48\x81\xf8" + pack32(result)
            or text[0x6e3:0x6ea] != b"\x48\x8b\x90" + pack32(capacity * 8)
            or text[WRAPPER_TAIL] != 0xE9):
        raise ValueError("Mosaic PE wrapper differs")
    main = 0x6bb + struct.unpack_from("<i", text, 0x6b7)[0]
    if text[USER_CODE:USER_CODE + 4] != PROLOGUE or text[main:main + 4] != PROLOGUE:
        raise ValueError("Mosaic PE user code does not start where expected")
    tail = read_tail(text)                             # r005
    end = tail["code_end"] if tail else length
    forms = HostForms(tail)
    if not USER_CODE <= main < end or text[end - 5:end] != EPILOGUE:
        raise ValueError("Mosaic PE user code extent differs")

    byte_mode = os.environ.get("MOSAIC_BYTE_PROJECTOR") == "1"
    if byte_mode:
        from byte_projector import inventory
        instructions, spare, forms.calls = inventory(text, USER_CODE, end, main, tail, address)
    else:
        listing = subprocess.check_output(
        [os.environ.get("MOSAIC_OBJDUMP", "objdump"), "-dw", "-j", ".text", f"--start-address={address + USER_CODE:#x}",
         f"--stop-address={address + end:#x}", str(program)],
        text=True)
        instructions: dict[int, tuple[bytes, str, str]] = {}
        position = USER_CODE
        for line in listing.splitlines():
            row = re.match(r"^\s*([0-9a-f]+):\s+((?:[0-9a-f]{2}\s+)+)\s*(\S+)(?:\s+(.*))?$", line)
            if row is None:
                continue
            at, encoded, op, operands = row.groups()
            at, encoded, operands = int(at, 16) - address, bytes.fromhex(encoded), (operands or "").strip()
            if at != position or text[at:at + len(encoded)] != encoded:
                raise ValueError(f"Mosaic PE body disassembly is not contiguous at {at:#x}")
            forms.see(encoded)
            if ("%rip" in operands or op in FORBIDDEN or "*" in operands) and not forms.allows(at, encoded, op, operands):
                raise ValueError(f"Mosaic PE body is not closed at {at:#x}: {op} {operands}")
            instructions[at] = (encoded, op, operands)
            position += len(encoded)
        if position != end:
            raise ValueError("Mosaic PE body extent differs")

        everything = " ".join(operands for _, _, operands in instructions.values())
        spare = next((reg for reg, pattern in SPARE.items() if not re.search(pattern, everything)), None)
        if spare is None:
            raise ValueError("Mosaic PE body uses every spare register")

    # Function starts: main and every call target, each a prologue inside the user code.
    functions = {main}
    for at, (encoded, op, operands) in instructions.items():
        if op.startswith("call") and "*" not in operands:
            if encoded[0] != 0xE8 or len(encoded) != 5:
                raise ValueError(f"Unexpected Mosaic PE call form at {at:#x}")
            target = at + 5 + struct.unpack_from("<i", encoded, 1)[0]
            if target not in instructions or text[target:target + 4] != PROLOGUE:
                raise ValueError(f"Mosaic PE call leaves the user code at {at:#x}")
            functions.add(target)

    # Entry sequence: push rbp, save rsp, call main, pop rbp, return to the bridge.
    entry = b"\x55" + SAVE[spare] + b"\xe8\0\0\0\0" + b"\x5d\xc3"
    call_at = 1 + len(SAVE[spare])
    shift = len(entry) - USER_CODE                     # image position = text position + shift
    image = bytearray(entry + text[USER_CODE:end + (tail["data_bytes"] if tail else 0)])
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
            image.extend(b"\x48\xc7\xc0" + struct.pack("<i", -code) + RESTORE[spare] + b"\x5d\xc3")
        struct.pack_into("<i", image, at + shift + 2, stubs[code] - (at + shift) - 6)
    return bytes(image), {"win64_reference_sha256": digest(raw), "image_sha256": digest(bytes(image)),
                          "image_bytes": len(image), "input_capacity": capacity,
                          "output_capacity": result, "functions": len(functions),
                          "saved_stack_register": spare, "guard_codes": sorted(stubs),
                          "projector": "mosaic_body_projector.v1", **native_evidence(tail, forms, shift)}


def native_evidence(tail: dict | None, forms: HostForms, shift: int) -> dict:
    """r005: what a carrier of a body with constant bytes or bindings needs to know."""
    if tail is None:
        return {}
    return {"native": {"effects": tail["effects"], "cells": tail["cells"], "host_cell": tail["host_cell"],
                       "host_calls": forms.calls, "data_offset": tail["code_end"] + shift,
                       "data_bytes": tail["data_bytes"], "list_sha256": tail["list_sha256"],
                       "bindings": tail["bindings"], "data": tail["data"]}}
