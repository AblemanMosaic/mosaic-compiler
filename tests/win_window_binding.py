"""Drive the compiler-built window effect with a queued Win32 key event."""

import ctypes
from pathlib import Path
import struct
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
COMPILER = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "build/mosaic-compiler-window.exe"
SOURCE = ROOT / "tests/system_window_event.hlir"
OUTPUT = ROOT / "build/system-window-event.exe"


def main() -> None:
    if sys.platform != "win32":
        raise SystemExit("Windows only")
    sys.path.insert(0, str(ROOT / "tools"))
    from run_window_test_isolated import require_private_desktop
    require_private_desktop()
    built = subprocess.run([str(COMPILER)], input=SOURCE.read_bytes(),
                           capture_output=True, timeout=30)
    assert built.returncode == 0 and built.stdout, f"compile {built.returncode}"
    OUTPUT.parent.mkdir(exist_ok=True)
    OUTPUT.write_bytes(built.stdout)
    user = ctypes.WinDLL("user32", use_last_error=True)
    user.FindWindowW.argtypes = [ctypes.c_wchar_p, ctypes.c_wchar_p]
    user.FindWindowW.restype = ctypes.c_void_p
    user.GetWindowThreadProcessId.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_uint)]
    user.GetWindowThreadProcessId.restype = ctypes.c_uint
    user.PostMessageW.argtypes = [ctypes.c_void_p, ctypes.c_uint,
                                  ctypes.c_size_t, ctypes.c_ssize_t]
    user.PostMessageW.restype = ctypes.c_int
    cases = [(0x100, 13, 0, (1, 13, 0, 0, 0)),
             (0x102, 65, 0, (1, 0, 65, 0, 0)),
             (0x201, 0, (42 << 16) | 31, (2, 0, 0, 31, 42)),
             (0x205, 0, (44 << 16) | 33, (3, 0, 0, 33, 44)),
             (0x201, 0, (0xFFFE << 16) | 0xFFFF,
              (2, 0, 0, 0xFFFFFFFFFFFFFFFF, 0xFFFFFFFFFFFFFFFE)),
             (0x205, 0, (0x7FFF << 16) | 0x8000,
              (3, 0, 0, 0xFFFFFFFFFFFF8000, 32767)),
             (0x10, 0, 0, (6, 0, 0, 0, 0))]
    for message, key, lparam, expected in cases:
        process = subprocess.Popen([str(OUTPUT)], creationflags=subprocess.CREATE_NO_WINDOW,
                                   stdin=subprocess.PIPE,
                                   stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        try:
            deadline = time.monotonic() + 5
            hwnd = None
            while time.monotonic() < deadline and process.poll() is None:
                hwnd = user.FindWindowW("MosaicWindow", "Mosaic Compiler")
                if hwnd:
                    owner = ctypes.c_uint()
                    user.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))
                    if owner.value == process.pid:
                        break
                    hwnd = None
                time.sleep(0.02)
            assert hwnd, f"window not found, process={process.poll()}"
            assert user.PostMessageW(hwnd, message, key, lparam), ctypes.get_last_error()
            process.stdin.write(b"x")
            process.stdin.close()
            output = process.stdout.read()
            error = process.stderr.read()
            code = process.wait(timeout=10)
            assert code == 0 and not error and len(output) == 48, (code, error, output.hex())
            assert struct.unpack_from("<QQQQQ", output) == expected, output.hex()
        finally:
            if process.poll() is None:
                process.kill()
                process.wait(timeout=5)
    print("compiler-built Win32 window received key, character, pointer and close messages")


if __name__ == "__main__":
    main()
