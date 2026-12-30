"""Drive the compiler-owned Tessera window app through raw X11 events on Linux."""

import os
from pathlib import Path
import socket
import struct
import subprocess
import sys
import tempfile
import time

from linux_window_draw import receive, reply

ROOT = Path(__file__).resolve().parents[1]
COMPILER = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "build/linux-kit/mosaic-compiler-linux"


def main() -> None:
    if sys.platform != "linux":
        raise SystemExit("Linux only")
    built = subprocess.run([str(COMPILER)],
                           input=(ROOT / "apps/window_counter.hlir").read_bytes(),
                           capture_output=True, timeout=30)
    assert built.returncode == 0 and built.stdout, built.returncode
    display = next(n for n in range(191, 220)
                   if not os.path.exists(f"/tmp/.X11-unix/X{n}")
                   and not os.path.exists(f"/tmp/.X{n}-lock"))
    server = subprocess.Popen(["Xvfb", f":{display}", "-screen", "0", "320x240x24",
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
            root_at = 32 + ((vendor + 3) & ~3) + 8 * setup[21]
            root = struct.unpack_from("<I", setup, root_at)[0]
            with tempfile.TemporaryDirectory() as folder:
                binary = Path(folder) / "counter"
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
                if not child:
                    output, error = process.communicate(timeout=2)
                    raise AssertionError(f"counter window not found, exit={process.returncode}, output={output!r}, error={error!r}")

                def pixel() -> int:
                    sock.sendall(struct.pack("<BBHIhhHHI", 73, 2, 5, child,
                                             200, 150, 1, 1, 0xFFFFFFFF))
                    _, extra = reply(sock)
                    return struct.unpack_from("<I", extra)[0] & 0xFFFFFF

                def wait_colour(expected: int) -> None:
                    end = time.monotonic() + 5
                    seen = whites = 0
                    while time.monotonic() < end and process.poll() is None:
                        seen = pixel()
                        if seen == expected:
                            sock.sendall(struct.pack("<BBHIhhHHI", 73, 2, 5, child,
                                                     20, 60, 80, 30, 0xFFFFFFFF))
                            _, image = reply(sock)
                            whites = sum(1 for at in range(0, len(image), 4)
                                         if struct.unpack_from("<I", image, at)[0] & 0xFFFFFF == 0xFFFFFF)
                            if whites >= 5:
                                return
                        time.sleep(0.02)
                    raise AssertionError(f"pixel {seen:#x}, expected {expected:#x}, label {whites}, exit={process.poll()}")

                def send_event(packet: bytes, mask: int = 0) -> None:
                    assert len(packet) == 32
                    sock.sendall(struct.pack("<BBHII", 25, 0, 11, child, mask) + packet)

                def atom(name: bytes) -> int:
                    size = (len(name) + 3) & ~3
                    sock.sendall(struct.pack("<BBHHH", 16, 1, (8 + size) // 4,
                                             len(name), 0) + name + bytes(size - len(name)))
                    head, _ = reply(sock)
                    value = struct.unpack_from("<I", head, 8)[0]
                    assert value, name
                    return value

                wait_colour(0x0000FF)
                key = struct.pack("<BBHIIIIhhhhHBB", 2, 116, 0, 0, root, child, 0,
                                  0, 0, 0, 0, 0, 1, 0)
                send_event(key, 1)
                wait_colour(0xFF0000)
                click = struct.pack("<BBHIIIIhhhhHBB", 4, 1, 0, 0, root, child, 0,
                                    100, 100, 100, 100, 0, 1, 0)
                send_event(click, 4)
                wait_colour(0x00FF00)
                protocols = atom(b"WM_PROTOCOLS")
                delete = atom(b"WM_DELETE_WINDOW")
                sock.sendall(struct.pack("<BBHIIIII", 20, 0, 6, child,
                                         protocols, 4, 0, 1))
                head, data = reply(sock)
                assert head[1] == 32 and struct.unpack_from("<I", head, 16)[0] == 1
                assert struct.unpack_from("<I", data)[0] == delete
                unrelated = struct.pack("<BBHIII", 33, 32, 0, child,
                                         0, delete) + bytes(16)
                send_event(unrelated)
                time.sleep(0.05)
                assert process.poll() is None, "unrelated ClientMessage closed the window"
                close = struct.pack("<BBHIII", 33, 32, 0, child,
                                    protocols, delete) + bytes(16)
                send_event(close)
                output, error = process.communicate(timeout=5)
                assert process.returncode == 0 and not error and len(output) == 16, (
                    process.returncode, output, error)
                count, polls = struct.unpack("<QQ", output)
                assert count == 2 and 2 <= polls <= 256, (count, polls)
        print(f"RESULT PASS compiler-owned Linux Tessera window app: inputs, colours and WM_DELETE_WINDOW, {polls} polls")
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
