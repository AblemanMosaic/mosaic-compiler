"""Exercise the Windows host path using Tessera's validated PE image bytes."""
from __future__ import annotations

import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tests"))
import native_kit as kit
import new_forms_kit


def main():
    if len(sys.argv) != 4:
        raise SystemExit("usage: windows_native_tessera.py COMPILER VALIDATOR PROJECTOR")
    os.environ["MOSAIC_BYTE_PROJECTOR"] = "1"
    os.environ["MOSAIC_OBJDUMP"] = "missing-objdump-on-purpose"
    compiler, validator, projector = (Path(arg).resolve() for arg in sys.argv[1:4])
    modules = sorted((ROOT / "tests/modules").glob("platform_*.hlir"))
    items = [(path.name, path.read_bytes()) for path in modules]
    carrier = [sys.executable, "-B", str(ROOT / "native/python_pe_tessera_carrier.py"),
               str(validator), str(projector)]
    rows = kit.prove(items, compiler, carrier,
                     ROOT / "build/windows-tessera-host", frames=20)
    bad = [row for row in rows if not row.get("equal")]
    if bad:
        raise RuntimeError(f"Windows PE differs: {bad[:3]}")
    # The second frame returns the bit pattern -1. The qualification record
    # convention interprets it as halt 1 even though the host call itself ran.
    edge = kit.prove([("seed 788", new_forms_kit.generate(788))], compiler, carrier,
                     ROOT / "build/windows-tessera-halt", frames=2, seed=5789)[0]
    if not edge.get("equal") or edge.get("halts") != [0, 1]:
        raise RuntimeError(f"Windows PE signed result differs: {edge}")
    print(f"RESULT PASS {len(rows)} Windows PE modules, {sum(r['frames'] for r in rows)} runs, "
          f"{sum(r['calls'] for r in rows)} host calls, signed-result edge; Tessera projection, no GCC")


if __name__ == "__main__":
    main()
