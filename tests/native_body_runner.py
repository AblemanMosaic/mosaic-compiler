"""Exercise the reusable no-C Tessera runner for validated bodies and one callback."""
from __future__ import annotations

import os
import struct
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def run(program: Path, data: bytes = b"", args: list[str] | None = None) -> bytes:
    result = subprocess.run([str(program), *(args or [])], input=data,
                            capture_output=True, timeout=30)
    if result.returncode:
        raise RuntimeError(f"{program.name}: exit {result.returncode}, {result.stderr[:200]!r}")
    return result.stdout


def main() -> None:
    if len(sys.argv) != 4:
        raise SystemExit("usage: native_body_runner.py COMPILER VALIDATOR PROJECTOR")
    compiler, validator, projector = (Path(arg).resolve() for arg in sys.argv[1:])
    work = ROOT / ("build/native-body-runner-win64" if os.name == "nt"
                   else "build/native-body-runner-linux")
    work.mkdir(parents=True, exist_ok=True)
    runner = work / ("native_body_runner.exe" if os.name == "nt" else "native_body_runner")
    runner.write_bytes(run(compiler, (ROOT / "apps/native_body_runner.hlir").read_bytes()))
    if os.name != "nt": os.chmod(runner, 0o755)
    for name, incoming, want_halt, want_output, callback_spec in (
        ("02_bytes.hlir", b"abcd", 0, b"dcba", None),
        ("13_require.hlir", b"", 12, b"", None),
        ("native_exec_callback_one.hlir", b"", 0,
         struct.pack("<Q", 0x11223344), 0x11223344),
        ("native_exec_callback_tape.hlir", b"", 0,
         struct.pack("<QQ", 0x11223344, 0x55667788),
         ((7, 0x11223344), (9, 0x55667788))),
        ("native_exec_callback_multi.hlir", b"", 0,
         struct.pack("<QQ", 0x11223344, 0x55667788),
         ((1, 0x11223344), (0, 0x55667788))),
        ("native_exec_callback_region.hlir", b"", 0, b"AB",
         ((1, b"A"), (1, b"B"))),
    ):
        source_dir = "tests" if callback_spec is not None else "examples"
        raw = run(compiler, (ROOT / source_dir / name).read_bytes())
        descriptor = run(validator, raw)
        if len(descriptor) != 120 or descriptor[:8] != b"\x01" + bytes(7):
            raise RuntimeError(f"{name}: validator refused")
        projected = run(projector, descriptor + raw)
        stem = work / name.replace(".hlir", "")
        input_file, descriptor_file, image_file = (
            stem.with_suffix(".in"), stem.with_suffix(".desc"), stem.with_suffix(".image"))
        input_file.write_bytes(incoming)
        descriptor_file.write_bytes(descriptor)
        image_file.write_bytes(projected)
        args = [str(input_file), str(descriptor_file), str(image_file)]
        if callback_spec is not None:
            callback_file = stem.with_suffix(".callback")
            if isinstance(callback_spec, int):
                callback_file.write_bytes(struct.pack("<Q", callback_spec))
            elif name == "native_exec_callback_multi.hlir":
                callback_file.write_bytes(struct.pack("<Q", len(callback_spec)) +
                                          b"".join(struct.pack("<QQ", index, response)
                                                   for index, response in callback_spec))
            elif name == "native_exec_callback_region.hlir":
                callback_file.write_bytes(struct.pack("<4Q", 4, len(callback_spec), 24, 4) +
                                          b"".join(struct.pack("<QQ", response, len(payload)) +
                                                   payload.ljust(64, b"\0")
                                                   for response, payload in callback_spec))
            else:
                callback_file.write_bytes(struct.pack("<Q", len(callback_spec)) +
                                          b"".join(struct.pack("<Q", response)
                                                   for _, response in callback_spec))
            args.append(str(callback_file))
        answer = run(runner, args=args)
        if len(answer) != 88:
            raise RuntimeError(f"{name}: runner wrote {len(answer)} bytes")
        ok, count, left, halt = struct.unpack_from("<4Q", answer)
        meta = struct.unpack_from("<14Q", descriptor, 8)
        result = answer[32:32 + count] if halt == 0 and count <= 32 else b""
        calls = struct.unpack_from("<Q", answer, 64)[0]
        arguments = struct.unpack_from("<QQ", answer, 72)
        expected_calls = (0 if callback_spec is None else 1 if isinstance(callback_spec, int)
                          else len(callback_spec))
        expected_arguments = ((callback_spec[0][0], callback_spec[1][0])
                              if isinstance(callback_spec, tuple) and
                              name != "native_exec_callback_region.hlir" else (0, 0))
        if ((ok, halt, result, calls) !=
            (1, want_halt, want_output, expected_calls)) or arguments != expected_arguments or left > meta[11]:
            raise RuntimeError(f"{name}: {(ok, halt, result, calls, arguments, left)}")
    tape = work / "native_exec_callback_tape"
    short_tape = work / "native_exec_callback_tape_short.callback"
    short_tape.write_bytes(struct.pack("<QQ", 1, 0x11223344))
    refused = run(runner, args=[str(tape.with_suffix(".in")), str(tape.with_suffix(".desc")),
                                str(tape.with_suffix(".image")), str(short_tape)])
    if len(refused) != 88 or struct.unpack_from("<Q", refused)[0] != 0 or struct.unpack_from("<Q", refused, 64)[0] != 2:
        raise RuntimeError("exhausted callback tape was not refused")
    multi = work / "native_exec_callback_multi"
    wrong_order = work / "native_exec_callback_multi_wrong.callback"
    wrong_order.write_bytes(struct.pack("<QQQQQ", 2, 0, 0x11223344, 1, 0x55667788))
    refused = run(runner, args=[str(multi.with_suffix(".in")), str(multi.with_suffix(".desc")),
                                str(multi.with_suffix(".image")), str(wrong_order)])
    if len(refused) != 88 or struct.unpack_from("<Q", refused)[0] != 0 or struct.unpack_from("<QQ", refused, 72) != (1, 0):
        raise RuntimeError("wrong binding order was not refused")
    region = work / "native_exec_callback_region"
    region_args = [str(region.with_suffix(".in")), str(region.with_suffix(".desc")),
                   str(region.with_suffix(".image"))]
    wrong_region = work / "native_exec_callback_region_wrong.callback"
    wrong_region.write_bytes(struct.pack("<4Q", 4, 2, 25, 4) +
                             b"".join(struct.pack("<QQ", 1, 1) +
                                      payload.ljust(64, b"\0") for payload in (b"A", b"B")))
    refused = run(runner, args=[*region_args, str(wrong_region)])
    if len(refused) != 88 or struct.unpack_from("<Q", refused)[0] != 0 or struct.unpack_from("<Q", refused, 72)[0] != 2:
        raise RuntimeError("wrong callback region was not refused")
    short_region = work / "native_exec_callback_region_short.callback"
    short_region.write_bytes(struct.pack("<4Q", 4, 1, 24, 4) +
                             struct.pack("<QQ", 1, 1) + b"A".ljust(64, b"\0"))
    refused = run(runner, args=[*region_args, str(short_region)])
    if len(refused) != 88 or struct.unpack_from("<Q", refused)[0] != 0 or struct.unpack_from("<Q", refused, 72)[0] != 1:
        raise RuntimeError("exhausted callback region tape was not refused")
    generic_name = "native_exec_callback_generic.hlir"
    raw = run(compiler, (ROOT / "tests" / generic_name).read_bytes())
    descriptor = run(validator, raw)
    if len(descriptor) != 120 or descriptor[0] != 1:
        raise RuntimeError("generic callback body was refused")
    projected = run(projector, descriptor + raw)
    stem = work / generic_name.replace(".hlir", "")
    generic_args = [stem.with_suffix(".in"), stem.with_suffix(".desc"),
                    stem.with_suffix(".image")]
    for path, content in zip(generic_args, (b"", descriptor, projected)):
        path.write_bytes(content)

    def record(index: int, response: int, float_return: int,
               arguments: tuple[int, ...], float_mask: int = 0,
               read_slot: int = 16, read_at: int = 0, read_bytes: bytes = b"",
               write_slot: int = 16, write_at: int = 0, write_cap: int = 0,
               write_bytes: bytes = b"", read_base: int = 0) -> bytes:
        words = [0] * 93
        words[:13] = (index, response, float_return, len(arguments), float_mask,
                      read_slot, read_at, len(read_bytes), write_slot, write_at,
                      write_cap, len(write_bytes), read_base)
        words[13:13 + len(arguments)] = arguments
        for j in range(0, len(write_bytes), 8):
            words[29 + j // 8] = int.from_bytes(write_bytes[j:j + 8], "little")
        for j in range(0, len(read_bytes), 8):
            words[61 + j // 8] = int.from_bytes(read_bytes[j:j + 8], "little")
        return struct.pack("<93Q", *words)

    float_bits = struct.unpack("<Q", struct.pack("<d", 1.5))[0]
    good_records = (
        record(0, float_bits, 1, ()),
        record(1, 2, 0, (2,), read_slot=1, read_at=136,
               read_bytes=bytes(4), write_slot=3, write_at=136,
               write_cap=4, write_bytes=b"AB"),
        record(2, 0, 0, (float_bits,), float_mask=1,
               read_slot=1, read_at=136, read_bytes=b"AB\0\0"),
    )

    def replay(records: tuple[bytes, ...], suffix: str) -> tuple[int, int, bytes, int, int]:
        callback = stem.with_name(stem.name + suffix).with_suffix(".callback")
        callback.write_bytes(struct.pack("<QQ", 5, len(records)) + b"".join(records))
        answer = run(runner, args=[*(str(a) for a in generic_args), str(callback)])
        if len(answer) != 88:
            raise RuntimeError("generic runner reply size differs")
        ok, count, _, halt = struct.unpack_from("<4Q", answer)
        calls, problems = struct.unpack_from("<QQ", answer, 64)
        return ok, halt, answer[32:32 + count], calls, problems

    good = replay(good_records, "_good")
    if good != (1, 0, struct.pack("<Q", float_bits) + b"AB", 3, 0):
        raise RuntimeError(f"generic callback replay differed: {good}")
    wrong_argument = bytearray(good_records[1])
    struct.pack_into("<Q", wrong_argument, 13 * 8, 3)
    bad_arg = replay((good_records[0], bytes(wrong_argument), good_records[2]), "_bad_arg")
    if bad_arg[0] != 0 or bad_arg[4] == 0:
        raise RuntimeError("wrong generic scalar argument was not refused")
    wrong_binding = bytearray(good_records[0])
    struct.pack_into("<Q", wrong_binding, 0, 1)
    bad_binding = replay((bytes(wrong_binding), good_records[1], good_records[2]), "_bad_binding")
    if bad_binding[0] != 0 or bad_binding[4] == 0:
        raise RuntimeError("wrong generic binding index was not refused")
    wrong_read = bytearray(good_records[2])
    wrong_read[61 * 8:61 * 8 + 2] = b"AC"
    bad_read = replay((good_records[0], good_records[1], bytes(wrong_read)), "_bad_read")
    if bad_read[0] != 0 or bad_read[4] == 0:
        raise RuntimeError("wrong generic read bytes were not refused")
    short = replay(good_records[:2], "_short")
    if short[0] != 0 or short[3] != 3 or short[4] == 0:
        raise RuntimeError("exhausted generic callback tape was not refused")
    stack_name = "native_exec_callback_stack.hlir"
    raw = run(compiler, (ROOT / "tests" / stack_name).read_bytes())
    descriptor = run(validator, raw)
    if len(descriptor) != 120 or descriptor[0] != 1:
        raise RuntimeError("mixed stack callback body was refused")
    projected = run(projector, descriptor + raw)
    stem = work / stack_name.replace(".hlir", "")
    generic_args = [stem.with_suffix(".in"), stem.with_suffix(".desc"),
                    stem.with_suffix(".image")]
    for path, content in zip(generic_args, (b"", descriptor, projected)):
        path.write_bytes(content)
    float_bits_2 = struct.unpack("<Q", struct.pack("<d", 2.5))[0]
    stack_record = record(0, 99, 0,
                          (11, float_bits, 33, float_bits_2, 55, 66, 77, 88),
                          float_mask=0b1010)
    stacked = replay((stack_record,), "_stack")
    if stacked != (1, 0, struct.pack("<Q", 99), 1, 0):
        raise RuntimeError(f"mixed register and stack replay differed: {stacked}")
    data_name = "native_exec_callback_data.hlir"
    raw = run(compiler, (ROOT / "tests" / data_name).read_bytes())
    descriptor = run(validator, raw)
    if len(descriptor) != 120 or descriptor[0] != 1:
        raise RuntimeError("constant data callback body was refused")
    projected = run(projector, descriptor + raw)
    marker = b"byte-marker-297"
    marker_at = projected.find(marker)
    if marker_at < 0 or projected.find(marker, marker_at + 1) >= 0:
        raise RuntimeError("constant data marker not unique")
    stem = work / data_name.replace(".hlir", "")
    generic_args = [stem.with_suffix(".in"), stem.with_suffix(".desc"),
                    stem.with_suffix(".image")]
    for path, content in zip(generic_args, (b"", descriptor, projected)):
        path.write_bytes(content)
    data_record = record(0, 0, 0, (15,), read_slot=1, read_at=marker_at,
                         read_bytes=marker, read_base=1)
    observed = replay((data_record,), "_data")
    if observed != (1, 0, b"\x01", 1, 0):
        raise RuntimeError(f"constant data replay differed: {observed}")
    wide_name = "native_exec_callback_wide.hlir"
    raw = run(compiler, (ROOT / "tests" / wide_name).read_bytes())
    descriptor = run(validator, raw)
    if len(descriptor) != 120 or descriptor[0] != 1:
        raise RuntimeError("wide callback body was refused")
    projected = run(projector, descriptor + raw)
    stem = work / wide_name.replace(".hlir", "")
    generic_args = [stem.with_suffix(".in"), stem.with_suffix(".desc"),
                    stem.with_suffix(".image")]
    for path, content in zip(generic_args, (b"", descriptor, projected)):
        path.write_bytes(content)
    wide_record = record(0, 1, 0, tuple(range(1, 13)), read_slot=12,
                         read_at=136, read_bytes=bytes(4), write_slot=14,
                         write_at=136, write_cap=4, write_bytes=b"Z")
    wide = replay((wide_record,), "_wide")
    if wide != (1, 0, b"Z\x01", 1, 0):
        raise RuntimeError(f"wide callback replay differed: {wide}")
    print(f"RESULT PASS reusable Tessera body runner on {sys.platform}: ten validated bodies, five callback modes")


if __name__ == "__main__":
    main()
