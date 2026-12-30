"""Execute all 200 typed-demo frames in the standalone Tessera carrier."""
from __future__ import annotations

import contextlib
import ctypes as C
import hashlib
import io
import json
import os
import struct
import subprocess
import sys
from pathlib import Path

from native_body_runner import ROOT, run

sys.path.insert(0, str(ROOT / "native"))
from python_carrier import jobs_of  # noqa: E402
from native_tape import pack_frame  # noqa: E402

REPLY = 1056


def main():
    if len(sys.argv) != 4:
        raise SystemExit("usage: native_sequence_typed.py COMPILER VALIDATOR PROJECTOR")
    windows = os.name == "nt"
    compiler, validator, projector = (Path(x).resolve() for x in sys.argv[1:])
    source = (ROOT / "tests/modules/platform_demo.hlir").read_bytes()
    raw = run(compiler, source)
    descriptor = run(validator, raw)
    if windows:
        from python_pe_tessera_carrier import validated_image
        projected, meta = validated_image(raw, validator, projector)
        jobs_path = ROOT / "build/native-no-gcc/control/jobs.txt"
        if not jobs_path.exists():
            jobs_path = ROOT / "build/native/control/jobs.txt"
    else:
        from python_linux_elf import project_elf
        projected, meta = project_elf(raw)
        if run(projector, descriptor + raw) != projected:
            raise RuntimeError("typed Linux ELF projection differs")
        jobs_path = ROOT / "build/linux-no-gcc-host/jobs.txt"
    job = next(j for j in jobs_of(jobs_path) if j["binds"] and j["binds"][0][0] == "gfx_upload")
    job = {**job, "data_offset": meta["data_offset"]}
    if (job["fuel"], job["input"], job["total"], job["host_cell"]) != (
            meta["fuel"], meta["input"], meta["total"], meta["host_cell"]):
        raise RuntimeError("typed demo job metadata differs")
    work = ROOT / "build/native-sequence-typed"
    work.mkdir(parents=True, exist_ok=True)
    native = work / ("demo.exe" if windows else "demo.elf")
    native.write_bytes(raw)
    trace = io.StringIO()
    final_cells = b""

    def final_frame(index, cells):
        nonlocal final_cells
        if index == 199:
            final_cells = C.string_at(C.addressof(cells), job["total"] * 8)

    if windows:
        from python_tessera_typed_demo import run as typed_reference
        with contextlib.redirect_stdout(trace):
            typed_reference(native, validator, projector, meta["fuel"], meta["input"],
                            meta["total"], meta["host_cell"], frame_hook=final_frame)
        if not final_cells:
            raise RuntimeError("typed reference did not retain final cells")
    wasm = work / "demo.wasm"
    wasm.write_bytes(run(compiler, b"(target wasm)\n" + source))
    trace_path = work / "wasm-trace.json"
    cells_path = work / "wasm-cells.bin"
    external = subprocess.run(["node", str(ROOT / "native/typed_demo.mjs"), str(wasm),
                               str(meta["fuel"]), str(meta["input"]), str(trace_path),
                               str(cells_path), str(meta["total"])],
                              capture_output=True, text=True, check=True, timeout=60)
    if windows and trace.getvalue() != external.stdout:
        raise RuntimeError("typed Python and WebAssembly references differ")
    if not windows:
        trace.write(external.stdout)
    if windows and len(final_cells) != meta["total"] * 8:
        raise RuntimeError("typed reference cell extent differs")
    wasm_cells = cells_path.read_bytes()
    wasm_job = next(j for j in json.loads(jobs_path.with_name("jobs.json").read_text())
                    if j["id"] == job["id"])
    wasm_hashes = [hashlib.sha256(wasm_cells[a["offset"]:a["offset"] + a["bytes"]]).hexdigest()
                   for a in wasm_job["arenas"]]
    wasm_trace = json.loads(trace_path.read_text())
    if len(wasm_trace) != 200:
        raise RuntimeError("typed WebAssembly trace frame count differs")
    tapes = [pack_frame(job, frame) for frame in wasm_trace]
    runs = [line.split() for line in trace.getvalue().splitlines() if line.startswith("run ")]
    if len(runs) != 200:
        raise RuntimeError("typed reference run count differs")
    runner = work / ("native_sequence_runner.exe" if windows else "native_sequence_runner")
    runner.write_bytes(run(compiler, (ROOT / "apps/native_sequence_runner.hlir").read_bytes()))
    if not windows:
        os.chmod(runner, 0o755)
    (work / "descriptor.bin").write_bytes(descriptor)
    (work / "projected.bin").write_bytes(projected)
    args = []
    counts = []
    for k, (records, payload) in enumerate(tapes):
        input_name, tape_name = f"i{k}", f"t{k}"
        (work / input_name).write_bytes(struct.pack("<Q", k))
        (work / tape_name).write_bytes(struct.pack("<3Q", 6, len(records), len(payload)) +
                                       b"".join(records) + payload.ljust((len(payload) + 7) & ~7, b"\0"))
        if k == 0:
            args.extend((input_name, "descriptor.bin", "projected.bin", tape_name))
        else:
            args.extend((input_name, tape_name))
        counts.append(len(records))
    result = subprocess.run([str(runner), *args], cwd=work, capture_output=True, timeout=120)
    if result.returncode:
        raise RuntimeError(f"Tessera typed carrier exited {result.returncode}")
    chunks = (meta["total"] + 124) // 125
    if len(result.stdout) != (200 + chunks) * REPLY:
        raise RuntimeError(f"typed carrier reply extent differs: {len(result.stdout)}")
    for k, (parts, expected_calls) in enumerate(zip(runs, counts)):
        row = result.stdout[k * REPLY:(k + 1) * REPLY]
        ok, length, left, halt, calls, problems, frame = struct.unpack_from("<7Q", row)
        if ((ok, length, left, halt, calls, problems, frame, row[56:56 + length].hex()) !=
            (1, int(parts[1]), int(parts[2]), 0, expected_calls, 0, k, parts[3])):
            raise RuntimeError(f"typed Tessera frame {k} differs")
    body = bytearray()
    for k in range(chunks):
        row = result.stdout[(200 + k) * REPLY:(201 + k) * REPLY]
        mark, length, offset = struct.unpack_from("<3Q", row)
        if mark != 2 or offset != len(body) // 8:
            raise RuntimeError("typed Tessera body dump differs")
        body.extend(row[56:56 + length])
    hashes = [hashlib.sha256(body[at:at + n]).hexdigest() for at, n, _ in job["arenas"]]
    expected = ([hashlib.sha256(final_cells[at:at + n]).hexdigest()
                 for at, n, _ in job["arenas"]] if windows else wasm_hashes)
    if hashes != expected:
        raise RuntimeError("typed Tessera arena digests differ")
    if windows and hashes != wasm_hashes:
        raise RuntimeError("typed native and WebAssembly arena digests differ")
    print(f"RESULT PASS typed Tessera sequence on {sys.platform}: 200 frames, "
          f"{sum(counts)} callbacks, {len(hashes)} arena digests, WebAssembly reference")


if __name__ == "__main__":
    main()
