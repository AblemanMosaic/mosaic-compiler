"""Replay a complete qualification job in one Tessera carrier process."""
from __future__ import annotations

import ctypes as C
import hashlib
import os
import struct
import sys
from pathlib import Path

from native_body_runner import ROOT, run
from native_body_runner_corpus import RecordingPlatform, U, jobs_of

REPLY = 1056


class SequencePlatform(RecordingPlatform):
    def __init__(self, job, image, cells):
        super().__init__(job, image, cells)
        self.tapes: list[tuple[list[bytes], bytes]] = []

    def end_frame(self):
        self.tapes.append((self.records, bytes(self.payload)))
        self.records = []
        self.payload = bytearray()


def main():
    if len(sys.argv) != 4:
        raise SystemExit("usage: native_sequence_runner_corpus.py COMPILER VALIDATOR PROJECTOR")
    compiler, validator, projector = (Path(x).resolve() for x in sys.argv[1:])
    folder = (ROOT / "build/native-no-gcc/control" if os.name == "nt" else
              ROOT / "build/linux-no-gcc-host")
    jobs = list(jobs_of(folder / "jobs.txt"))
    job = jobs[0 if os.name == "nt" else 1]
    if len(job["frames"]) != 20 or job["table"] != "full":
        raise RuntimeError("selected qualification job differs")
    if os.name == "nt":
        from python_carrier import Image, c_bytes
        from python_pe_tessera_carrier import run_job
        raw = job["path"].with_suffix(".exe").read_bytes()
        bridge_image = Image(c_bytes("mosaic-bridge-bytes.h", windows=True))
        bridge = C.WINFUNCTYPE(U, C.c_void_p, C.POINTER(U), U,
                              C.POINTER(U))(bridge_image.address)
        try:
            reference = run_job(job, raw, bridge, validator, projector, SequencePlatform)
        finally:
            bridge_image.close()
    else:
        from python_linux_elf import run_job
        raw = Path(str(job["path"]).removesuffix(".image") + ".elf").read_bytes()
        reference = run_job(job, raw, validator, projector, SequencePlatform)
    platform = RecordingPlatform.last
    if platform is None or len(platform.tapes) != 20 or reference["problems"]:
        raise RuntimeError("independent carrier did not record all frames")
    descriptor = run(validator, raw)
    projected = run(projector, descriptor + raw)
    work = ROOT / ("build/native-sequence-corpus-win64" if os.name == "nt" else
                   "build/native-sequence-corpus-linux")
    work.mkdir(parents=True, exist_ok=True)
    suffix = ".exe" if os.name == "nt" else ""
    runner = work / ("native_sequence_runner" + suffix)
    runner.write_bytes(run(compiler, (ROOT / "apps/native_sequence_runner.hlir").read_bytes()))
    if os.name != "nt": os.chmod(runner, 0o755)
    desc_path, image_path = work / "descriptor.bin", work / "projected.bin"
    desc_path.write_bytes(descriptor)
    image_path.write_bytes(projected)
    args: list[Path] = []
    counts = []
    for k, (frame, (records, payload)) in enumerate(zip(job["frames"], platform.tapes)):
        input_path, tape_path = work / f"input{k}.bin", work / f"tape{k}.bin"
        input_path.write_bytes(bytes.fromhex(frame) if frame != "-" else b"")
        tape_path.write_bytes(struct.pack("<3Q", 6, len(records), len(payload)) +
                              b"".join(records) + payload.ljust((len(payload) + 7) & ~7, b"\0"))
        if k == 0:
            args.extend((input_path, desc_path, image_path, tape_path))
        else:
            args.extend((input_path, tape_path))
        counts.append(len(records))
    answer = run(runner, args=[str(p) for p in args])
    total = struct.unpack_from("<Q", descriptor, 88)[0]
    chunks = (total + 124) // 125
    if len(answer) != REPLY * (20 + chunks):
        raise RuntimeError(f"Tessera carrier returned {len(answer)} bytes for 20 frames")
    for k, ((halt_ref, left_ref, output_ref), expected_calls) in enumerate(
            zip(reference["frames"], counts)):
        row = answer[k * REPLY:(k + 1) * REPLY]
        ok, length, left, halt, calls, problems, frame = struct.unpack_from("<7Q", row)
        expected = bytes.fromhex(output_ref)
        if ((ok, left, halt, calls, problems, frame) !=
                (1, int(left_ref), halt_ref, expected_calls, 0, k) or
                (halt_ref == 0 and
                 (length != len(expected) or row[56:56 + length] != expected))):
            raise RuntimeError(f"qualification frame {k} differed: "
                               f"{(ok, length, left, halt, calls, problems, frame)} "
                               f"expected {(halt_ref, left_ref, expected_calls)}")
    body = bytearray()
    for k in range(chunks):
        row = answer[(20 + k) * REPLY:(21 + k) * REPLY]
        mark, length, offset = struct.unpack_from("<3Q", row)
        if mark != 2 or offset != len(body) // 8 or length > 1000:
            raise RuntimeError("Tessera carrier body dump differs")
        body.extend(row[56:56 + length])
    if len(body) != total * 8:
        raise RuntimeError("Tessera carrier body dump length differs")
    hashes = [hashlib.sha256(body[at:at + n]).hexdigest()
              for at, n, _ in job["arenas"]]
    if hashes != reference["arenas"]:
        raise RuntimeError("Tessera carrier kept arena digests differ")
    print(f"RESULT PASS complete Tessera qualification job on {sys.platform}: "
          f"20 kept frames, {sum(counts)} callbacks, output, fuel, halt and arenas")


if __name__ == "__main__":
    main()
