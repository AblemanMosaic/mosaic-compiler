"""Run validated compiler output through a standalone Windows Tessera binding."""
from __future__ import annotations

import struct
import sys
from pathlib import Path

from native_exec_linux_system import ROOT, run, source, with_window


def main() -> None:
    if sys.platform != "win32" or len(sys.argv) != 4:
        raise SystemExit("usage on Windows: native_exec_win64_system.py COMPILER VALIDATOR PROJECTOR")
    compiler, validator, projector = (Path(arg).resolve() for arg in sys.argv[1:])
    work = ROOT / "build/native-exec-system-win64"
    work.mkdir(parents=True, exist_ok=True)
    for name, incoming, want_halt, want_output in (
        ("02_bytes.hlir", b"abcd", 0, b"dcba"),
        ("13_require.hlir", b"", 12, b""),
    ):
        raw = run(compiler, (ROOT / "examples" / name).read_bytes())
        descriptor = run(validator, raw)
        if len(descriptor) != 120 or descriptor[:8] != b"\x01" + bytes(7):
            raise RuntimeError(f"{name}: validator refused")
        projected = run(projector, descriptor + raw)
        meta = struct.unpack_from("<14Q", descriptor, 8)
        cells, fuel, input_cells, output_cells = meta[10:14]
        if len(incoming) > input_cells:
            raise RuntimeError(f"{name}: input exceeds {input_cells} cells")
        module = source(len(projected), cells, len(projected) - 32, fuel,
                        incoming, input_cells, output_cells)
        program = work / name.replace(".hlir", ".exe")
        (work / (program.stem + ".in")).write_bytes(projected)
        (work / (program.stem + ".hlir")).write_bytes(module)
        program.write_bytes(run(compiler, module))
        answer = run(program, projected)
        if len(answer) != 64:
            raise RuntimeError(f"{name}: short carrier output")
        ok, result_len, remaining, halt = struct.unpack_from("<4Q", answer)
        actual = answer[32:32 + result_len] if halt == 0 and result_len <= output_cells else b""
        if (ok, halt, actual) != (1, want_halt, want_output) or remaining > fuel:
            raise RuntimeError(f"{name}: {(ok, halt, actual, remaining)}")
        if name == "02_bytes.hlir":
            mixed = work / "mixed_window_native.exe"
            mixed.write_bytes(run(compiler, with_window(module)))
            if run(mixed, projected) != answer:
                raise RuntimeError("mixed window/native dispatch differs")
            rejected = work / "bad_entry.exe"
            rejected.write_bytes(run(compiler, source(len(projected), cells,
                len(projected), fuel, incoming, input_cells, output_cells)))
            if struct.unpack_from("<Q", run(rejected, projected))[0] != 0:
                raise RuntimeError("out-of-range entry was executed")
        changed = bytearray(raw)
        changed[meta[0] + meta[1] + 4] = 0xF4
        if run(validator, changed) != b"\x00\x02":
            raise RuntimeError(f"{name}: altered body was accepted")
    print("RESULT PASS Windows Tessera native_exec: successful and halted bodies, altered body refused")


if __name__ == "__main__":
    main()
