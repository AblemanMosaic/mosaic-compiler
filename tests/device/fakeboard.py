# A serial port with a board on it, for tests/device/run.sh: the port is a pseudo-terminal, and the board is
# the model of the chip (tests/CHIP/chip.hlir).     python3 fakeboard.py CHIP IMAGE_LINK PORT_LINK
# Each request goes to a new run of the model with the image that IMAGE_LINK names then; its start message and
# answer come back. PORT_LINK becomes a link to the port.
import os, pty, struct, subprocess, sys, tty
chip, image, link = sys.argv[1:]
host, board = pty.openpty(); tty.setraw(board); os.symlink(os.ttyname(board), link)
got = b""
while True:
    got += os.read(host, 65536)
    while True:
        at = got.find(b"MOS>")
        if at < 0 or len(got) < at + 12: break
        size, other = struct.unpack_from("<II", got, at + 4)
        end = at + 16 + size if size ^ other == 0xffffffff else at + 12
        if len(got) < end: break
        serial, got = got[at:end], got[end:]
        if end == at + 12: got = got[4:]
        program = open(image, "rb").read()
        run = subprocess.run([chip], input=struct.pack("<QQ", len(program), len(serial)) + program + serial, capture_output=True)
        sent = run.stdout[8:] if run.returncode == 0 else b""
        while sent: sent = sent[os.write(host, sent[:4096]):]
