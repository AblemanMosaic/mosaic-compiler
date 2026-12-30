"""Compare the Tessera body checker with the loader's Python instruction checker.

Run on Windows with its compiler-built EXE, and on Linux with the compiler-built ELF.
The same extracted x64 bodies are used on both systems. This checks body validation;
the Python extractor still checks the ELF envelope and metadata.
"""
from __future__ import annotations

import struct
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "native"))
from mosaic_body_projector import read_list, read_tail
from python_body_validator import verify_body
from python_linux_elf import project_elf

REASON_CLASS = {
    "an instruction the compiler does not emit": 2,
    "the code does not end with a whole instruction": 2,
    "the host call sequence differs": 3,
    "the host call sequence differs (binding index)": 3,
    "r11 named, or a branch, inside a host call sequence": 4,
    "a host call without its sequence": 5,
    "r11 named outside a host call sequence": 5,
    "the entry function is not a function of the body": 6,
    "a branch lands inside an instruction": 7,
    "a branch lands inside a host call sequence": 8,
    "a call that does not land on a function of the body": 9,
    "a jump that leaves the body": 10,
    "a rip-relative operand that is not a lea of constant bytes": 11,
    "the code may run on past its end": 12,
}


def u32(data: bytes, at: int) -> int:
    return struct.unpack_from("<I", data, at)[0]


def s32(data: bytes, at: int) -> int:
    return struct.unpack_from("<i", data, at)[0]


def u64(data: bytes, at: int) -> int:
    return struct.unpack_from("<Q", data, at)[0]


def extract(raw: bytes) -> tuple[bytes, tuple[int, ...], list[int]]:
    """The ELF layout fields used by python_linux_elf.project_elf, before body checks."""
    if len(raw) < 0x1000 or raw[:7] != b"\x7fELF\x02\x01\x01":
        raise ValueError("not an x64 ELF")
    text = raw[0x1000:]
    start = u64(raw, 24) - u64(raw, 80) - 0x1000
    first = start + 5
    startup = first + u32(text, start + 1)
    stubs = (startup - first) // 24
    body = startup + 376
    entry_call = startup + 214
    if text[body:body + 4] != b"\x55\x48\x89\xe5":
        body += 16
        entry_call += 16
    entry = entry_call + 15 + s32(text, entry_call + 11)
    end, host, bindings, data = len(text), (1 << 64) - 1, 0, []
    if text[-8:] == b"MOSAICN1":
        data_at, list_at, size, host, _ = struct.unpack_from("<QQQQQ", text, len(text) - 48)
        end = data_at
        listing = read_list(text[list_at:list_at + size])
        bindings = len(listing["bindings"])
        data = [data_at + item["offset"] for item in listing["data"]]
    if not (0 <= first < body < end <= len(text)) or not (0 <= entry < end):
        raise ValueError("damaged body extent")
    return text, (body, end, first, 24, stubs, entry, host, bindings, len(data)), data


def extract_pe(raw: bytes) -> tuple[bytes, tuple[int, ...], list[int]]:
    """The PE layout fields used by mosaic-loader.c's Windows path."""
    if raw[:2] != b"MZ":
        raise ValueError("not a Mosaic PE")
    pe = u32(raw, 0x3c)
    sections = pe + 24 + struct.unpack_from("<H", raw, pe + 20)[0]
    section = sections + 40
    if raw[section:section + 8] != b".text\x00\x00\x00":
        raise ValueError("missing Mosaic .text")
    text_at, text_size = u32(raw, section + 20), u32(raw, section + 8)
    text = raw[text_at:text_at + text_size]
    start = u32(raw, pe + 24 + 16) - u32(raw, section + 12)
    first = start + 5
    startup = first + u32(text, start + 1)
    stubs = (startup - first) // 27
    body = startup + 382
    entry_call = startup + 217
    if text[body:body + 4] != b"\x55\x48\x89\xe5":
        body += 19
        entry_call += 19
    entry = entry_call + 15 + s32(text, entry_call + 11)
    tail = read_tail(text)
    end = tail["code_end"] if tail else len(text)
    host = tail["host_cell"] if tail and tail["host_cell"] is not None else (1 << 64) - 1
    bindings = len(tail["bindings"]) if tail else 0
    data = [end + item["offset"] for item in tail["data"]] if tail else []
    if not (0 <= first < body < end <= len(text)) or not (0 <= entry < end):
        raise ValueError("damaged PE body extent")
    return text, (body, end, first, 27, stubs, entry, host, bindings, len(data)), data


