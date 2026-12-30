"""Embed the checked relocation-free Linux native-call shim in the compiler source.

Development refresh only. The checked-in Tessera source still builds with Node alone.
Assemble native/native-exec-linux.S, verify no relocations, and pass its .text bytes.
"""
from __future__ import annotations

import hashlib
import re
import sys
from pathlib import Path


def main() -> None:
    if len(sys.argv) not in (2, 3) or (len(sys.argv) == 3 and sys.argv[2] != "--check"):
        raise SystemExit("usage: embed_linux_native_exec.py BLOB [--check]")
    blob = Path(sys.argv[1]).read_bytes()
    if not 100 <= len(blob) <= 4096:
        raise SystemExit("unexpected native execution shim length")
    source = Path(__file__).with_name("growable-compiler-v1.hlir")
    text = source.read_text(encoding="ascii")
    lines = [" (fn emit_linux_native_exec (params) (locals (discard u64)) (returns u64)",
             "  (block", "   ; NATIVE_EXEC_BYTES_BEGIN"]
    for at in range(0, len(blob), 8):
        chunk = blob[at:at + 8]
        lines.append(f"   (assign discard (call le (u64 {int.from_bytes(chunk, 'little')}) (u64 {len(chunk)})))")
    lines.extend(["   ; NATIVE_EXEC_BYTES_END", "   (return (u64 0))))"])
    replacement = "\n".join(lines) + "\n"
    text, count = re.subn(r" \(fn emit_linux_native_exec .*?(?= \(fn runtime_legacy )",
                          lambda _: replacement, text, count=1, flags=re.DOTALL)
    if count != 1:
        raise SystemExit("native execution emitter missing")
    generator = source.with_name("make_win64_compiler_source.py")
    gen_text = generator.read_text(encoding="ascii")
    digest = hashlib.sha256(text.encode("ascii")).hexdigest()
    gen_text, count = re.subn(r'EXPECTED_BASE_SHA256 = "[0-9a-f]{64}"',
                              f'EXPECTED_BASE_SHA256 = "{digest}"', gen_text)
    if count != 1:
        raise SystemExit("base source digest marker missing")
    if len(sys.argv) == 3:
        if source.read_text(encoding="ascii") != text or generator.read_text(encoding="ascii") != gen_text:
            raise SystemExit("native execution bytes or base digest differ")
        print(f"verified {len(blob)} embedded native execution bytes")
    else:
        source.write_text(text, encoding="ascii", newline="\n")
        generator.write_text(gen_text, encoding="ascii", newline="\n")
        print(f"embedded {len(blob)} native execution bytes")


if __name__ == "__main__":
    main()
