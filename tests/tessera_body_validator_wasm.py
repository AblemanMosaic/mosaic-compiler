"""Compare a reusable Tessera WASM checker with Python on the Linux kit's bodies."""
from __future__ import annotations

import struct
import subprocess
import sys
from pathlib import Path

from tessera_body_validator import REASON_CLASS, ROOT, envelope, extract
from python_body_validator import verify_body
from python_linux_elf import project_elf


def main() -> None:
    if len(sys.argv) not in (2, 3) or (len(sys.argv) == 3 and sys.argv[2] != "--raw-elf"):
        raise SystemExit("usage: tessera_body_validator_wasm.py KIT [--raw-elf]")
    kit = Path(sys.argv[1]).resolve()
    direct = len(sys.argv) == 3
    files = [kit / name for name in (kit / "LOADS.txt").read_text(encoding="ascii").splitlines()]
    files += [kit / "host/refuse" / f"{host}.{change}.elf"
              for host, change in (line.split() for line in (kit / "REFUSALS.txt").read_text(encoding="ascii").splitlines())]
    frames, wanted, descriptors = [], [], []
    for file in files:
        raw = file.read_bytes()
        text, fields, data = extract(raw)
        try:
            verify_body(text, *fields[:6],
                        -1 if fields[6] == (1 << 64) - 1 else fields[6], fields[7], data)
            wanted.append((1, 0))
            _, meta = project_elf(raw)
            base = 4096 if direct else 72 + 8 * len(data)
            descriptors.append((base, *fields, meta["total"] if direct else 0,
                                meta["fuel"] if direct else 0, meta["input"] if direct else 0,
                                meta["output"] if direct else 0))
        except ValueError as error:
            wanted.append((0, REASON_CLASS[str(error).rsplit(": ", 1)[-1]]))
            descriptors.append(None)
        blob = raw if direct else envelope(text, fields, data)
        frames.append(struct.pack("<I", len(blob)) + blob)
    if direct:
        # A raw run must not leave cell and fuel extents in a later extracted run.
        raw = files[0].read_bytes()
        text, fields, data = extract(raw)
        blob = envelope(text, fields, data)
        frames.append(struct.pack("<I", len(blob)) + blob)
        files.append(files[0])
        wanted.append((1, 0))
        descriptors.append((72 + 8 * len(data), *fields, 0, 0, 0, 0))
    done = subprocess.run(["node", str(ROOT / "tests/tessera_body_validator_wasm.mjs")],
                          input=b"".join(frames), capture_output=True, timeout=180, check=True)
    answers, at = [], 0
    for _ in files:
        if at + 4 > len(done.stdout):
            raise RuntimeError("WASM returned a partial result header")
        size = struct.unpack_from("<I", done.stdout, at)[0]
        at += 4
        answers.append(done.stdout[at:at + size])
        at += size
    if at != len(done.stdout):
        raise RuntimeError("WASM returned an incomplete or extra result")
    mismatches = [(file.name, want, answer[:2].hex())
                  for file, want, answer in zip(files, wanted, answers)
                  if tuple(answer[:2]) != want or len(answer) != (120 if want[0] else 2)]
    mismatches += [(file.name, "descriptor", struct.unpack_from("<14Q", answer, 8))
                   for file, desc, answer in zip(files, descriptors, answers)
                   if desc is not None and struct.unpack_from("<14Q", answer, 8) != desc]
    if mismatches:
        raise RuntimeError(f"{len(mismatches)} mismatches: {mismatches[:8]}")
    accepted = sum(result[0] for result in wanted)
    print(f"RESULT PASS {accepted - int(direct)} unchanged and {len(wanted) - accepted} changed bodies; "
          f"reused Tessera WASM instance {'extracts raw ELF and ' if direct else ''}matches Python's refusal classes")


if __name__ == "__main__":
    main()
