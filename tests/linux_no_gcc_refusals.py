"""The Python Linux loader refuses the kit's changed bodies with the C loader's reasons."""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "native"))
from python_linux_elf import project_elf
from python_body_validator import decode


def main():
    if len(sys.argv) != 2: raise SystemExit("usage: linux_no_gcc_refusals.py KIT")
    kit = Path(sys.argv[1])
    loaded = 0
    for name in (kit / "LOADS.txt").read_text(encoding="ascii").splitlines():
        project_elf((kit / name).read_bytes())
        loaded += 1
    mismatches = []
    count = 0
    for line in (kit / "REFUSALS.txt").read_text(encoding="ascii").splitlines():
        host, change = line.split()
        base = kit / "host/refuse" / f"{host}.{change}"
        want = Path(str(base) + ".err").read_text(encoding="ascii").strip()
        try:
            project_elf(Path(str(base) + ".elf").read_bytes())
            got = "ACCEPTED"
        except ValueError as error:
            got = str(error)
        if got != want: mismatches.append((host, change, want, got))
        count += 1
    if mismatches:
        print(f"FAIL {len(mismatches)} of {count} refusals")
        for row in mismatches[:12]: print(row)
        raise SystemExit(1)
    first, end = (int(word, 16) for word in (kit / "COMPILER-EXTENT.txt").read_text(encoding="ascii").split())
    compiler_text = (kit / "mosaic-compiler-linux").read_bytes()[0x1000:]
    at = first
    while at < end:
        insn = decode(compiler_text, at, end)
        if insn is None: raise RuntimeError(f"compiler instruction differs at 0x{at:x}")
        at += insn.length
    if at != end: raise RuntimeError("compiler instruction extent differs")
    print(f"RESULT PASS {loaded} Linux bodies loaded, {count} changed bodies refused with the same reasons, "
          f"compiler instruction extent 0x{first:x}-0x{end:x}; no GCC")


if __name__ == "__main__":
    main()
