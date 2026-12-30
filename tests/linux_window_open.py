"""Exercise a compiler-built Linux window under a private Xvfb display."""

import os
from pathlib import Path
import socket
import struct
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
COMPILER = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "build/linux-kit/mosaic-compiler-linux"
HOME_AUTH = len(sys.argv) > 2 and sys.argv[2] == "--home-auth"
AUTH = len(sys.argv) > 2 and sys.argv[2] in ("--auth", "--home-auth")
CURRENT = len(sys.argv) > 2 and sys.argv[2] == "--current"


def main() -> None:
    if sys.platform != "linux":
        raise SystemExit("Linux only")
    source = (ROOT / "tests/system_window.hlir").read_bytes()
    built = subprocess.run([str(COMPILER)], input=source, capture_output=True, timeout=30)
    assert built.returncode == 0 and built.stdout, built.returncode
    if CURRENT:
        assert os.environ.get("DISPLAY"), "current DISPLAY is absent"
        with tempfile.TemporaryDirectory() as folder:
            output = Path(folder) / "hidden-window"
            output.write_bytes(built.stdout)
            output.chmod(0o700)
            run = subprocess.run([str(output)], input=b"", capture_output=True,
                                 env=os.environ.copy(), timeout=10)
            assert (run.returncode, run.stdout, run.stderr) == (0, b"Y", b""), (
                run.returncode, run.stdout, run.stderr)
        print("RESULT PASS compiler-built Linux X11 window on current DISPLAY")
        return
    display = next(n for n in range(191, 220)
                   if not os.path.exists(f"/tmp/.X11-unix/X{n}")
                   and not os.path.exists(f"/tmp/.X{n}-lock"))
    auth_folder = tempfile.TemporaryDirectory()
    auth_path = Path(auth_folder.name) / (".Xauthority" if HOME_AUTH else "Xauthority")
    if AUTH:
        cookie = os.urandom(16)
        number = str(display).encode("ascii")
        name = b"MIT-MAGIC-COOKIE-1"
        auth_path.write_bytes((b"\xff\xff\x00\x00" + len(number).to_bytes(2, "big") + number
                               + len(name).to_bytes(2, "big") + name
                               + len(cookie).to_bytes(2, "big") + cookie))
    server_args = ["Xvfb", f":{display}", "-screen", "0", "320x240x24"]
    server_args += ["-auth", str(auth_path)] if AUTH else ["-ac"]
    server_args += ["-nolisten", "tcp"]
    server = subprocess.Popen(server_args,
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(100):
            with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as probe:
                try:
                    probe.connect("\0/tmp/.X11-unix/X" + str(display))
                    break
                except (FileNotFoundError, ConnectionRefusedError):
                    if server.poll() is not None:
                        raise AssertionError("Xvfb exited")
                    time.sleep(0.05)
        else:
            raise AssertionError("Xvfb did not start")
        if AUTH:
            with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as witness:
                witness.connect("\0/tmp/.X11-unix/X" + str(display))
                witness.sendall(struct.pack("<BBHHHHH", 0x6C, 0, 11, 0, 18, 16, 0)
                                + name + bytes(2) + cookie)
                header = witness.recv(8)
                assert header and header[0] == 1, f"independent cookie handshake: {header!r}"
        with tempfile.TemporaryDirectory() as folder:
            output = Path(folder) / "window"
            output.write_bytes(built.stdout)
            output.chmod(0o700)
            env = dict(os.environ, DISPLAY=f":{display}")
            if AUTH:
                if HOME_AUTH:
                    env.pop("XAUTHORITY", None)
                    env["HOME"] = auth_folder.name
                else:
                    env["XAUTHORITY"] = str(auth_path)
            run = subprocess.run([str(output)], input=b"", capture_output=True,
                                 env=env, timeout=10)
            assert (run.returncode, run.stdout, run.stderr) == (0, b"Y", b""), (
                run.returncode, run.stdout, run.stderr)
            if AUTH:
                wrong = Path(auth_folder.name) / "wrong-cookie"
                wrong.write_bytes(auth_path.read_bytes()[:-16] + bytes(16))
                env["XAUTHORITY"] = str(wrong)
                denied = subprocess.run([str(output)], input=b"", capture_output=True,
                                        env=env, timeout=10)
                assert (denied.returncode, denied.stdout, denied.stderr) == (0, b"", b""), (
                    denied.returncode, denied.stdout, denied.stderr)
    finally:
        server.terminate()
        try:
            server.wait(timeout=5)
        except subprocess.TimeoutExpired:
            server.kill()
            server.wait(timeout=5)
        auth_folder.cleanup()
    mode = "with Xauthority cookie" if AUTH else "without Xauthority"
    print(f"RESULT PASS compiler-built Linux X11 window opened and closed {mode}")


if __name__ == "__main__":
    main()
