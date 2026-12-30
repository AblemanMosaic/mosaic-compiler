"""Read a pixel drawn by a standalone compiler-built Tessera window."""

import ctypes
from pathlib import Path
import struct
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
COMPILER = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "build/mosaic-compiler-window.exe"
SOURCE = ROOT / "tests/system_window_draw.hlir"
OUTPUT = ROOT / "build/system-window-draw.exe"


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
    headless = len(sys.argv) > 2 and sys.argv[2] == "--headless"
    user = ctypes.WinDLL("user32", use_last_error=True)
    gdi = ctypes.WinDLL("gdi32", use_last_error=True)
    user.FindWindowW.argtypes = [ctypes.c_wchar_p, ctypes.c_wchar_p]
    user.FindWindowW.restype = ctypes.c_void_p
    user.GetWindowThreadProcessId.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_uint)]
    user.GetWindowThreadProcessId.restype = ctypes.c_uint
    user.PostMessageW.argtypes = [ctypes.c_void_p, ctypes.c_uint,
                                  ctypes.c_size_t, ctypes.c_ssize_t]
    user.PostMessageW.restype = ctypes.c_int
    user.InvalidateRect.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_int]
    user.InvalidateRect.restype = ctypes.c_int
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
        assert hwnd, f"window not found, process={process.poll()}"
        assert user.InvalidateRect(hwnd, None, 1), ctypes.get_last_error()
        if not headless:
            deadline = time.monotonic() + 5
            pixel = frame_edge = frame_inside = background = 0xFFFFFFFF
            label_pixels = []
            while time.monotonic() < deadline and process.poll() is None:
                dc = user.GetDC(hwnd)
                assert dc, ctypes.get_last_error()
                try:
                    pixel = gdi.GetPixel(dc, 20, 20)
                    frame_edge = gdi.GetPixel(dc, 170, 20)
                    frame_inside = gdi.GetPixel(dc, 180, 30)
                    background = gdi.GetPixel(dc, 250, 100)
                    label_pixels = [gdi.GetPixel(dc, x, y)
                                    for y in range(10, 35) for x in range(90, 110)]
                finally:
                    user.ReleaseDC(hwnd, dc)
                if (pixel == 0x0000FF and frame_edge == 0x00FF00 and
                        frame_inside == background == 0xFFFFFF and
                        any(p == 0xFFFFFF for p in label_pixels)):
                    break
                time.sleep(0.02)
        assert user.PostMessageW(hwnd, 0x100, 27, 0), ctypes.get_last_error()
        output, error = process.communicate(timeout=10)
        code = process.returncode
        assert code == 0 and len(output) == 16 and not error, (code, output, error)
        paints, polls = struct.unpack("<QQ", output)
        if not headless:
            assert pixel == 0x0000FF, (f"fill {pixel:#x}, frame edge {frame_edge:#x}, "
                                       f"frame inside {frame_inside:#x}, white label pixels "
                                       f"{sum(p == 0xFFFFFF for p in label_pixels)}, "
                                       f"paint events {paints}, polls {polls}")
            assert frame_edge == 0x00FF00 and frame_inside == background == 0xFFFFFF, (
                frame_edge, frame_inside, background, paints, polls)
            assert any(p == 0xFFFFFF for p in label_pixels), "label drew no white pixel"
            print("compiler-built Win32 window drew fill, label and unfilled frame pixels")
        else:
            print("compiler-built Win32 fill and label effects returned success")
    finally:
        if process.poll() is None:
            process.kill()
            process.wait(timeout=5)


if __name__ == "__main__":
    main()