def envelope(text: bytes, fields: tuple[int, ...], data: list[int]) -> bytes:
    return struct.pack("<9Q", *fields) + struct.pack(f"<{len(data)}Q", *data) + text


def check(exe: Path, raw: bytes, direct: bool = False) -> tuple[bool, bool, int, int]:
    text, fields, data = extract(raw)
    body, end, first, stub, stubs, entry, host, bindings, _ = fields
    try:
        verify_body(text, body, end, first, stub, stubs, entry,
                    -1 if host == (1 << 64) - 1 else host, bindings, data)
        reference = True
        reference_class = 0
    except ValueError as error:
        reference = False
        reference_class = REASON_CLASS[str(error).rsplit(": ", 1)[-1]]
    done = subprocess.run([str(exe)], input=raw if direct else envelope(text, fields, data),
                          capture_output=True, timeout=30, check=False)
    if done.returncode or len(done.stdout) != (120 if done.stdout[:1] == b"\x01" else 2):
        raise RuntimeError(f"validator exited {done.returncode}, stdout={done.stdout[:16]!r}, stderr={done.stderr[:120]!r}")
    if done.stdout[0] == 1:
        values = struct.unpack_from("<14Q", done.stdout, 8)
        expected = ((4096 if direct else 72 + 8 * len(data)), *fields[:8], fields[8])
        if values[:10] != expected:
            raise RuntimeError(f"run descriptor differs: {values[:10]} != {expected}")
        if direct:
            _, meta = project_elf(raw)
            if values[10:] != (meta["total"], meta["fuel"], meta["input"], meta["output"]):
                raise RuntimeError(f"ELF run extents differ: {values[10:]}")
    return reference, done.stdout[0] == 1, reference_class, done.stdout[1]


def main() -> None:
    if len(sys.argv) not in (3, 4) or (len(sys.argv) == 4 and sys.argv[3] != "--raw-elf"):
        raise SystemExit("usage: tessera_body_validator.py VALIDATOR KIT [--raw-elf]")
    exe, kit = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
    direct = len(sys.argv) == 4
    counts = {"unchanged": 0, "changed_body": 0, "changed_envelope": 0}
    failures = []
    for name in (kit / "LOADS.txt").read_text(encoding="ascii").splitlines():
        expected, actual, reference_class, reason = check(exe, (kit / name).read_bytes(), direct)
        counts["unchanged"] += 1
        if not expected or not actual or reference_class != reason:
            failures.append((name, expected, actual, reference_class, reason))
    for line in (kit / "REFUSALS.txt").read_text(encoding="ascii").splitlines():
        host, change = line.split()
        file = kit / "host/refuse" / f"{host}.{change}.elf"
        try:
            expected, actual, reference_class, reason = check(exe, file.read_bytes(), direct)
        except (ValueError, struct.error):
            counts["changed_envelope"] += 1
            continue
        counts["changed_body"] += 1
        if expected or actual or reference_class != reason:
            failures.append((f"{host}.{change}", expected, actual, reference_class, reason))
    if failures:
        for row in failures[:12]:
            print("MISMATCH", row)
        raise SystemExit(f"FAIL {len(failures)} of {counts}")
    if direct:
        names = (kit / "LOADS.txt").read_text(encoding="ascii").splitlines()
        sample = bytearray((kit / names[0]).read_bytes())
        damaged = [bytes(sample[:200])]
        for at in (0, 18, 72, 4096 + 5):
            changed = bytearray(sample)
            changed[at] ^= 1
            damaged.append(bytes(changed))
        hosted = next(bytearray((kit / name).read_bytes()) for name in names
                      if (kit / name).read_bytes()[-8:] == b"MOSAICN1")
        list_at = int.from_bytes(hosted[-40:-32], "little") + 4096
        marker = next(at for at in range(4096, len(hosted) - 14)
                      if hosted[at:at + 2] == b"\x48\xb9" and
                      hosted[at + 10:at + 14] == b"\xfc\xf3\x48\xab")
        for at in (list_at, len(hosted) - 16, marker):
            changed = bytearray(hosted)
            changed[at] ^= 1
            damaged.append(bytes(changed))
        for raw in damaged:
            done = subprocess.run([str(exe)], input=raw, capture_output=True,
                                  timeout=30, check=True)
            if len(done.stdout) != 2 or done.stdout[0] != 0:
                raise RuntimeError(f"damaged ELF accepted or halted: {done.stdout.hex()}")
    print(f"RESULT PASS {counts}; {'raw ELF extraction and ' if direct else ''}Tessera body decisions "
          "and refusal classes equal Python")


if __name__ == "__main__":
    main()
