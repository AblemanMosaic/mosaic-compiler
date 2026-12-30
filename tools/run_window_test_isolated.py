"""Run trusted Windows test commands on a fresh, noninteractive desktop."""

import ctypes as c
from ctypes import wintypes as w
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import uuid


class Startup(c.Structure):
    _fields_ = [("cb", w.DWORD), ("reserved", w.LPWSTR), ("desktop", w.LPWSTR),
                ("title", w.LPWSTR), ("geometry", w.DWORD * 7), ("flags", w.DWORD),
                ("show", w.WORD), ("size", w.WORD), ("data", c.c_void_p),
                ("handles", w.HANDLE * 3)]


class Process(c.Structure):
    _fields_ = [("process", w.HANDLE), ("thread", w.HANDLE),
                ("pid", w.DWORD), ("tid", w.DWORD)]


def checked(result):
    if not result:
        raise c.WinError(c.get_last_error())
    return result


def require_private_desktop():
    name = os.environ.get("MOSAIC_ISOLATED_DESKTOP", "")
    user = c.WinDLL("user32", use_last_error=True)
    user.GetThreadDesktop.restype = w.HANDLE
    desktop = checked(user.GetThreadDesktop(c.windll.kernel32.GetCurrentThreadId()))
    actual = c.create_unicode_buffer(256)
    checked(user.GetUserObjectInformationW(w.HANDLE(desktop), 2, actual, c.sizeof(actual), None))
    if not name.startswith("MosaicTest_") or actual.value != name:
        raise SystemExit("Windows did not assign the private test desktop")


def worker(name, output, command):
    with open(output, "wb") as log:
        try:
            os.environ["MOSAIC_ISOLATED_DESKTOP"] = name
            require_private_desktop()
            os.environ["MOSAIC_TEST_PYTHON"] = sys.executable

            def run(args):
                return subprocess.run(args, stdin=subprocess.DEVNULL, stdout=log,
                                      stderr=subprocess.STDOUT, timeout=180,
                                      creationflags=subprocess.CREATE_NO_WINDOW).returncode
            # Verify desktop inheritance through the same launch path as the test.
            if run([sys.executable, "-B", __file__, "--verify"]):
                return 1
            if command == ["--probe"]:
                log.write(b"Private desktop verified for worker, child and grandchild\n")
                return 0
            if command[0] == "--suite":
                compiler = command[1] if len(command) > 1 else "build/mosaic-compiler.exe"
                for test in ("win_window_imports", "win_window_binding", "win_window_keychar",
                             "win_window_draw", "window_counter"):
                    status = run([sys.executable, "-B", f"tests/{test}.py", compiler])
                    if status:
                        return status
                return run(["node", "tests/window_open_bounds.mjs", compiler])
            return run(command)
        except (Exception, SystemExit) as error:
            log.write((str(error) + "\n").encode())
            return 1


def main(command):
    if sys.platform != "win32" or not command:
        raise SystemExit("Windows and a test command are required")
    if command in (["--verify"], ["--descendant"]):
        require_private_desktop()
        if command == ["--verify"]:
            return subprocess.call([sys.executable, "-B", __file__, "--descendant"],
                                   creationflags=subprocess.CREATE_NO_WINDOW, timeout=10)
        return 0
    if command[0] == "--worker":
        return worker(command[1], command[2], command[3:])
    user = c.WinDLL("user32", use_last_error=True)
    kernel = c.WinDLL("kernel32", use_last_error=True)
    user.CreateDesktopW.restype = w.HANDLE
    name = "MosaicTest_" + uuid.uuid4().hex
    # Read/write objects, create windows and enumerate. No desktop switching.
    desk = checked(user.CreateDesktopW(name, None, None, 0, 0xC3, None))
    try:
        with tempfile.TemporaryDirectory() as folder:
            output = Path(folder) / "result.log"
            args = [sys.executable, "-B", __file__, "--worker", name, str(output), *command]
            # subprocess.STARTUPINFO drops lpDesktop. Pass the native structure directly.
            start = Startup(cb=c.sizeof(Startup), desktop=name)
            child = Process()
            line = c.create_unicode_buffer(subprocess.list2cmdline(args))
            checked(kernel.CreateProcessW(sys.executable, line, None, None, False,
                                         subprocess.CREATE_NO_WINDOW, None, None,
                                         c.byref(start), c.byref(child)))
            process = w.HANDLE(child.process)
            try:
                checked(kernel.CloseHandle(w.HANDLE(child.thread)))
                if kernel.WaitForSingleObject(process, 200000) != 0:
                    kernel.TerminateProcess(process, 1)
                    raise RuntimeError("Private test worker did not finish")
                status = w.DWORD()
                checked(kernel.GetExitCodeProcess(process, c.byref(status)))
                if output.exists():
                    sys.stdout.buffer.write(output.read_bytes())
                return status.value
            finally:
                checked(kernel.CloseHandle(process))
    finally:
        checked(user.CloseDesktop(w.HANDLE(desk)))


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
