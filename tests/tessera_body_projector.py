"""Compare the Tessera image projection to the retained Python or C loader."""
from __future__ import annotations

import subprocess
import struct
import sys
import tempfile
from pathlib import Path

from tessera_body_validator import ROOT
from tessera_body_validator_pe import stress_sources

sys.path.insert(0, str(ROOT / "native"))
from python_linux_elf import project_elf


def run(executable: Path, data: bytes) -> bytes:
    return subprocess.run([str(executable)], input=data, capture_output=True,
                          timeout=30, check=True).stdout


def project(validator: Path, projector: Path, raw: bytes) -> bytes:
    descriptor = run(validator, raw)
    if len(descriptor) != 120 or descriptor[:2] != b"\x01\x00":
        raise RuntimeError("validator refused a compiler-built program")
    image = run(projector, descriptor + raw)
    if not image:
        raise RuntimeError("Tessera projector refused an accepted body")
    return image


def main() -> None:
    arguments = sys.argv[1:]
    wasm = bool(arguments and arguments[-1] == "--wasm")
    if wasm:
        arguments.pop()
    if len(arguments) not in (4, 5) or arguments[2] not in ("--elf", "--pe"):
        raise SystemExit("usage: tessera_body_projector.py VALIDATOR PROJECTOR --elf KIT | --pe COMPILER DUMPER [--wasm]")
    validator, projector = (Path(arg).resolve() for arg in arguments[:2])
    count = 0
    samples = []
    if arguments[2] == "--elf":
        if len(arguments) != 4:
            raise SystemExit("--elf needs KIT")
        kit = Path(arguments[3]).resolve()
        names = (kit / "LOADS.txt").read_text(encoding="ascii").splitlines()
        for name in names:
            raw = (kit / name).read_bytes()
            expected, _ = project_elf(raw)
            actual = project(validator, projector, raw)
            if actual != expected:
                raise RuntimeError(f"{name}: projected image differs")
            if wasm:
                samples.append((run(validator, raw) + raw, expected, name))
            count += 1
    else:
        if len(arguments) != 5:
            raise SystemExit("--pe needs COMPILER DUMPER")
        compiler, dumper = (Path(arg).resolve() for arg in arguments[3:5])
        sources = [(path.name, path.read_bytes()) for path in sorted((ROOT / "examples").glob("*.hlir"))
                   if not path.name.startswith("24_")]
        sources += [(path.name, path.read_bytes()) for path in sorted((ROOT / "tests/modules").glob("platform_*.hlir"))]
        sources += stress_sources()
        with tempfile.TemporaryDirectory(dir=ROOT / "build") as temp:
            path = Path(temp) / "module.exe"
            for name, source in sources:
                raw = run(compiler, source)
                path.write_bytes(raw)
                expected = subprocess.run([str(dumper), str(path)], capture_output=True,
                                          timeout=30, check=True).stdout
                actual = project(validator, projector, raw)
                if actual != expected:
                    raise RuntimeError(f"{name}: projected image differs")
                if wasm:
                    samples.append((run(validator, raw) + raw, expected, name))
                count += 1
    if wasm:
        frames = b"".join(struct.pack("<I", len(blob)) + blob for blob, _, _ in samples)
        done = subprocess.run(["node", str(ROOT / "tests/tessera_body_projector_wasm.mjs")],
                              input=frames, capture_output=True, timeout=180, check=True)
        at = 0
        for _, expected, name in samples:
            if at + 4 > len(done.stdout):
                raise RuntimeError("WebAssembly returned a partial projection header")
            size = struct.unpack_from("<I", done.stdout, at)[0]
            at += 4
            actual = done.stdout[at:at + size]
            at += size
            if actual != expected:
                raise RuntimeError(f"{name}: WebAssembly image differs")
        if at != len(done.stdout):
            raise RuntimeError("WebAssembly returned extra projection bytes")
    descriptor = bytearray(run(validator, raw))
    descriptor[0] = 0
    if run(projector, descriptor + raw):
        raise RuntimeError("projector accepted a refusal descriptor")
    descriptor[0] = 1
    struct.pack_into("<Q", descriptor, 88, 1 << 40)
    if run(projector, descriptor + raw):
        raise RuntimeError("projector accepted an out-of-range cell count")
    print(f"RESULT PASS {count} exact {'ELF/Python' if arguments[2] == '--elf' else 'PE/C-loader'} images projected in Tessera{' and WebAssembly' if wasm else ''}")


if __name__ == "__main__":
    main()
