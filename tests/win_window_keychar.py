"""Check the two native window records for a key followed by a character."""

import ctypes
from pathlib import Path
import struct
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
COMPILER = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "build/mosaic-compiler.exe"
OUTPUT = ROOT / "build/system-window-keychar.exe"


def main() -> None:
    if sys.platform != "win32":
        raise SystemExit("Windows only")
    sys.path.insert(0, str(ROOT / "tools"))
    from run_window_test_isolated import require_private_desktop
    require_private_desktop()
    built = subprocess.run([str(COMPILER)],
                           input=(ROOT / "tests/system_window_keychar.hlir").read_bytes(),
                           capture_output=True, timeout=30)
    assert built.returncode == 0 and built.stdout, built.returncode
    OUTPUT.parent.mkdir(exist_ok=True)
    OUTPUT.write_bytes(built.stdout)
    user = ctypes.WinDLL("user32", use_last_error=True)
    user.FindWindowW.argtypes = [ctypes.c_wchar_p, ctypes.c_wchar_p]
    user.FindWindowW.restype = ctypes.c_void_p
    user.PostMessageW.argtypes = [ctypes.c_void_p, ctypes.c_uint,
                                  ctypes.c_size_t, ctypes.c_ssize_t]
    user.PostMessageW.restype = ctypes.c_int
    for character in (97, 65):
        process = subprocess.Popen([str(OUTPUT)], creationflags=subprocess.CREATE_NO_WINDOW,
                                   stdin=subprocess.PIPE,
                                   stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        try:
            deadline = time.monotonic() + 5
            hwnd = None
            while time.monotonic() < deadline and process.poll() is None:
                hwnd = user.FindWindowW("MosaicWindow", "Mosaic Compiler")
                if hwnd:
                    break
                time.sleep(0.02)
            assert hwnd, f"window not found, exit={process.poll()}"
            assert user.PostMessageW(hwnd, 0x100, 65, 0), ctypes.get_last_error()
            assert user.PostMessageW(hwnd, 0x102, character, 0), ctypes.get_last_error()
            output, error = process.communicate(input=b"x", timeout=10)
            assert (process.returncode, error, len(output)) == (0, b"", 96), (
                process.returncode, error, output.hex())
            assert struct.unpack_from("<QQQQQ", output) == (1, 65, 0, 0, 0)
            assert struct.unpack_from("<QQQQQ", output, 48) == (
                1, 0, character, 0, 0)
        finally:
            if process.poll() is None:
                process.kill()
                process.wait(timeout=5)
    print("RESULT PASS Windows key and shifted/unshifted character events")


if __name__ == "__main__":
    main()
