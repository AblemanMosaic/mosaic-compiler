"""Check Linux key and character events using an independently queried X11 keymap."""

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
                           input=(ROOT / "tests/system_window_keychar.hlir").read_bytes(),
                           capture_output=True, timeout=30)
    assert built.returncode == 0 and built.stdout, built.returncode
    pointer_built = subprocess.run([str(COMPILER)],
                                   input=(ROOT / "tests/system_window_event.hlir").read_bytes(),
                                   capture_output=True, timeout=30)
    assert pointer_built.returncode == 0 and pointer_built.stdout, pointer_built.returncode
    display = next(n for n in range(191, 220)
                   if not os.path.exists(f"/tmp/.X11-unix/X{n}")
                   and not os.path.exists(f"/tmp/.X{n}-lock"))
    server = subprocess.Popen(["Xvfb", f":{display}", "-screen", "0", "320x240x24",
                               "-ac", "-nolisten", "tcp"],
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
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
            low, high = setup[26], setup[27]
            count = high - low + 1
            sock.sendall(struct.pack("<BBHBBH", 101, 0, 2, low, count, 0))
            header, mapping = reply(sock)
            per = header[1]
            assert per and len(mapping) == count * per * 4
            keycode = next(low + k for k in range(count)
                           if struct.unpack_from("<I", mapping, 4 * k * per)[0] == ord("a"))

            with tempfile.TemporaryDirectory() as folder:
                binary = Path(folder) / "keychar"
                binary.write_bytes(built.stdout)
                binary.chmod(0o700)

                def wait_closed():
                    """The server removes a window some time after its program ended; an event for
                    the next program must not go to that window."""
                    deadline = time.monotonic() + 5
                    while time.monotonic() < deadline:
                        sock.sendall(struct.pack("<BBHI", 15, 0, 2, root))
                        head, _ = reply(sock)
                        if not struct.unpack_from("<H", head, 16)[0]:
                            return
                        time.sleep(0.02)
                    raise AssertionError("the window of an ended program is still there")

                def find_child(process):
                    deadline = time.monotonic() + 5
                    while time.monotonic() < deadline and process.poll() is None:
                        sock.sendall(struct.pack("<BBHI", 15, 0, 2, root))
                        head, extra = reply(sock)
                        found = struct.unpack_from("<H", head, 16)[0]
                        if found:
                            # The window exists before the program has finished setting it up, and an
                            # event now would be read as the reply to a setup request. Setting
                            # WM_PROTOCOLS follows the last such reply: wait for a property.
                            child = struct.unpack_from("<I", extra, (found - 1) * 4)[0]
                            sock.sendall(struct.pack("<BBHI", 21, 0, 2, child))
                            head, _ = reply(sock)
                            if struct.unpack_from("<H", head, 8)[0]:
                                return child
                        time.sleep(0.02)
                    raise AssertionError(f"window not ready, exit={process.poll()}")

                def send_event(child, mask, packet):
                    """Send an event and return once the server has delivered it.

                    The program polls a bounded number of times after the barrier, so the event
                    must be there first. The server handles this connection's requests in order:
                    the first reply shows that SendEvent was done, the second that the output
                    of that round, the event included, was written.
                    """
                    sock.sendall(struct.pack("<BBHII", 25, 0, 11, child, mask) + packet)
                    for _ in range(2):
                        sock.sendall(struct.pack("<BBH", 43, 0, 1))  # GetInputFocus
                        reply(sock)

                for shift, character in ((0, 97), (1, 65)):
                    wait_closed()
                    process = subprocess.Popen([str(binary)], stdin=subprocess.PIPE,
                                               stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                               env=dict(os.environ, DISPLAY=f":{display}"))
                    try:
                        child = find_child(process)
                        key = struct.pack("<BBHIIIIhhhhHBB", 2, keycode, 0, 0,
                                          root, child, 0, 0, 0, 0, 0, shift, 1, 0)
                        send_event(child, 1, key)
                        output, error = process.communicate(input=b"x", timeout=5)
                        assert (process.returncode, error, len(output)) == (0, b"", 96), (
                            process.returncode, error, output.hex())
                        assert struct.unpack_from("<QQQQQ", output) == (1, 65, 0, 0, 0)
                        assert struct.unpack_from("<QQQQQ", output, 48) == (
                            1, 0, character, 0, 0)
                    finally:
                        if process.poll() is None:
                            process.kill()
                            process.wait(timeout=5)
                pointer = Path(folder) / "pointer"
                pointer.write_bytes(pointer_built.stdout)
                pointer.chmod(0o700)
                for button, x, y, operation in ((1, -1, -2, 2), (3, -32768, 32767, 3)):
                    wait_closed()
                    process = subprocess.Popen([str(pointer)], stdin=subprocess.PIPE,
                                               stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                               env=dict(os.environ, DISPLAY=f":{display}"))
                    try:
                        child = find_child(process)
                        packet = struct.pack("<BBHIIIIhhhhHBB", 4, button, 0, 0,
                                             root, child, 0, 0, 0, x, y, 0, 1, 0)
                        send_event(child, 4, packet)
                        output, error = process.communicate(input=b"x", timeout=5)
                        assert (process.returncode, error, len(output)) == (0, b"", 48), (
                            process.returncode, error, output.hex())
                        expected = (operation, 0, 0, x & 0xFFFFFFFFFFFFFFFF,
                                    y & 0xFFFFFFFFFFFFFFFF, 0)
                        assert struct.unpack("<QQQQQQ", output) == expected, output.hex()
                    finally:
                        if process.poll() is None:
                            process.kill()
                            process.wait(timeout=5)
        print("RESULT PASS Linux key/character and signed pointer events")
    finally:
        server.terminate()
        try:
            server.wait(timeout=5)
        except subprocess.TimeoutExpired:
            server.kill()
            server.wait(timeout=5)


if __name__ == "__main__":
    main()
