"""Embed checked-in position-independent X11 machine bytes into Tessera.

Development refresh only: the resulting compiler source builds with Node alone.
Assemble linux_x11_window.S under Linux and objcopy its .text section to a raw
binary, then pass that binary here. The assembler object must have no relocs.
"""

from pathlib import Path
import hashlib
import re
import sys


def main() -> None:
    blob = Path(sys.argv[1]).read_bytes()
    if not 100 <= len(blob) <= 8192:
        raise SystemExit("unexpected X11 body length")
    source = Path(__file__).with_name("growable-compiler-v1.hlir")
    text = source.read_text()
    # The self-hosted compiler's dynamic profile predates data forms, so embed
    # eight-byte constants as Tessera statements instead of a (data ...) form.
    text = re.sub(r"^ \(data linux_x11_blob \(hex [0-9a-f ]+\)\)\n", "", text,
                  flags=re.MULTILINE)
    lines = [" (fn emit_linux_x11 (params ) (locals (discard u64)) (returns u64)",
             "  (block", "  ; X11_BYTES_BEGIN"]
    for at in range(0, len(blob), 8):
        chunk = blob[at:at + 8]
        value = int.from_bytes(chunk, "little")
        lines.append(f"  (assign discard (call le (u64 {value}) (u64 {len(chunk)})))")
    lines.extend(["  ; X11_BYTES_END", "  (return (u64 0))))"])
    replacement = "\n".join(lines) + "\n"
    text, function_count = re.subn(
        r" \(fn emit_linux_x11 .*?(?= \(fn (?:emit_linux_native_exec|runtime_legacy) )", replacement, text,
        count=1, flags=re.DOTALL,
    )
    if function_count != 1:
        raise SystemExit("X11 emitter function missing")
    generator = source.with_name("make_win64_compiler_source.py")
    gen_text = generator.read_text()
    digest = hashlib.sha256(text.encode("ascii")).hexdigest()
    gen_text, digest_count = re.subn(
        r'EXPECTED_BASE_SHA256 = "[0-9a-f]{64}"',
        f'EXPECTED_BASE_SHA256 = "{digest}"', gen_text,
    )
    if digest_count != 1:
        raise SystemExit("base source digest marker missing")
    if len(sys.argv) > 2 and sys.argv[2] == "--check":
        if source.read_text() != text or generator.read_text() != gen_text:
            raise SystemExit("X11 source bytes or base digest differ from assembly")
        print(f"verified {len(blob)} embedded X11 bytes")
    else:
        source.write_text(text, newline="\n")
        generator.write_text(gen_text, newline="\n")
        print(f"embedded {len(blob)} X11 bytes")


if __name__ == "__main__":
    main()
