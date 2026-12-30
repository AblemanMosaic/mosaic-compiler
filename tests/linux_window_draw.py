"""Inspect pixels drawn by a compiler-built Linux window using a second X11 client."""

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
LONG_TEXT = len(sys.argv) > 2 and sys.argv[2] == "--long-text"


def receive(sock: socket.socket, length: int) -> bytes:
    out = bytearray()
    while len(out) < length:
        chunk = sock.recv(length - len(out))
        if not chunk:
            raise RuntimeError("X11 connection closed")
        out.extend(chunk)
    return bytes(out)


def reply(sock: socket.socket) -> tuple[bytes, bytes]:
    while True:
        head = receive(sock, 32)
        if head[0] == 0:
            raise AssertionError(f"X11 error {head[1]} at sequence {struct.unpack_from('<H', head, 2)[0]}")
        if head[0] == 1:
            return head, receive(sock, struct.unpack_from("<I", head, 4)[0] * 4)


def main() -> None:
    if sys.platform != "linux":
        raise SystemExit("Linux only")
    built = subprocess.run([str(COMPILER)],
                           input=(ROOT / ("tests/system_window_long_text.hlir" if LONG_TEXT
                                          else "tests/system_window_draw.hlir")).read_bytes(),
                           capture_output=True, timeout=30)
    assert built.returncode == 0 and built.stdout, built.returncode
    display = next(n for n in range(191, 220)
                   if not os.path.exists(f"/tmp/.X11-unix/X{n}")
                   and not os.path.exists(f"/tmp/.X{n}-lock"))
    screen = "3200x120x24" if LONG_TEXT else "320x240x24"
    server = subprocess.Popen(["Xvfb", f":{display}", "-screen", "0", screen,
                               "-ac", "-nolisten", "tcp"],
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    process = None
    try:
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as sock:
            sock.settimeout(5)
            for _ in range(100):
                try:
                    sock.connect("\0/tmp/.X11-unix/X" + str(display))
                    break
                except (FileNotFoundError, ConnectionRefusedError):
                    if server.poll() is not None:
                        raise AssertionError("Xvfb exited")
                    time.sleep(0.05)
            else:
                raise AssertionError("Xvfb did not start")
            sock.sendall(struct.pack("<BBHHHHH", 0x6C, 0, 11, 0, 0, 0, 0))
            first = receive(sock, 8)
            assert first[0] == 1, first
            setup = receive(sock, struct.unpack_from("<H", first, 6)[0] * 4)
            vendor = struct.unpack_from("<H", setup, 16)[0]
            screen_at = 32 + ((vendor + 3) & ~3) + 8 * setup[21]
            root = struct.unpack_from("<I", setup, screen_at)[0]
            with tempfile.TemporaryDirectory() as folder:
                binary = Path(folder) / "window"
                binary.write_bytes(built.stdout)
                binary.chmod(0o700)
                process = subprocess.Popen([str(binary)], stdin=subprocess.DEVNULL,
                                           stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                           env=dict(os.environ, DISPLAY=f":{display}"))
                deadline = time.monotonic() + 5
                child = 0
                while time.monotonic() < deadline and process.poll() is None:
                    sock.sendall(struct.pack("<BBHI", 15, 0, 2, root))
                    head, extra = reply(sock)
                    count = struct.unpack_from("<H", head, 16)[0]
                    if count:
                        child = struct.unpack_from("<I", extra, (count - 1) * 4)[0]
                        break
                    time.sleep(0.02)
                assert child, f"window not found, exit={process.poll()}"

                def pixel(x: int, y: int) -> int:
                    sock.sendall(struct.pack("<BBHIhhHHI", 73, 2, 5, child,
                                             x, y, 1, 1, 0xFFFFFFFF))
                    _, extra = reply(sock)
                    return struct.unpack_from("<I", extra)[0] & 0xFFFFFF

                if LONG_TEXT:
                    white = 0
                    while time.monotonic() < deadline and process.poll() is None:
                        sock.sendall(struct.pack("<BBHIhhHHI", 73, 2, 5, child,
                                                 500, 0, 2700, 50, 0xFFFFFFFF))
                        _, image = reply(sock)
                        white = sum(1 for at in range(0, len(image), 4)
                                    if struct.unpack_from("<I", image, at)[0] & 0xFFFFFF
                                    == 0xFFFFFF)
                        if white:
                            break
                        time.sleep(0.02)
                    assert white > 0, f"256th label byte did not draw, exit={process.poll()}"
                else:
                    samples = (None, None, None, None)
                    while time.monotonic() < deadline and process.poll() is None:
                        samples = pixel(10, 10), pixel(100, 10), pixel(170, 20), pixel(180, 30)
                        if samples == (0xFF0000, 0, 0x00FF00, 0xFFFFFF):
                            break
                        time.sleep(0.02)
                    assert samples == (0xFF0000, 0, 0x00FF00, 0xFFFFFF), samples
                key = struct.pack("<BBHIIIIhhhhHBB", 2, 116, 0, 0, root, child,
                                  0, 0, 0, 0, 0, 0, 1, 0)
                sock.sendall(struct.pack("<BBHII", 25, 0, 11, child, 1) + key)
                output, error = process.communicate(timeout=5)
                assert process.returncode == 0 and len(output) == (0 if LONG_TEXT else 16) and not error, (
                    process.returncode, output, error)
                if not LONG_TEXT:
                    paints, polls = struct.unpack("<QQ", output)
                    assert paints <= polls <= 256, (paints, polls)
        if LONG_TEXT:
            print("RESULT PASS compiler-built Linux X11 256th label byte pixels")
        else:
            print("RESULT PASS compiler-built Linux X11 fill and unfilled frame pixels")
    finally:
        if process is not None and process.poll() is None:
            process.kill()
            process.wait(timeout=5)
        server.terminate()
        try:
            server.wait(timeout=5)
        except subprocess.TimeoutExpired:
            server.kill()
            server.wait(timeout=5)


if __name__ == "__main__":
    main()
