"""Load the optional USER32/GDI32 PE import page without a compiler runtime."""

import struct
import subprocess
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "source"))
from make_win64_compiler_source import pe_template, pe_window_template


def main() -> None:
    image, slots = pe_window_template()
    assert len(image) == 4096
    assert {"CreateWindowExW", "PeekMessageW", "PostMessageW", "DrawTextW", "FillRect",
            "CreateSolidBrush", "TextOutW", "GetClipBox", "ExitProcess"} <= slots.keys()
    assert image[:0x400] != pe_template(True, True, True)[0][:0x400]
    dlls = []
    for index in range(4):
        name_rva = struct.unpack_from("<I", image, 0x400 + index * 20 + 12)[0]
        name_at = name_rva - 0xC00
        dlls.append(image[name_at:image.index(0, name_at)].decode("ascii"))
    assert dlls == ["KERNEL32.dll", "SHELL32.dll", "USER32.dll", "GDI32.dll"]
    assert image[0x450:0x464] == bytes(20)
    import_size = struct.unpack_from("<I", image, 0x98 + 112 + 8 + 4)[0]
    assert 0x400 + import_size < 0xF00  # reserve writable window state
    if sys.platform != "win32":
        print("window PE import layout: parsed; loader check requires Windows")
        return
    sys.path.insert(0, str(ROOT / "tools"))
    from run_window_test_isolated import require_private_desktop
    require_private_desktop()

    # A native window on the private desktop is created and destroyed with no C runtime,
    # assembler or linker. This exercises the USER32 imports as well as the PE
    # loader. It does not yet exercise a Tessera system binding.
    data = bytearray(image)
    code = bytearray()
    labels = {}
    fixups = []

    def put(value: bytes) -> None:
        code.extend(value)

    def rip(label: str) -> None:
        fixups.append((len(code), label, 4))
        put(bytes(4))

    def call(name: str) -> None:
        put(b"\xff\x15")
        rip(name)

    def stack_word(at: int, value: int) -> None:
        put(b"\xc7\x44\x24" + bytes([at]) + struct.pack("<I", value))

    put(b"\x48\x81\xec\x08\x01\x00\x00")  # Win64 shadow, arguments, WNDCLASSW, MSG
    put(b"\x31\xc9")
    call("GetModuleHandleW")
    put(b"\x48\x89\xc3")  # keep hInstance in rbx
    put(b"\x48\x8d\x7c\x24\x70\xb9\x09\x00\x00\x00\x31\xc0\xf3\x48\xab")
    put(b"\x48\x8b\x05")  # WNDCLASSW.lpfnWndProc = DefWindowProcW
    rip("DefWindowProcW")
    put(b"\x48\x89\x44\x24\x78")
    put(b"\x48\x89\x9c\x24\x88\x00\x00\x00")  # hInstance
    put(b"\x48\x8d\x05")
    rip("class")
    put(b"\x48\x89\x84\x24\xb0\x00\x00\x00")  # lpszClassName
    put(b"\x48\x8d\x4c\x24\x70")
    call("RegisterClassW")
    put(b"\x85\xc0\x0f\x84")
    register_failed_at = len(code)
    put(bytes(4))
    put(b"\x31\xc9")  # exStyle = 0
    put(b"\x48\x8d\x15")  # registered class name
    rip("class")
    put(b"\x4c\x8d\x05")  # title
    rip("title")
    put(b"\x41\xb9" + struct.pack("<I", 0x10CF0000))  # WS_OVERLAPPEDWINDOW | WS_VISIBLE
    stack_word(0x20, 0x80000000)  # CW_USEDEFAULT x
    stack_word(0x28, 0x80000000)  # CW_USEDEFAULT y
    stack_word(0x30, 640)
    stack_word(0x38, 480)
    put(b"\x31\xc0")
    for at in (0x40, 0x48, 0x58):
        put(b"\x48\x89\x44\x24" + bytes([at]))
    put(b"\x48\x89\x5c\x24\x50")  # hInstance
    call("CreateWindowExW")
    put(b"\x48\x85\xc0\x0f\x84")  # test rax,rax; jz failed
    failed_at = len(code)
    put(bytes(4))
    put(b"\x49\x89\xc4")  # hwnd in r12
    put(b"\x4c\x89\xe1\xba\x00\x01\x00\x00\x41\xb8\x0d\x00\x00\x00\x45\x31\xc9")
    call("PostMessageW")  # WM_KEYDOWN, VK_RETURN
    put(b"\x85\xc0\x0f\x84")
    post_failed_at = len(code)
    put(bytes(4))
    put(b"\x41\xbd\x10\x00\x00\x00")  # bounded queue scan
    labels["poll_loop"] = len(code)
    put(b"\x48\x8d\x8c\x24\xc0\x00\x00\x00")  # MSG at rsp+0xc0
    put(b"\x4c\x89\xe2\x45\x31\xc0\x45\x31\xc9")
    stack_word(0x20, 1)  # PM_REMOVE
    call("PeekMessageW")
    put(b"\x85\xc0\x0f\x84")
    peek_failed_at = len(code)
    put(bytes(4))
    put(b"\x81\xbc\x24\xc8\x00\x00\x00\x00\x01\x00\x00\x0f\x84")
    message_failed_at = len(code)
    put(bytes(4))
    put(b"\x41\xff\xcd\x0f\x85")
    repeat_at = len(code)
    put(bytes(4))
    put(b"\xe9")
    exhausted_at = len(code)
    put(bytes(4))
    labels["message_found"] = len(code)
    put(b"\x81\xbc\x24\xd0\x00\x00\x00\x0d\x00\x00\x00\x0f\x85")
    key_failed_at = len(code)
    put(bytes(4))
    put(b"\x4c\x89\xe1")
    call("GetDC")
    put(b"\x48\x85\xc0\x0f\x84")
    dc_failed_at = len(code)
    put(bytes(4))
    put(b"\x49\x89\xc6")  # r14 = HDC
    put(b"\xb9\x00\xff\x00\x00")
    call("CreateSolidBrush")
    put(b"\x48\x85\xc0\x0f\x84")
    brush_failed_at = len(code)
    put(bytes(4))
    put(b"\x49\x89\xc7")  # r15 = brush
    for at, value in ((0x60, 0), (0x64, 0), (0x68, 64), (0x6c, 64)):
        stack_word(at, value)
    put(b"\x4c\x89\xf1\x48\x8d\x54\x24\x60\x4d\x89\xf8")
    call("FillRect")
    put(b"\x85\xc0\x0f\x84")
    fill_failed_at = len(code)
    put(bytes(4))
    put(b"\x4c\x89\xf9")
    call("DeleteObject")
    put(b"\x4c\x89\xe1\x4c\x89\xf2")
    call("ReleaseDC")
    put(b"\x4c\x89\xe1")
    call("DestroyWindow")
    put(b"\x85\xc0\x0f\x84")
    destroy_failed_at = len(code)
    put(bytes(4))
    put(b"\x31\xc9")
    call("ExitProcess")
    for stage, label in enumerate(("failed", "register_failed", "post_failed",
                                   "peek_failed", "message_failed", "key_failed",
                                   "destroy_failed", "dc_failed", "brush_failed", "fill_failed"), 1):
        labels[label] = len(code)
        put(b"\xb9" + struct.pack("<I", stage))
        call("ExitProcess")
    if len(code) & 1:
        put(b"\x90")  # UTF-16 strings must start on a WCHAR boundary
    labels["class"] = len(code)
    put("MosaicWindowProbe\0".encode("utf-16le"))
    labels["title"] = len(code)
    put("Mosaic window probe\0".encode("utf-16le"))
    for at, label in ((register_failed_at, "register_failed"),
                      (failed_at, "failed"), (post_failed_at, "post_failed"),
                      (peek_failed_at, "peek_failed"), (message_failed_at, "message_found"),
                      (key_failed_at, "key_failed"), (destroy_failed_at, "destroy_failed"),
                      (dc_failed_at, "dc_failed"), (brush_failed_at, "brush_failed"),
                      (fill_failed_at, "fill_failed")):
        struct.pack_into("<i", code, at, labels[label] - (at + 4))
    for at, label in ((repeat_at, "poll_loop"), (exhausted_at, "message_failed")):
        struct.pack_into("<i", code, at, labels[label] - (at + 4))
    for at, label, width in fixups:
        target = slots[label] if label in slots else 0x2000 + labels[label]
        struct.pack_into("<i", code, at, target - (0x2000 + at + width))
    raw_size = (len(code) + 0x1ff) & ~0x1ff
    assert raw_size <= 0x1000
    data += code + bytes(raw_size - len(code))
    struct.pack_into("<I", data, 0x98 + 4, raw_size)
    struct.pack_into("<I", data, 0x98 + 8, 0xC00)
    struct.pack_into("<I", data, 0x98 + 56, 0x3000)
    struct.pack_into("<I", data, 0x1B0 + 8, len(code))
    struct.pack_into("<I", data, 0x1B0 + 16, raw_size)
    output = ROOT / "build" / "win-window-imports.exe"
    output.parent.mkdir(exist_ok=True)
    output.write_bytes(data)
    run = subprocess.run([str(output)], timeout=10, capture_output=True,
                         creationflags=subprocess.CREATE_NO_WINDOW)
    assert run.returncode == 0, f"PE loader failed: {run.returncode}"
    print(f"window PE import layout: {len(slots)} functions loaded, window, key event, rectangle")


if __name__ == "__main__":
    main()
