"""Replay a real qualification frame through the no-C Tessera carrier stage."""
from __future__ import annotations

import ctypes as C
import os
import struct
import sys
from pathlib import Path

from native_body_runner import ROOT, run

sys.path.insert(0, str(ROOT / "native"))
from python_carrier import Platform, jobs_of  # noqa: E402

U = C.c_uint64


class RecordingPlatform(Platform):
    last: RecordingPlatform | None = None

    def __init__(self, job, image, cells):
        super().__init__(job, image, cells)
        self.records: list[bytes] = []
        self.payload = bytearray()
        RecordingPlatform.last = self

    def call(self, index, regs, stack):
        name, source, params, result_kind, reads, offset, length, writes = self.job["binds"][index]
        params = "" if params == "-" else params
        def slot(k): return regs[k] if k < 4 else stack[k - 4]
        words = [0] * 64
        words[0] = index
        words[2] = int(result_kind == "f")
        words[3] = len(params)
        words[4] = sum(1 << k for k, kind in enumerate(params[:4]) if kind == "f")
        words[5] = int(reads >= 0)
        words[6] = int(bool(source) and writes >= 0)
        for k, kind in enumerate(params):
            words[8 + k] = regs[4 + k] if kind == "f" and k < 4 else slot(k)
        at = len(params)
        if reads >= 0:
            pointer, extent = slot(at), slot(at + 1)
            expected = ((self.image.address + self.job["data_offset"]) if reads else
                        C.addressof(self.cells)) + offset
            if pointer != expected or extent != length:
                raise RuntimeError(f"{name}: reference read pointer differs")
            words[20:25] = [at, reads, self.job["data_offset"] + offset if reads else offset,
                            extent, len(self.payload)]
            self.payload.extend(C.string_at(pointer, extent))
            at += 2
        super().call(index, regs, stack)
        words[1] = regs[9] if result_kind == "f" else regs[8]
        if source and writes >= 0:
            arena_at, capacity, _ = self.job["arenas"][writes]
            pointer, extent = slot(at), slot(at + 1)
            if pointer != C.addressof(self.cells) + arena_at or extent != capacity:
                raise RuntimeError(f"{name}: reference write pointer differs")
            fill = min(words[1], capacity) if words[1] <= capacity else 0
            words[40:46] = [at, arena_at, capacity, fill, len(self.payload), 0]
            self.payload.extend(C.string_at(pointer, fill))
        self.records.append(struct.pack("<64Q", *words))


def main():
    if len(sys.argv) != 4:
        raise SystemExit("usage: native_body_runner_corpus.py COMPILER VALIDATOR PROJECTOR")
    compiler, validator, projector = (Path(x).resolve() for x in sys.argv[1:])
    folder = (ROOT / "build/native-no-gcc/control" if os.name == "nt" else
              ROOT / "build/linux-no-gcc-host")
    job = next(jobs_of(folder / "jobs.txt"))
    job = {**job, "frames": job["frames"][:1]}
    if os.name == "nt":
        from python_carrier import Image, c_bytes
        from python_pe_tessera_carrier import run_job, validated_image
        raw = job["path"].with_suffix(".exe").read_bytes()
        bridge_image = Image(c_bytes("mosaic-bridge-bytes.h", windows=True))
        bridge = C.WINFUNCTYPE(U, C.c_void_p, C.POINTER(U), U,
                              C.POINTER(U))(bridge_image.address)
        try:
            reference = run_job(job, raw, bridge, validator, projector, RecordingPlatform)
        finally:
            bridge_image.close()
        projected, _ = validated_image(raw, validator, projector)
    else:
        from python_linux_elf import run_job
        raw = Path(str(job["path"]).removesuffix(".image") + ".elf").read_bytes()
        reference = run_job(job, raw, validator, projector, RecordingPlatform)
        descriptor = run(validator, raw)
        projected = run(projector, descriptor + raw)
    platform = RecordingPlatform.last
    if platform is None or not 0 < len(platform.records) <= 1024 or reference["problems"]:
        raise RuntimeError("reference frame did not provide a valid callback tape")
    descriptor = run(validator, raw)
    work = ROOT / ("build/native-body-runner-corpus-win64" if os.name == "nt" else
                   "build/native-body-runner-corpus-linux")
    work.mkdir(parents=True, exist_ok=True)
    runner = work / ("native_body_runner.exe" if os.name == "nt" else "native_body_runner")
    runner.write_bytes(run(compiler, (ROOT / "apps/native_body_runner.hlir").read_bytes()))
    if os.name != "nt": os.chmod(runner, 0o755)
    incoming = bytes.fromhex(job["frames"][0]) if job["frames"][0] != "-" else b""
    files = [work / name for name in ("input.bin", "descriptor.bin", "projected.bin", "callbacks.bin")]
    tape = (struct.pack("<3Q", 6, len(platform.records), len(platform.payload)) +
            b"".join(platform.records) + bytes(platform.payload).ljust(
                (len(platform.payload) + 7) & ~7, b"\0"))
    for path, data in zip(files, (incoming, descriptor, projected, tape)):
        path.write_bytes(data)
    answer = run(runner, args=[str(path) for path in files])
    if len(answer) != 88:
        raise RuntimeError("Tessera carrier reply length differs")
    ok, count, left, halt = struct.unpack_from("<4Q", answer)
    calls, problems = struct.unpack_from("<2Q", answer, 64)
    expected_halt, expected_left, expected_output = reference["frames"][0]
    expected = bytes.fromhex(expected_output)
    if ((ok, count, left, halt, calls, problems) !=
            (1, len(expected), int(expected_left), expected_halt,
             reference["calls"], 0) or
            answer[32:32 + min(count, 32)] != expected[:32]):
        raise RuntimeError("Tessera corpus frame differs from independent Python reference: "
                           f"{(ok, count, left, halt, calls, problems)}")
    indexed = next((k for k, record in enumerate(platform.records)
                    if struct.unpack_from("<Q", record, 24)[0]), None)
    if indexed is None:
        raise RuntimeError("reference frame has no scalar callback to challenge")
    wrong = bytearray(tape)
    at = 24 + indexed * 512 + 8 * 8
    struct.pack_into("<Q", wrong, at, struct.unpack_from("<Q", wrong, at)[0] ^ 1)
    files[3].write_bytes(wrong)
    refused = run(runner, args=[str(path) for path in files])
    if len(refused) != 88 or struct.unpack_from("<Q", refused)[0] != 0 or not struct.unpack_from("<Q", refused, 72)[0]:
        raise RuntimeError("wrong real-corpus callback argument was not refused")
    print(f"RESULT PASS real qualification frame: {calls} callbacks, output, fuel, halt and refusal")


if __name__ == "__main__":
    main()
