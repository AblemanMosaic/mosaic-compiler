"""Check compiler-built PE bodies and one in-body mutation each using Tessera."""
from __future__ import annotations

import subprocess
import struct
import sys
from pathlib import Path

from tessera_body_validator import ROOT, envelope, extract_pe, u32
from python_body_validator import verify_body
from new_forms_kit import generate


def stress_sources() -> list[tuple[str, bytes]]:
    stem = "(module stress (profile sh2) (entry main) (fuel 1000) (effects bounded_stream) (input 8) (output 64) "
    end = " (fn main (params) (locals) (returns u64) (block (return (u64 0)))))"
    return [
        ("long_code_seed580", generate(580)),
        ("large_arena", (stem + "(arena huge 2097152 (record (v u64)))" + end).encode("ascii")),
        ("many_data", (stem + "".join(f"(data d{i} (hex 61))" for i in range(300)) + end).encode("ascii")),
        ("many_params", ("(module stress (profile sh2) (entry main) (fuel 1000) (effects platform) (input 8) (output 64) "
                         + "(bind s (class sink) (params "
                         + "".join("(p%d %s)" % (i, "f64" if i % 3 == 0 else "u64") for i in range(160))
                         + "))" + end).encode("ascii")),
    ]


def main() -> None:
    if len(sys.argv) < 3 or any(arg not in ("--raw-pe", "--wasm") for arg in sys.argv[3:]):
        raise SystemExit("usage: tessera_body_validator_pe.py COMPILER VALIDATOR [--raw-pe] [--wasm]")
    compiler, validator = (Path(arg).resolve() for arg in sys.argv[1:3])
    direct, wasm = "--raw-pe" in sys.argv[3:], "--wasm" in sys.argv[3:]
    if wasm and not direct:
        raise SystemExit("--wasm requires --raw-pe")
    wasm_frames, wasm_wanted = [], []
    sources = [(path.name, path.read_bytes()) for path in sorted((ROOT / "examples").glob("*.hlir"))
               if not path.name.startswith("24_")]  # system applications own their imports
    sources += [(path.name, path.read_bytes()) for path in sorted((ROOT / "tests/modules").glob("platform_*.hlir"))]
    sources += stress_sources()
    plain_pe = hosted_pe = None
    for name, source in sources:
        built = subprocess.run([str(compiler)], input=source,
                               capture_output=True, timeout=30, check=True)
        text, fields, data = extract_pe(built.stdout)
        if plain_pe is None:
            plain_pe = built.stdout
        if name == "14_platform.hlir":
            hosted_pe = built.stdout
        body, end, first, stub, stubs, entry, host, bindings, _ = fields
        verify_body(text, body, end, first, stub, stubs, entry,
                    -1 if host == (1 << 64) - 1 else host, bindings, data)
        changed = bytearray(text)
        changed[body] = 0xf4  # privileged HLT, never emitted by the compiler
        try:
            verify_body(changed, body, end, first, stub, stubs, entry,
                        -1 if host == (1 << 64) - 1 else host, bindings, data)
        except ValueError as error:
            if not str(error).endswith("an instruction the compiler does not emit"):
                raise
        else:
            raise RuntimeError(f"{name}: Python accepted HLT mutation")
        for candidate, accepted in ((text, True), (changed, False)):
            if direct or wasm:
                raw = bytearray(built.stdout)
                pe = u32(raw, 0x3c)
                section = pe + 24 + int.from_bytes(raw[pe + 20:pe + 22], "little") + 40
                text_at = u32(raw, section + 20)
                raw[text_at:text_at + len(candidate)] = candidate
                if wasm:
                    wasm_frames.append(struct.pack("<I", len(raw)) + raw)
                payload = raw if direct else envelope(candidate, fields, data)
            else:
                payload = envelope(candidate, fields, data)
            done = subprocess.run([str(validator)], input=payload,
                                  capture_output=True, timeout=30, check=True)
            if ((len(done.stdout) != 120 or done.stdout[:8] != b"\x01" + bytes(7)) if accepted else
                len(done.stdout) != 2 or done.stdout[0] != 0 or done.stdout[1] == 0):
                raise RuntimeError(f"{name}: expected {accepted}, got {done.stdout.hex()}")
            if accepted:
                values = struct.unpack_from("<14Q", done.stdout, 8)
                expected = ((text_at if direct else 72 + 8 * len(data)), *fields[:8], fields[8])
                if values[:10] != expected or (direct and (not values[10] or not values[11])):
                    raise RuntimeError(f"{name}: PE run descriptor differs: {values}")
            if wasm:
                wasm_wanted.append(done.stdout)
    if direct:
        assert plain_pe is not None and hosted_pe is not None
        changed_files = []
        plain = bytearray(plain_pe)
        pe = u32(plain, 0x3c)
        section = pe + 24 + int.from_bytes(plain[pe + 20:pe + 22], "little") + 40
        text_at = u32(plain, section + 20)
        _, fields, _ = extract_pe(plain)
        for at in (0, pe, section, text_at + fields[2]):
            changed = bytearray(plain)
            changed[at] ^= 1
            changed_files.append(changed)
        hosted = bytearray(hosted_pe)
        pe = u32(hosted, 0x3c)
        section = pe + 24 + int.from_bytes(hosted[pe + 20:pe + 22], "little") + 40
        text_at = u32(hosted, section + 20)
        text, _, _ = extract_pe(hosted)
        list_at = int.from_bytes(text[-40:-32], "little")
        for at in (text_at + list_at, text_at + len(text) - 16):
            changed = bytearray(hosted)
            changed[at] ^= 1
            changed_files.append(changed)
        for raw in changed_files:
            done = subprocess.run([str(validator)], input=raw, capture_output=True,
                                  timeout=30, check=True)
            if len(done.stdout) != 2 or done.stdout[0] != 0:
                raise RuntimeError(f"damaged PE accepted or halted: {done.stdout.hex()}")
            if wasm:
                wasm_frames.append(struct.pack("<I", len(raw)) + raw)
                wasm_wanted.append(done.stdout)
    if wasm:
        done = subprocess.run(["node", str(ROOT / "tests/tessera_body_validator_wasm.mjs")],
                              input=b"".join(wasm_frames), capture_output=True,
                              timeout=180, check=True)
        framed = b"".join(struct.pack("<I", len(answer)) + answer for answer in wasm_wanted)
        if done.stdout != framed:
            raise RuntimeError("raw PE WebAssembly body decisions differ")
    print(f"RESULT PASS {len(sources)} compiler-built PE bodies and {len(sources)} HLT mutations "
          f"in Tessera{' with raw PE extraction' if direct else ''}"
          f"{' and WebAssembly' if wasm else ''}")


if __name__ == "__main__":
    main()
