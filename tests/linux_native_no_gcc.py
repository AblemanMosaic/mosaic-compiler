"""Linux ELF host calls against WebAssembly, with no C compiler or binary seed.

Usage: python3 -B tests/linux_native_no_gcc.py LINUX_COMPILER VALIDATOR PROJECTOR
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tests"))
import native_kit as kit


def main():
    if len(sys.argv) != 4:
        raise SystemExit("usage: linux_native_no_gcc.py LINUX_COMPILER VALIDATOR PROJECTOR")
    os.environ["MOSAIC_BYTE_PROJECTOR"] = "1"
    os.environ["MOSAIC_OBJDUMP"] = "missing-objdump-on-purpose"
    linux_compiler = Path(sys.argv[1]).resolve()
    validator, projector = (Path(arg).resolve() for arg in sys.argv[2:4])
    modules = sorted((ROOT / "tests/modules").glob("platform_*.hlir"))
    items = [(p.name, p.read_bytes()) for p in modules]
    rows = kit.prove(items,
                     ["node", str(ROOT / "tools/hosted_compile.mjs")],
                     [sys.executable, "-B", str(ROOT / "native/python_linux_elf.py"),
                      "--tessera", str(validator), str(projector)],
                     ROOT / "build/linux-no-gcc-host", frames=20, linux_compiler=linux_compiler)
    bad = [row for row in rows if not row.get("equal")]
    if bad: raise RuntimeError(f"Linux ELF differs: {bad[:3]}")
    print(f"RESULT PASS {len(rows)} Linux ELF modules, {sum(r['frames'] for r in rows)} runs, "
          f"{sum(r['calls'] for r in rows)} host calls; Tessera projection, no GCC")


if __name__ == "__main__":
    main()
