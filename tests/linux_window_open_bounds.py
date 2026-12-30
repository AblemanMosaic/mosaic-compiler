"""Exercise native X11 window-open bounds against a private Xvfb display."""

import os
from pathlib import Path
import select
import socket
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
COMPILER = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else ROOT / "build/mosaic-compiler-linux"
CASES = [(1, 1, b"Y"), (320, 240, b"Y"), (4096, 4096, b"Y"),
         (0, 240, b""), (320, 0, b""), (5000, 240, b""),
         (240, 5000, b""), (4294967297, 240, b""), (240, 4294967297, b"")]


def main() -> None:
    assert sys.platform == "linux"
    source = (ROOT / "tests/system_window.hlir").read_bytes()
    display = next(n for n in range(221, 250)
                   if not os.path.exists(f"/tmp/.X11-unix/X{n}")
                   and not os.path.exists(f"/tmp/.X{n}-lock"))
    server = subprocess.Popen(["Xvfb", f":{display}", "-screen", "0", "320x240x24",
                               "-ac", "-nolisten", "tcp"],
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(100):
            with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as sock:
                try:
                    sock.connect("\0/tmp/.X11-unix/X" + str(display))
                    break
                except (FileNotFoundError, ConnectionRefusedError):
                    assert server.poll() is None, "Xvfb exited"
                    time.sleep(0.05)
        else:
            raise AssertionError("Xvfb did not start")
        with tempfile.TemporaryDirectory() as folder:
            program = Path(folder) / "window"
            for width, height, expected in CASES:
                input_bytes = source.replace(b"(u64 8) (u64 320)",
                                             f"(u64 8) (u64 {width})".encode(), 1)
                input_bytes = input_bytes.replace(b"(u64 16) (u64 240)",
                                                  f"(u64 16) (u64 {height})".encode(), 1)
                made = subprocess.run([str(COMPILER)], input=input_bytes,
                                      capture_output=True, timeout=30)
                assert made.returncode == 0 and made.stdout, (width, height, made.stderr)
                program.write_bytes(made.stdout)
                program.chmod(0o700)
                run = subprocess.run([str(program)], input=b"", capture_output=True,
                                     env=dict(os.environ, DISPLAY=f":{display}"), timeout=10)
                assert (run.returncode, run.stdout, run.stderr) == (0, expected, b""), (
                    width, height, run.returncode, run.stdout, run.stderr)
            lifecycle = (ROOT / "tests/system_window_lifecycle.hlir").read_bytes()
            made = subprocess.run([str(COMPILER)], input=lifecycle,
                                  capture_output=True, timeout=30)
            assert made.returncode == 0 and made.stdout, ("lifecycle compile", made.stderr)
            program.write_bytes(made.stdout)
            program.chmod(0o700)
            run = subprocess.run([str(program)], input=b"", capture_output=True,
                                 env=dict(os.environ, DISPLAY=f":{display}"), timeout=10)
            assert (run.returncode, run.stdout, run.stderr) == (0, b"Y", b""), (
                "lifecycle", run.returncode, run.stdout, run.stderr)
            portable = (ROOT / "tests/system_window_portable.hlir").read_bytes()
            made = subprocess.run([str(COMPILER)], input=portable,
                                  capture_output=True, timeout=30)
            assert made.returncode == 0 and made.stdout, ("portable compile", made.stderr)
            program.write_bytes(made.stdout)
            program.chmod(0o700)
            run = subprocess.run([str(program)], input=b"", capture_output=True,
                                 env=dict(os.environ, DISPLAY=f":{display}"), timeout=10)
            expected = bytes([0, 1, 0, 1, 0, 0, 1, 1, 1, 0, 0, 0, 1, 1])
            assert (run.returncode, run.stdout, run.stderr) == (0, expected, b""), (
                "portable", run.returncode, run.stdout, run.stderr)
            text_limit = (ROOT / "tests/system_window_text_limit.hlir").read_bytes()
            made = subprocess.run([str(COMPILER)], input=text_limit,
                                  capture_output=True, timeout=30)
            assert made.returncode == 0 and made.stdout, ("text limit compile", made.stderr)
            program.write_bytes(made.stdout)
            program.chmod(0o700)
            run = subprocess.run([str(program)], input=b"", capture_output=True,
                                 env=dict(os.environ, DISPLAY=f":{display}"), timeout=10)
            assert (run.returncode, run.stdout, run.stderr) == (0, bytes([1, 1, 1, 1, 0]), b""), (
                "text limit", run.returncode, run.stdout, run.stderr)
            disconnect = (ROOT / "tests/system_window_disconnect.hlir").read_bytes()
            made = subprocess.run([str(COMPILER)], input=disconnect,
                                  capture_output=True, timeout=30)
            assert made.returncode == 0 and made.stdout, ("disconnect compile", made.stderr)
            program.write_bytes(made.stdout)
            program.chmod(0o700)
            child = subprocess.Popen([str(program)], stdin=subprocess.PIPE,
                                     stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                     env=dict(os.environ, DISPLAY=f":{display}"))
            try:
                ready, _, _ = select.select([child.stdout], [], [], 10)
                assert ready and child.stdout.read(1) == b"O", "window did not open"
                server.terminate()
                server.wait(timeout=5)
                child.stdin.write(b"x")
                child.stdin.flush()
                output, error = child.communicate(timeout=10)
                assert (child.returncode, output, error) == (0, b"Y", b""), (
                    "disconnected close", child.returncode, output, error)
            finally:
                if child.poll() is None:
                    child.kill()
                    child.wait(timeout=5)
    finally:
        if server.poll() is None:
            server.terminate()
            server.wait(timeout=5)
    print(f"RESULT PASS {len(CASES)} Linux X11 window-open bounds, lifecycle, portable trace, text limit and disconnect")


if __name__ == "__main__":
    main()
