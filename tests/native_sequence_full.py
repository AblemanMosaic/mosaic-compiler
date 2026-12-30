"""Replay every accepted GCC-free qualification job through a Tessera carrier.

The WebAssembly reference supplies callback tapes; the retained Python
carrier supplies independent expected results. Tessera owns frame execution.
"""
from __future__ import annotations

import hashlib
import json
import os
import struct
import subprocess
import sys
from pathlib import Path

from native_body_runner import ROOT, run
from native_body_runner_corpus import jobs_of
from native_tape import pack_frame

REPLY = 1056


def main():
    if len(sys.argv) not in (4, 5, 6):
        raise SystemExit("usage: native_sequence_full.py COMPILER VALIDATOR PROJECTOR [LIMIT | --folder FOLDER]")
    compiler, validator, projector = (Path(x).resolve() for x in sys.argv[1:4])
    chosen = Path(sys.argv[5]).resolve() if len(sys.argv) == 6 and sys.argv[4] == "--folder" else None
    limit = int(sys.argv[4]) if len(sys.argv) == 5 else None
    folder = chosen or ROOT / ("build/native-no-gcc" if os.name == "nt" else "build/linux-no-gcc-host")
    job_files = ([folder / "jobs.txt"] if chosen or os.name != "nt" else
                 sorted(folder.glob("*/jobs.txt")))
    jobs = []
    for job_file in job_files:
        stored = [json.loads(line) for line in job_file.with_name("native.jsonl").read_text().splitlines()]
        wasm_path = job_file.with_name("wasm.jsonl")
        wasm = [json.loads(line) for line in wasm_path.read_text().splitlines()]
        if any("trace" not in row for row in wasm):
            traced = job_file.with_name("wasm-tape.jsonl")
            subprocess.run(["node", str(ROOT / "tests/native_reference.mjs"),
                            str(job_file.with_name("jobs.json")), str(traced)],
                           check=True, timeout=120)
            wasm = [json.loads(line) for line in traced.read_text().splitlines()]
        section = list(jobs_of(job_file))
        if ([j["id"] for j in section] != [r["id"] for r in stored] or
                [j["id"] for j in section] != [r["id"] for r in wasm]):
            raise RuntimeError(f"stored job order differs: {job_file}")
        jobs.extend(zip(section, stored, wasm))
    if limit is not None: jobs = jobs[:limit]
    work = ROOT / ("build/native-sequence-full-win64" if os.name == "nt" else
                   "build/native-sequence-full-linux")
    if chosen is not None:
        work = chosen / "replay"
    work.mkdir(parents=True, exist_ok=True)
    runner = work / ("native_sequence_runner.exe" if os.name == "nt" else
                     "native_sequence_runner")
    runner.write_bytes(run(compiler, (ROOT / "apps/native_sequence_runner.hlir").read_bytes()))
    if os.name != "nt": os.chmod(runner, 0o755)
    counts = {"jobs": 0, "frames": 0, "calls": 0, "halts": 0, "over": 0, "arenas": 0}
    for job, stored, wasm in jobs:
        for key in ("frames", "calls", "log", "log_sha256", "arenas"):
            if stored[key] != wasm[key]:
                raise RuntimeError(f"retained references differ on {key}: {job['path']}")
        raw = (job["path"].with_suffix(".exe").read_bytes() if os.name == "nt" else
               Path(str(job["path"]).removesuffix(".image") + ".elf").read_bytes())
        reference = stored
        if len(wasm["trace"]) != len(job["frames"]):
            raise RuntimeError(f"WebAssembly callback frame count differs: {job['path']}")
        descriptor = run(validator, raw)
        projected = run(projector, descriptor + raw)
        if os.name == "nt":
            from python_pe_tessera_carrier import validated_image
            checked_image, meta = validated_image(raw, validator, projector)
            if projected != checked_image:
                raise RuntimeError(f"projected PE image differs: {job['path']}")
        else:
            from python_linux_elf import project_elf
            checked_image, meta = project_elf(raw)
            if projected != checked_image:
                raise RuntimeError(f"projected ELF image differs: {job['path']}")
        job = {**job, "data_offset": meta["data_offset"]}
        tapes = [pack_frame(job, frame) for frame in wasm["trace"]]
        desc_path, image_path = work / "descriptor.bin", work / "projected.bin"
        desc_path.write_bytes(descriptor)
        image_path.write_bytes(projected)
        args: list[Path] = []
        per_frame = []
        flag = 0 if job["table"] == "full" else (321 if job["table"] == "none" else
                                                int(job["table"]) + 1)
        for k, (frame, (records, payload)) in enumerate(zip(job["frames"], tapes)):
            input_path, tape_path = work / f"input{k}.bin", work / f"tape{k}.bin"
            input_path.write_bytes(bytes.fromhex(frame) if frame != "-" else b"")
            tape_path.write_bytes(struct.pack("<4Q", 6, len(records), len(payload), flag) +
                                  b"".join(records) + payload.ljust((len(payload) + 7) & ~7, b"\0"))
            if k == 0:
                args.extend((input_path, desc_path, image_path, tape_path))
            else:
                args.extend((input_path, tape_path))
            per_frame.append(len(records))
        done = subprocess.run([str(runner), *(p.name for p in args)],
                              cwd=work, capture_output=True, timeout=120)
        if done.returncode:
            raise RuntimeError(f"Tessera sequence runner exit {done.returncode}: {job['path']}")
        answer = done.stdout
        total = struct.unpack_from("<Q", descriptor, 88)[0]
        chunks = (total + 124) // 125
        frames = len(job["frames"])
        if len(answer) != REPLY * (frames + chunks):
            raise RuntimeError(f"Tessera reply extent differs: {job['path']} "
                               f"{len(answer)} != {REPLY * (frames + chunks)}")
        for k, ((halt_ref, left_ref, output_ref), calls_ref) in enumerate(
                zip(reference["frames"], per_frame)):
            row = answer[k * REPLY:(k + 1) * REPLY]
            ok, length, left, halt, calls, problems, frame = struct.unpack_from("<7Q", row)
            output = ("" if halt else "over" if length > job["output"] else
                      row[56:56 + length].hex())
            if ((ok, left, halt, calls, problems, frame, output) !=
                    (1, int(left_ref), halt_ref, calls_ref, 0, k, output_ref)):
                raise RuntimeError(f"Tessera frame {k} differs: {job['path']} "
                                   f"{(ok, length, left, halt, calls, problems, output)} "
                                   f"!= {(halt_ref, left_ref, calls_ref, output_ref)}")
            counts["halts"] += int(halt != 0)
            counts["over"] += int(output == "over")
        body = bytearray()
        for k in range(chunks):
            row = answer[(frames + k) * REPLY:(frames + k + 1) * REPLY]
            mark, length, offset = struct.unpack_from("<3Q", row)
            if mark != 2 or offset != len(body) // 8 or length > 1000:
                raise RuntimeError(f"Tessera body dump differs: {job['path']}")
            body.extend(row[56:56 + length])
        if len(body) != total * 8:
            raise RuntimeError(f"Tessera body extent differs: {job['path']}")
        hashes = [hashlib.sha256(body[at:at + n]).hexdigest()
                  for at, n, _ in job["arenas"]]
        if hashes != reference["arenas"]:
            raise RuntimeError(f"Tessera arena digests differ: {job['path']}")
        wide = next(((k, i) for k, frame in enumerate(wasm["trace"])
                     for i, entry in enumerate(frame) if len(entry[1]) > 12), None)
        if wide is not None:
            k, i = wide
            path = work / f"tape{k}.bin"
            original = path.read_bytes()
            changed = bytearray(original)
            record_count = struct.unpack_from("<Q", changed, 8)[0]
            spill_at = struct.unpack_from("<Q", changed, 32 + 512 * i + 56)[0]
            if struct.unpack_from("<Q", changed, 32 + 512 * i + 32)[0] >> 63:
                spill_at += 32
            changed[32 + 512 * record_count + spill_at] ^= 1
            path.write_bytes(changed)
            try:
                refusal = subprocess.run([str(runner), *(p.name for p in args)], cwd=work,
                                         capture_output=True, timeout=120)
            finally:
                path.write_bytes(original)
            row = refusal.stdout[k * REPLY:(k + 1) * REPLY]
            if refusal.returncode or len(row) != REPLY or struct.unpack_from("<Q", row)[0] or \
                    struct.unpack_from("<Q", row, 40)[0] == 0:
                raise RuntimeError(f"Tessera wide scalar mismatch was not refused: {job['path']}")
        counts["jobs"] += 1
        counts["frames"] += frames
        counts["calls"] += sum(per_frame)
        counts["arenas"] += len(hashes)
        if counts["jobs"] % 100 == 0:
            print(f"... {counts['jobs']} qualification jobs matched", flush=True)
    print("RESULT_JSON " + json.dumps(counts, sort_keys=True))
    print(f"RESULT PASS Tessera full sequence carrier on {sys.platform}: "
          f"{counts['jobs']} jobs, {counts['frames']} frames, {counts['calls']} calls, "
          f"{counts['arenas']} arena digests, {counts['halts']} halts, {counts['over']} over outputs")


if __name__ == "__main__":
    main()
