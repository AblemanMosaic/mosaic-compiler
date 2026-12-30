"""Exercise a standalone compiler-owned Tessera window application."""

import ctypes
from pathlib import Path
import struct
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
COMPILER = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "build/mosaic-compiler.exe"
HEADLESS = len(sys.argv) > 2 and sys.argv[2] == "--headless"
SOURCE = ROOT / "apps/window_counter.hlir"
OUTPUT = ROOT / "build/window-counter.exe"


def main() -> None:
    if sys.platform != "win32":
        raise SystemExit("Windows only")
    sys.path.insert(0, str(ROOT / "tools"))
    from run_window_test_isolated import require_private_desktop
    require_private_desktop()
    built = subprocess.run([str(COMPILER)], input=SOURCE.read_bytes(),
                           capture_output=True, timeout=30)
    assert built.returncode == 0 and built.stdout, f"compile {built.returncode}"
    OUTPUT.write_bytes(built.stdout)
    user = ctypes.WinDLL("user32", use_last_error=True)
    gdi = ctypes.WinDLL("gdi32", use_last_error=True)
    user.FindWindowW.argtypes = [ctypes.c_wchar_p, ctypes.c_wchar_p]
    user.FindWindowW.restype = ctypes.c_void_p
    user.GetWindowThreadProcessId.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_uint)]
    user.GetWindowThreadProcessId.restype = ctypes.c_uint
    user.PostMessageW.argtypes = [ctypes.c_void_p, ctypes.c_uint,
                                  ctypes.c_size_t, ctypes.c_ssize_t]
    user.PostMessageW.restype = ctypes.c_int
    user.GetDC.argtypes = [ctypes.c_void_p]
    user.GetDC.restype = ctypes.c_void_p
    user.ReleaseDC.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
    gdi.GetPixel.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_int]
    gdi.GetPixel.restype = ctypes.c_uint
    process = subprocess.Popen([str(OUTPUT)], creationflags=subprocess.CREATE_NO_WINDOW,
                               stdin=subprocess.DEVNULL,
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
        assert hwnd, f"counter window not found, exit={process.poll()}"

        def wait_pixel(expected: int) -> None:
            deadline = time.monotonic() + 5
            pixel = 0xFFFFFFFF
            whites = 0
            while time.monotonic() < deadline and process.poll() is None:
                dc = user.GetDC(hwnd)
                assert dc
                try:
                    pixel = gdi.GetPixel(dc, 200, 150)
                    if pixel == expected:
                        whites = sum(gdi.GetPixel(dc, x, y) == 0xFFFFFF
                                     for y in range(80, 110) for x in range(20, 100))
                finally:
                    user.ReleaseDC(hwnd, dc)
                if pixel == expected and whites >= 5:
                    return
                time.sleep(0.02)
            dc = user.GetDC(hwnd)
            samples = [(x, y, gdi.GetPixel(dc, x, y))
                       for x, y in [(20, 20), (100, 100), (200, 150), (250, 150)]]
            user.ReleaseDC(hwnd, dc)
            raise AssertionError(f"pixel {pixel:#x}, expected {expected:#x}, label {whites}, samples {samples}")

        if not HEADLESS:
            wait_pixel(0xFF0000)  # RGB blue in Win32 COLORREF
        assert user.PostMessageW(hwnd, 0x100, 40, 0), ctypes.get_last_error()
        if not HEADLESS:
            wait_pixel(0x0000FF)  # RGB red
        assert user.PostMessageW(hwnd, 0x201, 0, (100 << 16) | 100), ctypes.get_last_error()
        if not HEADLESS:
            wait_pixel(0x00FF00)  # RGB green
        assert user.PostMessageW(hwnd, 0x10, 0, 0), ctypes.get_last_error()
        output, error = process.communicate(timeout=10)
        assert process.returncode == 0 and len(output) == 16 and not error, (
            process.returncode, output, error)
        count, polls = struct.unpack("<QQ", output)
        assert count == 2 and 2 <= polls <= 256, (count, polls)
        mode = "headless inputs" if HEADLESS else "two inputs, three colours"
        print(f"RESULT PASS compiler-owned Tessera window app: {mode}, {polls} polls")
    finally:
        if process.poll() is None:
            process.kill()
            process.wait(timeout=5)


if __name__ == "__main__":
    main()
