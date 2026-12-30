"""Build the Tessera code projector with a compiler-built native compiler."""
from __future__ import annotations

import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit("usage: build_body_projector.py COMPILER OUTPUT")
    compiler, output = (Path(arg).resolve() for arg in sys.argv[1:])
    source = (ROOT / "native/body_projector.hlir").read_bytes()
    result = subprocess.run([str(compiler)], input=source, capture_output=True,
                            timeout=60, check=True)
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_bytes(result.stdout)
    output.chmod(output.stat().st_mode | 0o111)
    print(f"RESULT PASS compiler-built body projector: {len(result.stdout)} bytes")


if __name__ == "__main__":
    main()
