"""Exercise large Linux ELF wrappers and code images without GCC."""
from __future__ import annotations

import subprocess
import sys
from pathlib import Path

from tessera_body_validator import ROOT, extract
from tessera_body_validator_pe import stress_sources

sys.path.insert(0, str(ROOT / "native"))
from python_linux_elf import project_elf


def run(path: Path, data: bytes) -> bytes:
    return subprocess.run([str(path)], input=data, capture_output=True,
                          timeout=30, check=True).stdout


def main() -> None:
    if len(sys.argv) != 4:
        raise SystemExit("usage: linux_large_projection.py LINUX_COMPILER VALIDATOR PROJECTOR")
    compiler, validator, projector = (Path(arg).resolve() for arg in sys.argv[1:4])
    sizes = []
    sources = dict(stress_sources())
    for name in ("large_arena", "long_code_seed580"):
        raw = run(compiler, sources[name])
        descriptor = run(validator, raw)
        if len(descriptor) != 120 or descriptor[:2] != b"\x01\x00":
            raise RuntimeError(f"{name}: Tessera validator refused a compiler-built ELF")
        image = run(projector, descriptor + raw)
        expected, _ = project_elf(raw)
        if image != expected:
            raise RuntimeError(f"{name}: ELF projection differs from Python")
        _, fields, _ = extract(raw)
        changed = bytearray(raw)
        changed[4096 + fields[0] + 4] = 0xf4
        if run(validator, changed) != b"\x00\x02":
            raise RuntimeError(f"{name}: ELF HLT mutation was not refused")
        sizes.append(len(image))
    print(f"RESULT PASS Linux large-arena and long-code ELF projections, {sizes} exact bytes and HLT refusals")


if __name__ == "__main__":
    main()
