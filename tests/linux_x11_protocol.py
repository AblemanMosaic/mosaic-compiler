"""Disposable raw X11 window, key event and pixel probe. No Xlib or C toolchain.

This establishes the Linux backend's wire path using a private Xvfb display.
The compiler does not yet emit these socket operations.
"""

import os
import socket
import struct
import subprocess
import time


def receive(sock: socket.socket, length: int) -> bytes:
    out = bytearray()
    while len(out) < length:
        chunk = sock.recv(length - len(out))
        if not chunk:
            raise RuntimeError("X11 connection closed")
        out.extend(chunk)
    return bytes(out)


def main() -> None:
    if os.name != "posix":
        raise SystemExit("Linux only")
    display = next(n for n in range(191, 220)
                   if not os.path.exists(f"/tmp/.X11-unix/X{n}")
                   and not os.path.exists(f"/tmp/.X{n}-lock"))
    server = subprocess.Popen(["Xvfb", f":{display}", "-screen", "0", "320x240x24",
                               "-ac", "-nolisten", "tcp"],
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as sock:
            sock.settimeout(5)
            # Xvfb on WSL can publish only its abstract Unix socket when the
            # WSLg-owned /tmp/.X11-unix directory is not mode 1777.
            address = "\0/tmp/.X11-unix/X" + str(display)
            for _ in range(100):
                try:
                    sock.connect(address)
                    break
                except (FileNotFoundError, ConnectionRefusedError):
                    if server.poll() is not None:
                        raise RuntimeError("Xvfb exited") from None
                    time.sleep(0.05)
            else:
                raise RuntimeError("Xvfb socket was not ready")
            sock.sendall(struct.pack("<BBHHHHH", 0x6C, 0, 11, 0, 0, 0, 0))
            first = receive(sock, 8)
            if first[0] != 1:
                raise RuntimeError(f"X11 setup refused: {first.hex()}")
            setup = receive(sock, struct.unpack_from("<H", first, 6)[0] * 4)
            base, mask = struct.unpack_from("<II", setup, 4)
            vendor_length = struct.unpack_from("<H", setup, 16)[0]
            assert setup[20] > 0 and mask & 3 == 3
            root_at = 32 + ((vendor_length + 3) & ~3) + 8 * setup[21]
            root = struct.unpack_from("<I", setup, root_at)[0]
            window, gc = base | 1, base | 2
            white = struct.unpack_from("<I", setup, root_at + 8)[0]
            events = 1 | 4 | (1 << 15)  # KeyPress, ButtonPress, Expose
            sock.sendall(struct.pack("<BBHIIhhHHHHII", 1, 0, 10, window, root,
                                     0, 0, 320, 240, 0, 1, 0, 0x802)
                         + struct.pack("<II", white, events))
            sock.sendall(struct.pack("<BBHI", 8, 0, 2, window))
            sock.sendall(struct.pack("<BBHIIII", 55, 0, 5, gc, window, 4, 0x00FF00))
            sock.sendall(struct.pack("<BBHIIhhHH", 70, 0, 5, window, gc, 10, 10, 80, 40))
            key = struct.pack("<BBHIIIIhhhhHBB", 2, 36, 0, 0, root, window, 0,
                              0, 0, 0, 0, 0, 1, 0)
            assert len(key) == 32
            sock.sendall(struct.pack("<BBHII", 25, 0, 11, window, 1) + key)
            sock.sendall(struct.pack("<BBHIhhHHI", 73, 2, 5, window,
                                     20, 20, 1, 1, 0xFFFFFFFF))
            got_key = False
            got_pixel = False
            for _ in range(24):
                packet = receive(sock, 32)
                if packet[0] == 0:
                    raise RuntimeError(f"X11 error {packet[1]} at request "
                                       f"{struct.unpack_from('<H', packet, 2)[0]}")
                if packet[0] == 1:
                    extra = receive(sock, struct.unpack_from("<I", packet, 4)[0] * 4)
                    if struct.unpack_from("<H", packet, 2)[0] == 6:
                        assert len(extra) >= 4
                        assert struct.unpack_from("<I", extra)[0] & 0xFFFFFF == 0x00FF00
                        got_pixel = True
                elif packet[0] & 0x7F == 2 and packet[1] == 36:
                    got_key = True
                if got_key and got_pixel:
                    break
            assert got_key and got_pixel, (got_key, got_pixel)
            sock.sendall(struct.pack("<BBHI", 4, 0, 2, window))
        print("raw X11: window, key event, green rectangle")
    finally:
        server.terminate()
        try:
            server.wait(timeout=5)
        except subprocess.TimeoutExpired:
            server.kill()
            server.wait(timeout=5)


if __name__ == "__main__":
    main()
