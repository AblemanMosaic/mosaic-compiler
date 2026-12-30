"""Exercise large indexed callback tapes through the standalone Tessera runner."""
from __future__ import annotations

import os
import struct
import sys
from pathlib import Path

from native_body_runner import ROOT, run

CALLS = 920
REGION = 9600
PAYLOAD = bytes(REGION) + b"A" * REGION


def replay(compiler: Path, validator: Path, projector: Path, runner: Path,
           work: Path, source_name: str, records: bytes, payload: bytes,
           suffix: str, incoming: bytes = b"") -> tuple[int, int, bytes, int, int]:
    raw = run(compiler, (ROOT / "tests" / source_name).read_bytes())
    descriptor = run(validator, raw)
    if len(descriptor) != 120 or descriptor[0] != 1:
        raise RuntimeError(f"{source_name}: validator refused")
    projected = run(projector, descriptor + raw)
    stem = work / (source_name.replace(".hlir", "") + suffix)
    args = [stem.with_suffix(".in"), stem.with_suffix(".desc"),
            stem.with_suffix(".image"), stem.with_suffix(".callback")]
    for path, content in zip(args[:3], (incoming, descriptor, projected)):
        path.write_bytes(content)
    count = len(records) // 512
    if count * 512 != len(records):
        raise RuntimeError("incomplete callback record")
    args[3].write_bytes(struct.pack("<3Q", 6, count, len(payload)) + records +
                        payload.ljust((len(payload) + 7) & ~7, b"\0"))
    answer = run(runner, args=[str(a) for a in args])
    if len(answer) != 88:
        raise RuntimeError("stream runner reply size differs")
    ok, size, _, halt = struct.unpack_from("<4Q", answer)
    calls, problems = struct.unpack_from("<2Q", answer, 64)
    return ok, halt, answer[32:32 + size], calls, problems


def stream_records(bad_tick: bool = False) -> bytes:
    records = bytearray(CALLS * 512)
    struct.pack_into("<Q", records, 8, REGION)
    struct.pack_into("<2Q", records, 40, 1, 1)
    struct.pack_into("<5Q", records, 20 * 8, 0, 0, 136, REGION, 0)
    struct.pack_into("<6Q", records, 40 * 8, 2, 136, REGION, REGION, REGION, 0)
    for k in range(1, CALLS):
        at = k * 512
        struct.pack_into("<4Q", records, at, 1, 1, 0, 1)
        struct.pack_into("<Q", records, at + 8 * 8,
                         k - 1 + (1 if bad_tick and k == 500 else 0))
    return bytes(records)


def region_records() -> tuple[bytes, bytes]:
    payload = b"A" + bytes(3) + b"B" + bytes(7) + b"CD"
    record = bytearray(512)
    struct.pack_into("<Q", record, 8, 42)
    struct.pack_into("<4Q", record, 24, 2, 2, 2, 2)
    struct.pack_into("<2Q", record, 8 * 8, 7,
                     struct.unpack("<Q", struct.pack("<d", 1.5))[0])
    struct.pack_into("<5Q", record, 20 * 8, 2, 0, 136, 4, 0)
    struct.pack_into("<5Q", record, 25 * 8, 4, 0, 144, 8, 4)
    struct.pack_into("<6Q", record, 40 * 8, 6, 152, 4, 1, 12, 0)
    struct.pack_into("<6Q", record, 46 * 8, 8, 160, 8, 1, 13, 0)
    return bytes(record), payload


def max_region_records() -> tuple[bytes, bytes]:
    payload = b"A\0\0\0B\0\0\0C\0\0\0D\0\0\0EFGH"
    record = bytearray(512)
    struct.pack_into("<Q", record, 8, 123)
    struct.pack_into("<4Q", record, 24, 12, 0, 4, 4)
    struct.pack_into("<12Q", record, 8 * 8, *range(1, 13))
    for k in range(4):
        struct.pack_into("<5Q", record, (20 + 5 * k) * 8,
                         12 + 2 * k, 0, 136 + 8 * k, 4, 4 * k)
        struct.pack_into("<6Q", record, (40 + 6 * k) * 8,
                         20 + 2 * k, 168 + 8 * k, 4, 1, 16 + k, 0)
    return bytes(record), payload


def main() -> None:
    if len(sys.argv) != 4:
        raise SystemExit("usage: native_body_runner_stream.py COMPILER VALIDATOR PROJECTOR")
    compiler, validator, projector = (Path(arg).resolve() for arg in sys.argv[1:])
    work = ROOT / ("build/native-body-runner-stream-win64" if os.name == "nt"
                   else "build/native-body-runner-stream-linux")
    work.mkdir(parents=True, exist_ok=True)
    runner = work / ("native_body_runner.exe" if os.name == "nt" else "native_body_runner")
    runner.write_bytes(run(compiler, (ROOT / "apps/native_body_runner.hlir").read_bytes()))
    if os.name != "nt": os.chmod(runner, 0o755)
    good = replay(compiler, validator, projector, runner, work,
                  "native_exec_callback_stream.hlir", stream_records(), PAYLOAD, "_good")
    expected = b"AA" + bytes(6) + struct.pack("<Q", CALLS - 1)
    if good != (1, 0, expected, CALLS, 0):
        raise RuntimeError(f"Tessera stream replay differed: {good}")
    bad = replay(compiler, validator, projector, runner, work,
                 "native_exec_callback_stream.hlir", stream_records(True), PAYLOAD, "_bad")
    if bad[0] != 0 or bad[4] == 0:
        raise RuntimeError("wrong stream argument was not refused")
    records, payload = region_records()
    regions = replay(compiler, validator, projector, runner, work,
                     "native_exec_callback_regions.hlir", records, payload, "_good")
    if regions != (1, 0, b"CD" + bytes(6) + struct.pack("<Q", 42), 1, 0):
        raise RuntimeError(f"multiple-region Tessera replay differed: {regions}")
    wrong_payload = b"Z" + payload[1:]
    wrong_read = replay(compiler, validator, projector, runner, work,
                        "native_exec_callback_regions.hlir", records, wrong_payload, "_bad")
    if wrong_read[0] != 0 or wrong_read[4] == 0:
        raise RuntimeError("wrong stream read bytes were not refused")
    records, payload = max_region_records()
    maximum = replay(compiler, validator, projector, runner, work,
                     "native_exec_callback_max_regions.hlir", records, payload, "_good")
    if maximum != (1, 0, b"EFGH" + bytes(4) + struct.pack("<Q", 123), 1, 0):
        raise RuntimeError(f"maximum-region Tessera replay differed: {maximum}")
    quiet = replay(compiler, validator, projector, runner, work,
                   "native_exec_callback_zero.hlir", b"", b"", "_quiet", b"\0")
    if quiet != (1, 0, struct.pack("<Q", 85), 0, 0):
        raise RuntimeError(f"zero-callback frame differed: {quiet}")
    unexpected = replay(compiler, validator, projector, runner, work,
                        "native_exec_callback_zero.hlir", b"", b"", "_unexpected", b"\1")
    if unexpected[0] != 0 or unexpected[3] != 1 or unexpected[4] == 0:
        raise RuntimeError(f"unexpected callback was not refused: {unexpected}")
    print(f"RESULT PASS Tessera stream runner on {sys.platform}: 920 calls, 9600-byte region, four regions each way, zero-call frames, refusals")


if __name__ == "__main__":
    main()
