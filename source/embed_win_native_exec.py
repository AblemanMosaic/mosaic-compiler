"""Pin the relocation-free Windows native-call shim in the source generator."""
from __future__ import annotations

import re
import sys
from pathlib import Path


def main() -> None:
    if len(sys.argv) not in (2, 3) or (len(sys.argv) == 3 and sys.argv[2] != "--check"):
        raise SystemExit("usage: embed_win_native_exec.py BLOB [--check]")
    blob = Path(sys.argv[1]).read_bytes()
    if not 100 <= len(blob) <= 4096:
        raise SystemExit("unexpected Windows native execution shim length")
    target = Path(__file__).with_name("make_win64_compiler_source.py")
    before = target.read_text(encoding="ascii")
    after, count = re.subn(r'WIN_NATIVE_EXEC_HEX = "[0-9a-f]*"',
                           f'WIN_NATIVE_EXEC_HEX = "{blob.hex()}"', before, count=1)
    if count != 1:
        raise SystemExit("Windows native execution marker missing")
    if len(sys.argv) == 3:
        if after != before:
            raise SystemExit("embedded Windows native execution bytes differ")
        print(f"verified {len(blob)} embedded Windows native execution bytes")
    else:
        target.write_text(after, encoding="ascii", newline="\n")
        print(f"embedded {len(blob)} Windows native execution bytes")


if __name__ == "__main__":
    main()
