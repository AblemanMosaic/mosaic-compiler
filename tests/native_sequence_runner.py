"""Check that a standalone Tessera carrier keeps body cells across frames."""
from __future__ import annotations

import os
import struct
import sys
from pathlib import Path

from native_body_runner import ROOT, run

REPLY = 1056


def main():
    if len(sys.argv) != 4:
        raise SystemExit("usage: native_sequence_runner.py COMPILER VALIDATOR PROJECTOR")
    compiler, validator, projector = (Path(x).resolve() for x in sys.argv[1:])
    work = ROOT / ("build/native-sequence-runner-win64" if os.name == "nt" else
                   "build/native-sequence-runner-linux")
    work.mkdir(parents=True, exist_ok=True)
    suffix = ".exe" if os.name == "nt" else ""
    runner = work / ("native_sequence_runner" + suffix)
    runner.write_bytes(run(compiler, (ROOT / "apps/native_sequence_runner.hlir").read_bytes()))
    if os.name != "nt": os.chmod(runner, 0o755)
    raw = run(compiler, (ROOT / "tests/native_exec_sequence.hlir").read_bytes())
    descriptor = run(validator, raw)
    if len(descriptor) != 120 or descriptor[0] != 1:
        raise RuntimeError("sequence body was refused")
    projected = run(projector, descriptor + raw)
    files = [work / name for name in ("input0.bin", "descriptor.bin", "projected.bin",
                                     "tape0.bin", "input1.bin", "tape1.bin",
                                     "input2.bin", "tape2.bin")]
    empty = struct.pack("<3Q", 6, 0, 0)
    record = bytearray(512)
    struct.pack_into("<Q", record, 8, 7)
    one = struct.pack("<3Q", 6, 1, 0) + record
    for path, data in zip(files, (b"\0", descriptor, projected, empty,
                                  b"\1", one, b"\0", empty)):
        path.write_bytes(data)
    dump_count = (struct.unpack_from("<Q", descriptor, 88)[0] + 124) // 125
    def execute():
        answer = run(runner, args=[str(path) for path in files])
        if len(answer) != (3 + dump_count) * REPLY:
            raise RuntimeError(f"sequence reply has {len(answer)} bytes")
        return [answer[k * REPLY:(k + 1) * REPLY] for k in range(3)]
    rows = execute()
    for k, (row, expected_value, expected_calls) in enumerate(zip(rows, (86, 9, 88), (0, 1, 0))):
        ok, length, left, halt, calls, problems, frame = struct.unpack_from("<7Q", row)
        if ((ok, length, halt, calls, problems, frame,
             struct.unpack_from("<Q", row, 56)[0]) !=
            (1, 8, 0, expected_calls, 0, k, expected_value) or left > 1000):
            raise RuntimeError(f"sequence frame {k} differed: "
                               f"{(ok, length, left, halt, calls, problems, frame)}")
    files[5].write_bytes(empty)
    rows = execute()
    if (struct.unpack_from("<Q", rows[1])[0] != 0 or
            struct.unpack_from("<Q", rows[1], 32)[0] != 1 or
            struct.unpack_from("<Q", rows[1], 40)[0] == 0):
        raise RuntimeError("unexpected second-frame callback was not refused")
    def one_frame(source: Path, incoming: bytes, tape: bytes, stem: str) -> bytes:
        body = run(compiler, source.read_bytes())
        checked = run(validator, body)
        image = run(projector, checked + body)
        paths = [work / (stem + part) for part in (".in", ".desc", ".image", ".tape")]
        for path, data in zip(paths, (incoming, checked, image, tape)):
            path.write_bytes(data)
        reply = run(runner, args=[str(path) for path in paths])
        chunks = (struct.unpack_from("<Q", checked, 88)[0] + 124) // 125
        if len(reply) != (1 + chunks) * REPLY:
            raise RuntimeError(f"{stem}: one-frame reply differs")
        return reply[:REPLY]
    missing = one_frame(ROOT / "tests/native_exec_callback_multi.hlir", b"",
                        struct.pack("<4Q", 6, 0, 0, 2), "missing-binding")
    if (struct.unpack_from("<Q", missing)[0] != 1 or
            struct.unpack_from("<Q", missing, 24)[0] != 11 or
            struct.unpack_from("<2Q", missing, 32) != (0, 0)):
        raise RuntimeError("missing binding was not reproduced")
    no_table = one_frame(ROOT / "tests/native_exec_callback_multi.hlir", b"",
                         struct.pack("<4Q", 6, 0, 0, 321), "no-table")
    if (struct.unpack_from("<Q", no_table)[0] != 1 or
            struct.unpack_from("<Q", no_table, 24)[0] != 11 or
            struct.unpack_from("<2Q", no_table, 32) != (0, 0)):
        raise RuntimeError("null host table was not reproduced")
    sealed = one_frame(ROOT / "examples/02_bytes.hlir", b"abcd", empty, "sealed")
    if (struct.unpack_from("<4Q", sealed)[:2] != (1, 4) or
            sealed[56:60] != b"dcba" or
            struct.unpack_from("<2Q", sealed, 32) != (0, 0)):
        raise RuntimeError("sealed body was not reproduced")
    print(f"RESULT PASS Tessera sequence runner on {sys.platform}: three kept frames, missing and null bindings, sealed body, refusal")


if __name__ == "__main__":
    main()
