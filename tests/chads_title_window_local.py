"""Run the user-supplied Chads title through the standalone Tessera window path.

Usage: python -B tests/chads_title_window_local.py TITLE.hlir [COMPILER.exe]
The title source is read from its own workspace and never copied into the repo.
"""

import ctypes
from pathlib import Path
import struct
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
SOURCE = Path(sys.argv[1]) if len(sys.argv) > 1 else None
COMPILER = Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / "build/mosaic-compiler-window.exe"
GENERATED = ROOT / "build/chads-title-window.hlir"
OUTPUT = ROOT / "build/chads-title-window.exe"


def main() -> None:
    if sys.platform != "win32" or not SOURCE or not SOURCE.is_file():
        raise SystemExit("Windows and a path to the original chads-title.hlir are required")
    sys.path.insert(0, str(ROOT / "tools"))
    from run_window_test_isolated import require_private_desktop
    require_private_desktop()
    subprocess.run(["node", str(ROOT / "tools/make_chads_title_system.mjs"),
                    str(SOURCE), str(GENERATED), "--window"], check=True, timeout=30)
    built = subprocess.run([str(COMPILER)], input=GENERATED.read_bytes(),
                           capture_output=True, timeout=30)
    assert built.returncode == 0 and built.stdout, f"compile {built.returncode}"
    OUTPUT.write_bytes(built.stdout)
    user = ctypes.WinDLL("user32", use_last_error=True)
    gdi = ctypes.WinDLL("gdi32", use_last_error=True)
    user.FindWindowW.argtypes = [ctypes.c_wchar_p, ctypes.c_wchar_p]
    user.FindWindowW.restype = ctypes.c_void_p
    user.PostMessageW.argtypes = [ctypes.c_void_p, ctypes.c_uint,
                                  ctypes.c_size_t, ctypes.c_ssize_t]
    user.PostMessageW.restype = ctypes.c_int
    user.GetDC.argtypes = [ctypes.c_void_p]
    user.GetDC.restype = ctypes.c_void_p
    user.ReleaseDC.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
    gdi.GetPixel.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_int]
    gdi.GetPixel.restype = ctypes.c_uint
    cases = [("Down", 0x100, 40, 0),
             ("left click", 0x201, 0, (400 << 16) | 100)]
    for name, message, wparam, lparam in cases:
        process = subprocess.Popen([str(OUTPUT)], creationflags=subprocess.CREATE_NO_WINDOW,
                                   stdin=subprocess.DEVNULL,
                                   stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        try:
            deadline = time.monotonic() + 10
            hwnd = None
            while time.monotonic() < deadline and process.poll() is None:
                hwnd = user.FindWindowW("MosaicWindow", "Mosaic Compiler")
                if hwnd:
                    break
                time.sleep(0.03)
            assert hwnd, f"title window not found, exit={process.poll()}"
            deadline = time.monotonic() + 5
            pixel = 0xFFFFFFFF
            while time.monotonic() < deadline and process.poll() is None:
                dc = user.GetDC(hwnd)
                assert dc
                try:
                    pixel = gdi.GetPixel(dc, 100, 370)
                finally:
                    user.ReleaseDC(hwnd, dc)
                if pixel == 0x55B4FF:
                    break
                time.sleep(0.03)
            assert pixel == 0x55B4FF, f"title selected-row pixel {pixel:#x}"
            assert user.PostMessageW(hwnd, message, wparam, lparam), ctypes.get_last_error()
            time.sleep(0.2)
            assert process.poll() is None, f"title exited after {name}: {process.poll()}"
            assert user.PostMessageW(hwnd, 0x10, 0, 0), ctypes.get_last_error()
            output, error = process.communicate(timeout=10)
            assert process.returncode == 0 and len(output) == 352 and not error, (
                process.returncode, len(output), error)
            kind, selected = struct.unpack_from("<QQ", output)
            assert (kind, selected) == (0, 1), (name, kind, selected)
            print(f"{name}: selected-row pixel {pixel:#x}, selected row {selected}, clean close")
        finally:
            if process.poll() is None:
                process.kill()
                process.wait(timeout=5)


if __name__ == "__main__":
    main()
