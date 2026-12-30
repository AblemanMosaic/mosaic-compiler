"""Run validated compiler output through a standalone Tessera native_exec binding."""
from __future__ import annotations

import os
import struct
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def run(program: Path, data: bytes) -> bytes:
    result = subprocess.run([str(program)], input=data, capture_output=True, timeout=30)
    if result.returncode:
        raise RuntimeError(f"{program.name}: exit {result.returncode}, {result.stderr[:200]!r}")
    return result.stdout


def source(image_size: int, cells: int, entry: int, fuel: int, incoming: bytes,
           input_cells: int, output_cells: int) -> bytes:
    state_cells = 4 + cells + 2
    initial = "\n".join(
        f"   (put state word (u64 {4 + i}) (u64 {byte}))"
        for i, byte in enumerate(incoming)
    )
    return f"""(module native_exec_system (profile sh2) (entry main) (fuel 2000000)
 (effects system) (input 1) (output 1)
 (arena image {image_size} (bytes))
 (arena outgoing 64 (bytes))
 (arena state {state_cells} (record (word u64)))
 (bind console_read (class source) (params) (returns u64) (writes image))
 (bind console_write (class source) (params) (returns u64) (reads outgoing))
 (bind native_exec (class source) (params) (returns u64) (reads image) (writes state))
 (fn main (params) (locals (n u64) (ok u64) (i u64)) (returns u64)
  (block
   (assign n (host console_read))
   (require (eq n (u64 {image_size})) 22)
   (put state word (u64 0) (u64 {entry}))
   (put state word (u64 1) (u64 {fuel}))
   (put state word (u64 2) (u64 {len(incoming)}))
   (put state word (u64 3) (u64 {cells}))
{initial}
   (assign ok (host native_exec))
   (putword outgoing byte (u64 0) ok)
   (putword outgoing byte (u64 8) (get state word (u64 0)))
   (putword outgoing byte (u64 16) (get state word (u64 1)))
   (putword outgoing byte (u64 24) (get state word (u64 2)))
   (assign i (u64 0))
   (while 32 (lt i (u64 {min(32, output_cells)})) (block
    (put outgoing byte (add (u64 32) i)
     (cast u8 (get state word (add (u64 {4 + input_cells}) i))))
    (assign i (add i (u64 1)))))
   (assign n (host console_write))
   (require (eq n (u64 64)) 23)
   (return (u64 0)))))
""".encode("ascii")


def with_window(module: bytes) -> bytes:
    module = module.replace(
        b" (bind console_read",
        b" (arena window_command 2608 (bytes))\n (arena window_event 48 (bytes))\n"
        b" (bind console_read", 1)
    return module.replace(
        b" (fn main",
        b" (bind window_io (class source) (params) (returns u64)"
        b" (reads window_command) (writes window_event))\n (fn main", 1)


def main() -> None:
    if len(sys.argv) != 4:
        raise SystemExit("usage: native_exec_linux_system.py COMPILER VALIDATOR PROJECTOR")
    compiler, validator, projector = (Path(arg).resolve() for arg in sys.argv[1:])
    work = ROOT / "build/native-exec-system-linux"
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
        program = work / name.replace(".hlir", "")
        (work / (program.name + ".in")).write_bytes(projected)
        (work / (program.name + ".hlir")).write_bytes(module)
        program.write_bytes(run(compiler, module))
        os.chmod(program, 0o755)
        answer = run(program, projected)
        if len(answer) != 64:
            raise RuntimeError(f"{name}: short carrier output")
        ok, result_len, remaining, halt = struct.unpack_from("<4Q", answer)
        actual = answer[32:32 + result_len] if halt == 0 and result_len <= output_cells else b""
        if (ok, halt, actual) != (1, want_halt, want_output) or remaining > fuel:
            raise RuntimeError(f"{name}: {(ok, halt, actual, remaining)}")
        if name == "02_bytes.hlir":
            mixed = work / "mixed_window_native"
            mixed.write_bytes(run(compiler, with_window(module)))
            os.chmod(mixed, 0o755)
            if run(mixed, projected) != answer:
                raise RuntimeError("mixed window/native dispatch differs")
            rejected = work / "bad_entry"
            rejected.write_bytes(run(compiler, source(len(projected), cells,
                len(projected), fuel, incoming, input_cells, output_cells)))
            os.chmod(rejected, 0o755)
            if struct.unpack_from("<Q", run(rejected, projected))[0] != 0:
                raise RuntimeError("out-of-range entry was executed")
        changed = bytearray(raw)
        changed[meta[0] + meta[1] + 4] = 0xF4
        if run(validator, changed) != b"\x00\x02":
            raise RuntimeError(f"{name}: altered body was accepted")
    print("RESULT PASS Linux Tessera native_exec: successful and halted bodies, altered body refused")


if __name__ == "__main__":
    main()
