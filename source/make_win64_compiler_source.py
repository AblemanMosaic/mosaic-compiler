"""Derive the Win64-native growable compiler source from the Linux successor.

The language/compiler core stays byte-for-byte inherited.  This generator
replaces only the emitted process runtime and container: Linux syscalls become
an in-image Win64 dispatcher over a pinned KERNEL32 import table, and ELF
metadata becomes PE32+ metadata.  The generated HLIR remains the compiler
source compiled at every self-host generation.
"""
from __future__ import annotations

import hashlib
import struct
from pathlib import Path

HERE = Path(__file__).resolve().parent
BASE = HERE / "growable-compiler-v1.hlir"
OUTPUT = HERE / "win64-growable-compiler-v1.hlir"
EXPECTED_BASE_SHA256 = "ac79207c42643ea467dac64118224857e1e84ea74cc60bf9e7f52c65604cf18c"
WINDOW_STATE_RAW = 0xE00
WINDOW_CLASS_RAW = 0xE20
WINDOW_NAME_RAW = 0xE80
WINDOW_TITLE_RAW = 0xEB0
WINDOW_MSG_RAW = 0xF00
WIN_NATIVE_EXEC_HEX = "5355565741544155415641574883ec384989cc4989d54d89c64d89cf488bac24a000000031db4d85e40f84310400004d85f60f84280400004885ed0f841f04000048837d00000f841404000048837d08000f840904000048837d10000f84fe0300004983fd200f82f40300004981fd000018000f87e70300004983ff200f82dd030000498b4618483dffffff070f87cd0300004c8d14c5300000004d39d70f82bc0300004d8b56104939c20f87af0300004d8b1649f7c20f0000000f859f0300004d89eb4983eb204d39da0f878f03000031c9498d950028000041b80030000041b904000000ff55004885c00f846e0300004889c34531d24d39ea730d438a04144288041349ffc2ebee4a8d3c2b4c8d1d5e0300004531d24c89d048c1e005488d040766c70041ba4489500266c7400649bb4c89580866c7401041ffc64012e349ffc24981fa4001000072cc4889d9498d950028000041b8200000004c8d4c2420ff550885c00f84e6020000498b461849c744c628000000004c8d14c5580000004d39d70f828802000049837cc630030f84cc01000049837cc630050f84de00000049837cc630060f843601000049837cc63004746d49837cc63001743349837cc630020f85480200004d8b54c6404983fa400f87790200004c8d1cc55800000049c1e2044d01d34d39df0f82610200004d8b54c6384939c20f835302000049c744c648000000004c8d1d640200004d895cc6504d8d5cc6504f895cd620e9ef0100004d8b54c6404983fa400f87200200004d6bd2504d8d5cc2704d39df0f820e0200004d8b54c6584d8b5cc6604983fb400f87fa0100004d01da0f82f10100004c8d1cc5000000004d39d30f82e001000049c744c66800000000e971ffffff4d8b54c6404983fa400f87c30100004d69d2e80200004d8d9cc2000b00004d39df0f82ab01000049c784c6500a00000000000049899cc6580a00004d8d8cc6000b00004d8b54c6404d85d20f84bc0000004d89a9c80000004981c1e802000049ffcaebe44d8b54c6404981fa000400000f875c01000049c1e2094d8d9cc2780b00004d8b8cc6680b00004981f940420f000f873b0100004983c1074983e1f84d01cb0f822a0100004d39df0f822101000049c784c6500a00000000000049899cc6580a00004d89acc6600b00004d8d9cc6780b00004d01d34d899cc6700b0000eb2b4d8b54c6404983fa400f87e10000004c8d1cc5500a00004f8d145249c1e2034d01d34d39df0f82c50000004d8b54c63849837cc6300675034589d24939c20f83ac00000049c744c648000000004e8d1c2b498d7cc650b9400100004c891f4983c3204883c708ffc975f149837cc6300675294d8b44c63849c1e8204d85c0741b4981f841010000741e776549ffc84d8d5cc6504bc704c3000000004d8d5cc6504f895cd620eb094bc744d62000000000498b0e4801d9498d56204d8b46104d8d4e08e8a40700004989064d8b56184f8b5cd6284d895e104889d931d241b800800000ff551085c07415b801000000eb104889d931d241b800800000ff551031c04883c438415f415e415d415c5f5e5d5bc34d8b5c24f84b837cdc10060f84190300004b837cdc10050f84b60000004b837cdc100474524b837cdc10030f84f20600004f8b54dc284bff44dc284b837cdc1002752e4f3b54dc20731b4d01d34b8b44dc384d8b5c24f84f035cdc204d01d34b894cdc38c34bc744dc081600000031c0c34b8b44dc20c34f8b54dc284bff44dc284f3b54dc2073434f8b44dc384d01e04c39c175364b3b54dc40752f4d6bd2504f8d4cdc504d01d14d8b51084939d2771a498b014531c04d39d0730e478a5c011046881c0149ffc0ebedc34bff44dc4831c0c34b898cdc400a00004b8994dc480a00004f8984dc500a00004f898cdc580a000066430fd684dcc00a000066430fd68cdcc80a000066430fd694dcd00a000066430fd69cdcd80a00004c8d4424284f8d8cdc600a0000b90c000000498b004989014983c0084983c108ffc975ee4b8b44dc284bff44dc284b3b44dc200f83c70100004869c0e80200004f8d8cdce00a00004901c14d3b110f85ac010000498379180c0f87a1010000498379200f0f879601000049837910010f878b0100004531c04d3b411873354b8d84dc400a00004a8b14c04983f80473134d0fa34120730c4b8d84dcc00a00004a8b14c04b3b54c1680f855201000049ffc0ebc54d8b41284983f8100f84b60000004983f80e0f87350100004b8d84dc400a00004a8b0cc04a8b54c008493b51380f851a0100004881fa000100000f870d010000498b41304983796000743149837960010f85f70000004d8b81c80000004939c00f82e70000004929c04939d00f82db0000004b0384dc380a0000eb204e8d04dd000000004939c00f82c00000004929c04939d00f82b40000004c01e04839c10f85a80000004531c04939d07317428a0401433a8401e80100000f858e00000049ffc0ebe44d8b41404983f810746a4983f80e77794b8d84dc400a00004a8b0cc04a8b54c008493b515075624881fa0001000077594d8b41584939d07750498b41484e8d04dd000000004939c0723f4929c04939d072374c01e04839c1752f4531c04d3b41587311438a8401e80000004288040149ffc0ebe949837910017405498b4108c3f3410f7e410831c0c34bff84dc300a000031c0660fefc0c34b898cdc400a00004b8994dc480a00004f8984dc500a00004f898cdc580a000066430fd684dc200b000066430fd68cdc280b000066430fd694dc300b000066430fd69cdc380b00004c8d4424284f8d8cdc600a0000b918000000498b004989014983c0084983c108ffc975ee4b8b44dc284bff44dc284b3b44dc200f836903000048c1e0094f8d8cdc580b00004901c14d3b110f855103000049817918000100000f8743030000498b4120480fbaf03f4883f80f0f8730030000490fba61203f7322498b41384f8b94dc480b00004939c20f82130300004929c24983fa200f820603000049837928040f87fb02000049837930040f87f002000049837910010f87e50200004531c04d3b41180f83040100004983f81c730e4b8d84dc400a00004a8b14c0eb054a8b54c4084983f80473134d0fa34120730c4b8d84dc200b00004a8b14c0490fba61203f7325498b41384d89c249c1ea034c01d04b0384dc500b00000fb6004489c183e107480fa3c872164983f80c733e4b3b54c1400f856802000049ffc0eb814889d048d1e048c1e835483dff0700000f854d0200004889d048c1e00c4885c00f843d02000049ffc0e953ffffff498b4138490fba61203f730a4883c0200f821f0200004d89c24983ea0c49c1e2034c01d00f820b0200004f8b94dc480b00004939c20f82fa0100004929c24983fa080f82ed0100004b0384dc500b0000483b100f85dc01000049ffc0e9f2feffff49c74138000000004d8b41384d3b41280f83ee0000004f8d148049c1e2034f8d9411a00000004d8b024983f81a0f87a10100004b8d84dc400a00004a8b0cc04a8b54c008493b52180f8586010000498b421049837a0800743249837a08010f85700100004f8b84dc400b00004939c00f825f0100004929c04939d00f82530100004b0384dc380a0000eb204e8d04dd000000004939c00f82380100004929c04939d00f822c0100004c01e04839c10f8520010000498b42204f8b84dc480b00004939c00f820b0100004929c04939d00f82ff0000004b0384dc500b00004989c24531c04939d07313428a0401433a04020f85de00000049ffc0ebe849ff4138e904ffffff49c74138000000004d8b41384d3b41300f83a50000004f8d144049c1e2044f8d9411400100004d8b024983f81a0f879d0000004b8d84dc400a00004a8b0cc04a8b54c008493b52100f8582000000498b42084e8d04dd000000004939c072714929c04939d072694c01e04839c17561498b5218493b52107757498b42204f8b84dc480b00004939c072464929c04939d0723e4b0384dc500b00004989c24531c04939d0730d438a04024288040149ffc0ebee49ff4138e94dffffff49837910017405498b4108c3f3410f7e410831c0c34bff84dc300a000031c0660fefc0c34b8b44dc284bff44dc284b3b44dc200f832df9ffff4d89d94f034cdc204901c14f8994cc300a00004d89d94901c14b8b84cc300a0000c353575641544155415641574881ecc00000000f297424200f297c2430440f29442440440f294c2450440f29542460440f295c2470440f29a42480000000440f29ac2490000000440f29b424a0000000440f29bc24b00000004989d44d89c54d8b314c89cbffd14c89330f287424200f287c2430440f28442440440f284c2450440f28542460440f285c2470440f28a42480000000440f28ac2490000000440f28b424a0000000440f28bc24b00000004881c4c0000000415f415e415d415c5e5f5bc390"


def pe_template(clock: bool = False, file: bool = False, args: bool = False) -> tuple[bytes, dict[str, int]]:
    if args and not (clock and file):
        raise ValueError("argument imports require the clock and file template")
    image = bytearray(4096)
    image[:2] = b"MZ"
    struct.pack_into("<I", image, 0x3C, 0x80)
    image[0x80:0x84] = b"PE\0\0"
    struct.pack_into("<HHIIIHH", image, 0x84, 0x8664, 2, 0, 0, 0, 240, 0x22)
    opt = 0x98
    struct.pack_into("<H", image, opt, 0x20B)
    image[opt + 2] = 1
    struct.pack_into("<I", image, opt + 8, 0x400)
    struct.pack_into("<I", image, opt + 16, 0x2000)
    struct.pack_into("<I", image, opt + 20, 0x2000)
    struct.pack_into("<Q", image, opt + 24, 0x140000000)
    struct.pack_into("<II", image, opt + 32, 0x1000, 0x200)
    struct.pack_into("<HHHHHH", image, opt + 40, 6, 0, 0, 0, 6, 0)
    struct.pack_into("<I", image, opt + 52, 0)
    struct.pack_into("<I", image, opt + 60, 0x400)
    struct.pack_into("<H", image, opt + 68, 3)
    struct.pack_into("<H", image, opt + 70, 0x8100)
    # Reserve a large virtual stack address range while committing only one page.
    # Generated prologues probe each consumed page, so physical commitment remains
    # demand-driven. PE32+ requires a finite declaration; this is a target-resource
    # envelope, not a compiler source-size or static-frame-size cap.
    struct.pack_into("<QQQQ", image, opt + 72, 0x10000000000, 0x1000, 0x100000, 0x1000)
    struct.pack_into("<II", image, opt + 104, 0, 16)

    section = opt + 240
    image[section:section + 8] = b".idata\0\0"
    struct.pack_into("<IIIIIIHHI", image, section + 8, 0x400, 0x1000, 0x400, 0x400, 0, 0, 0, 0, 0xC0000040)
    text = section + 40
    image[text:text + 8] = b".text\0\0\0"
    struct.pack_into("<IIIIIIHHI", image, text + 8, 0, 0x2000, 0, 0x1000, 0, 0, 0, 0, 0x60000020)

    raw_base = 0x400
    rva_base = 0x1000
    descriptor = raw_base
    int_raw = 0x700 if clock else 0x428
    iat_raw = 0x468
    dll_raw = 0x580 if file else (0x4B0 if clock else 0x4A8)
    names_raw = 0x590 if file else (0x4C0 if clock else 0x4B8)
    functions = ["ExitProcess", "GetLastError", "GetStdHandle", "ReadFile", "VirtualAlloc", "VirtualFree", "WriteFile"]
    if clock:
        functions.append("GetTickCount64")
    if file:
        functions.extend(["CreateFileA", "CloseHandle"])
    if args:
        functions.extend(["GetCommandLineW", "LocalFree", "WideCharToMultiByte"])
    name_rvas: list[int] = []
    cursor = names_raw
    for name in functions:
        if cursor & 1:
            cursor += 1
        name_rvas.append(rva_base + cursor - raw_base)
        struct.pack_into("<H", image, cursor, 0)
        encoded = name.encode("ascii") + b"\0"
        image[cursor + 2:cursor + 2 + len(encoded)] = encoded
        cursor += 2 + len(encoded)
    image[dll_raw:dll_raw + 13] = b"KERNEL32.dll\0"
    for index, name_rva in enumerate(name_rvas):
        struct.pack_into("<Q", image, int_raw + index * 8, name_rva)
        struct.pack_into("<Q", image, iat_raw + index * 8, name_rva)
    int_rva = rva_base + int_raw - raw_base
    iat_rva = rva_base + iat_raw - raw_base
    dll_rva = rva_base + dll_raw - raw_base
    struct.pack_into("<IIIII", image, descriptor, int_rva, 0, 0, dll_rva, iat_rva)
    if args:
        shell_dll_raw, shell_name_raw = 0x6C0, 0x6D0
        shell_int_raw, shell_iat_raw = 0x780, 0x798
        if cursor > shell_dll_raw:
            raise ValueError("KERNEL32 names overlap SHELL32 metadata")
        image[shell_dll_raw:shell_dll_raw + 12] = b"SHELL32.dll\0"
        struct.pack_into("<H", image, shell_name_raw, 0)
        image[shell_name_raw + 2:shell_name_raw + 21] = b"CommandLineToArgvW\0"
        shell_name_rva = rva_base + shell_name_raw - raw_base
        struct.pack_into("<Q", image, shell_int_raw, shell_name_rva)
        struct.pack_into("<Q", image, shell_iat_raw, shell_name_rva)
        struct.pack_into("<IIIII", image, descriptor + 20, rva_base + shell_int_raw - raw_base,
                         0, 0, rva_base + shell_dll_raw - raw_base, rva_base + shell_iat_raw - raw_base)
        cursor = shell_name_raw + 21
    struct.pack_into("<II", image, opt + 112 + 8, rva_base, cursor - raw_base)
    struct.pack_into("<II", image, opt + 112 + 12 * 8, iat_rva,
                     (shell_iat_raw + 16 - iat_raw) if args else (len(functions) + 1) * 8)
    slots = {name: iat_rva + index * 8 for index, name in enumerate(functions)}
    if args:
        slots["CommandLineToArgvW"] = rva_base + shell_iat_raw - raw_base
    return bytes(image), slots


def pe_window_template() -> tuple[bytes, dict[str, int]]:
    """PE import layout for a future native window system binding.

    This is deliberately separate from the four frozen console templates: adding
    USER32/GDI32 metadata must not change any existing program's output bytes.
    The .idata section still occupies the first 4096-byte output page.
    """
    image = bytearray(pe_template(True, True, True)[0])
    section = 0x188
    struct.pack_into("<II", image, section + 8, 0xC00, 0x1000)
    struct.pack_into("<I", image, section + 16, 0xC00)
    image[0x400:0x1000] = bytes(0xC00)
    imports = {
        "KERNEL32.dll": ["ExitProcess", "GetLastError", "GetStdHandle", "ReadFile",
                         "VirtualAlloc", "VirtualFree", "WriteFile", "GetTickCount64",
                         "CreateFileA", "CloseHandle", "GetCommandLineW", "LocalFree",
                         "WideCharToMultiByte", "GetModuleHandleW"],
        "SHELL32.dll": ["CommandLineToArgvW"],
        "USER32.dll": ["DefWindowProcW", "RegisterClassW", "CreateWindowExW",
                       "ShowWindow", "PeekMessageW", "WaitMessage", "PostMessageW", "TranslateMessage",
                       "DispatchMessageW", "GetDC", "ReleaseDC", "FillRect", "FrameRect",
                       "DrawTextW", "DestroyWindow", "PostQuitMessage",
                       "GetClientRect", "LoadCursorW", "ValidateRect"],
        "GDI32.dll": ["CreateSolidBrush", "DeleteObject", "CreatePen",
                      "SelectObject", "Rectangle", "TextOutW", "SetTextColor",
                      "SetBkMode", "TextOutA", "GetClipBox"],
    }
    rva = lambda raw: raw + 0xC00
    cursor = 0x500
    int_positions = {}
    for dll, names in imports.items():
        int_positions[dll] = cursor
        cursor += 8 * (len(names) + 1)
    iat_start = cursor
    iat_positions = {}
    for dll, names in imports.items():
        iat_positions[dll] = cursor
        cursor += 8 * (len(names) + 1)
    iat_end = cursor
    slots: dict[str, int] = {}
    for index, (dll, names) in enumerate(imports.items()):
        int_raw, iat_raw = int_positions[dll], iat_positions[dll]
        dll_raw = cursor
        encoded_dll = dll.encode("ascii") + b"\0"
        image[cursor:cursor + len(encoded_dll)] = encoded_dll
        cursor += len(encoded_dll)
        for position, name in enumerate(names):
            cursor = (cursor + 1) & ~1
            name_raw = cursor
            encoded_name = name.encode("ascii") + b"\0"
            struct.pack_into("<H", image, cursor, 0)
            image[cursor + 2:cursor + 2 + len(encoded_name)] = encoded_name
            cursor += 2 + len(encoded_name)
            struct.pack_into("<Q", image, int_raw + position * 8, rva(name_raw))
            struct.pack_into("<Q", image, iat_raw + position * 8, rva(name_raw))
            if name in slots:
                raise ValueError(f"duplicate import {name}")
            slots[name] = rva(iat_raw + position * 8)
        struct.pack_into("<IIIII", image, 0x400 + index * 20,
                         rva(int_raw), 0, 0, rva(dll_raw), rva(iat_raw))
    if cursor > WINDOW_STATE_RAW:
        raise ValueError("window imports exceed the PE import page")
    for raw, value in ((WINDOW_NAME_RAW, "MosaicWindow"),
                       (WINDOW_TITLE_RAW, "Mosaic Compiler")):
        encoded = (value + "\0").encode("utf-16le")
        image[raw:raw + len(encoded)] = encoded
    opt = 0x98
    struct.pack_into("<II", image, opt + 112 + 8, 0x1000, cursor - 0x400)
    struct.pack_into("<II", image, opt + 112 + 12 * 8,
                     rva(iat_start), iat_end - iat_start)
    return bytes(image), slots


def pe_native_template(template: bytes, slots: dict[str, int], window: bool) -> tuple[bytes, dict[str, int]]:
    """Append a separate KERNEL32 import without moving any existing IAT slot."""
    image = bytearray(template)
    opt = 0x98
    section = opt + 240
    if not window:
        struct.pack_into("<II", image, section + 8, 0xC00, 0x1000)
        struct.pack_into("<I", image, section + 16, 0xC00)
    descriptor = 0x450 if window else 0x428
    cursor = (0x400 + struct.unpack_from("<I", image, opt + 112 + 12)[0] + 7) & ~7 if window else 0x800
    int_raw, iat_raw = cursor, cursor + 16
    dll_raw = cursor + 32
    name_raw = (dll_raw + len(b"KERNEL32.dll\0") + 1) & ~1
    end = name_raw + 2 + len(b"VirtualProtect\0")
    if end > WINDOW_STATE_RAW:
        raise ValueError("native import exceeds the PE import page")
    if any(image[descriptor:descriptor + 20]) or any(image[cursor:end]):
        raise ValueError("native import overlaps existing PE data")
    rva = lambda raw: raw + 0xC00
    image[dll_raw:dll_raw + 13] = b"KERNEL32.dll\0"
    image[name_raw:name_raw + 2] = b"\0\0"
    image[name_raw + 2:end] = b"VirtualProtect\0"
    struct.pack_into("<Q", image, int_raw, rva(name_raw))
    struct.pack_into("<Q", image, iat_raw, rva(name_raw))
    struct.pack_into("<IIIII", image, descriptor, rva(int_raw), 0, 0, rva(dll_raw), rva(iat_raw))
    struct.pack_into("<II", image, opt + 112 + 8, 0x1000, end - 0x400)
    iat_start = struct.unpack_from("<I", image, opt + 112 + 12 * 8)[0]
    struct.pack_into("<I", image, opt + 112 + 12 * 8 + 4, rva(iat_raw + 16) - iat_start)
    result_slots = dict(slots)
    result_slots["VirtualProtect"] = rva(iat_raw)
    return bytes(image), result_slots


def patch_lines(template: bytes) -> str:
    dynamic = set(range(0x9C, 0xA0)) | set(range(0xA8, 0xAC)) | set(range(0xD0, 0xD4)) | set(range(0x1B8, 0x1BC)) | set(range(0x1C0, 0x1C4))
    lines = []
    for at in range(0, len(template), 8):
        chunk = bytearray(template[at:at + 8])
        for index in range(len(chunk)):
            if at + index in dynamic:
                chunk[index] = 0
        value = int.from_bytes(chunk, "little")
        if value:
            lines.append(f"  (assign discard (call patch (u64 {at}) (u64 {value}) (u64 {len(chunk)})))")
    return "\n".join(lines)


def clock_patch_lines(template: bytes, clock_template: bytes) -> str:
    lines = []
    for at in range(0, len(template), 8):
        old, new = template[at:at + 8], clock_template[at:at + 8]
        if old != new:
            value = int.from_bytes(new, "little")
            lines.append(f"    (assign discard (call patch (u64 {at}) (u64 {value}) (u64 8)))")
    return "\n".join(lines)


def runtime_source(slots: dict[str, int], clock_slot: int, file_slots: dict[str, int], args_slots: dict[str, int]) -> str:
    clock_source = f""" (fn exitdiag (params ) (locals (i u64) (discard u64)) (returns u64)
  (block
  ; r002, the compiler process only: a non-zero exit code becomes code + 256 x the source
  ; byte offset of the form being compiled (st diag; st is region 3, its descriptor base
  ; at [r12 + 96]; the dispatcher saved the caller's r12 at [rbx + 24]).
  (assign i (u64 0))
  (while 64 (lt i (u64 32)) (block
   (assign discard (call b (call exitdiagbyte i)))
   (assign i (add i (u64 1)))))
  (return (u64 0))))
 (fn exitdiagbyte (params (i u64)) (locals ) (returns u64)
  (block
  ; test rcx,rcx; jz +27; mov rax,[rbx+24]; mov rax,[rax+96]; test rax,rax; jz +14;
  ; mov rax,[rax+136]; shl rax,8; or rcx,rax
  (if (lt i (u64 8)) (block (return (band (lshr (u64 4867063105064633672) (mul i (u64 8))) (u64 255)))) (block))
  (if (lt i (u64 16)) (block (return (band (lshr (u64 13872573805421611032) (mul (sub i (u64 8)) (u64 8))) (u64 255)))) (block))
  (if (lt i (u64 24)) (block (return (band (lshr (u64 150085673946740) (mul (sub i (u64 16)) (u64 8))) (u64 255)))) (block))
  (return (band (lshr (u64 13909728127078189056) (mul (sub i (u64 24)) (u64 8))) (u64 255)))))
 (fn calliat (params (slot u64)) (locals (discard u64)) (returns u64)
  (block
  (assign discard (call b (u64 255)))
  (assign discard (call b (u64 21)))
  (assign discard (call le (sub slot (add (get st pos (u64 0)) (u64 4100))) (u64 4)))
  (return (u64 0))))
 ; A Win64 function that returns BOOL, DWORD or int defines only the low 32 bits of rax. These three
 ; look at those bits alone. The 0x40 prefix changes nothing else and keeps the length of the 64-bit form.
 (fn test32 (params (r u64)) (locals (discard u64)) (returns u64)
  (block
  (assign discard (call b (u64 64)))
  (return (call rr (u64 133) r r (u64 0)))))
 (fn mov32 (params (d u64) (s u64)) (locals (discard u64)) (returns u64)
  (block
  (assign discard (call b (u64 64)))
  (return (call rr (u64 137) d s (u64 0)))))
 (fn cmp32 (params (d u64) (v u64)) (locals (discard u64)) (returns u64)
  (block
  (assign discard (call b (u64 64)))
  (assign discard (call b (u64 129)))
  (assign discard (call b (bor (u64 248) d)))
  (return (call le v (u64 4)))))
 ; GetStdHandle gives 0 for no handle and -1 for a failure: jle (142) after the test refuses both.
 (fn win_dispatch (params ) (locals (start u64) (readfix u64) (writefix u64) (clockfix u64) (clockret u64) (mapfix u64) (remapfix u64) (exitfix u64) (defaultret u64) (readfail1 u64) (readfail2 u64) (readret u64) (readbrokenfix u64) (readerrorret u64) (readbrokenret u64) (readerrorstart u64) (readbrokenstart u64) (writefail1 u64) (writefail2 u64) (writeret u64) (mapfail u64) (mapret u64) (remapfail u64) (remapret u64) (readfailstart u64) (writefailstart u64) (mapfailstart u64) (remapfailstart u64) (failstart u64) (retstart u64) (discard u64)) (returns u64)
  (block
  (assign start (get st pos (u64 0)))
  (assign discard (call push (u64 3))) (assign discard (call push (u64 5))) (assign discard (call push (u64 6))) (assign discard (call push (u64 7)))
  (assign discard (call push (u64 12))) (assign discard (call push (u64 13))) (assign discard (call push (u64 14))) (assign discard (call push (u64 15)))
  (assign discard (call mov (u64 5) (u64 0))) (assign discard (call mov (u64 12) (u64 7))) (assign discard (call mov (u64 13) (u64 6))) (assign discard (call mov (u64 14) (u64 2))) (assign discard (call mov (u64 15) (u64 10)))
  (assign discard (call mov (u64 3) (u64 4)))
  (assign discard (call b (u64 72))) (assign discard (call b (u64 131))) (assign discard (call b (u64 228))) (assign discard (call b (u64 240)))
  (assign discard (call b (u64 72))) (assign discard (call b (u64 131))) (assign discard (call b (u64 236))) (assign discard (call b (u64 96)))
  (assign discard (call mem (u64 137) (u64 8) (u64 4) (u64 72) (u64 1))) (assign discard (call mem (u64 137) (u64 9) (u64 4) (u64 80) (u64 1)))
  (assign discard (call mem (u64 137) (u64 3) (u64 4) (u64 88) (u64 1)))
  (assign discard (call imm (u64 7) (u64 5) (u64 0))) (assign readfix (call branch (u64 132)))
  (assign discard (call imm (u64 7) (u64 5) (u64 1))) (assign writefix (call branch (u64 132)))
  (assign discard (call imm (u64 7) (u64 5) (u64 228))) (assign clockfix (call branch (u64 132)))
  (assign discard (call imm (u64 7) (u64 5) (u64 9))) (assign mapfix (call branch (u64 132)))
  (assign discard (call imm (u64 7) (u64 5) (u64 25))) (assign remapfix (call branch (u64 132)))
  (assign discard (call imm (u64 7) (u64 5) (u64 60))) (assign exitfix (call branch (u64 132)))
  (assign discard (call const (u64 0) (u64 18446744073709551615))) (assign defaultret (call branch (u64 233)))
  (assign discard (call fix readfix (get st pos (u64 0))))
  (assign discard (call zero (u64 0))) (assign discard (call mem (u64 137) (u64 0) (u64 4) (u64 32) (u64 1))) (assign discard (call mem (u64 137) (u64 0) (u64 4) (u64 40) (u64 1)))
  (assign discard (call const (u64 1) (u64 18446744073709551606))) (assign discard (call calliat (u64 {slots['GetStdHandle']}))) (assign discard (call test (u64 0))) (assign readfail1 (call branch (u64 142)))
  (assign discard (call mov (u64 1) (u64 0))) (assign discard (call mov (u64 2) (u64 13))) (assign discard (call mov (u64 8) (u64 14))) (assign discard (call addrreg (u64 9) (u64 4) (u64 40)))
  (assign discard (call calliat (u64 {slots['ReadFile']}))) (assign discard (call test32 (u64 0))) (assign readfail2 (call branch (u64 132))) (assign discard (call mem (u64 139) (u64 0) (u64 4) (u64 40) (u64 1))) (assign readret (call branch (u64 233)))
  (assign readerrorstart (get st pos (u64 0))) (assign discard (call calliat (u64 {slots['GetLastError']}))) (assign discard (call cmp32 (u64 0) (u64 109))) (assign readbrokenfix (call branch (u64 132))) (assign readerrorret (call branch (u64 233)))
  (assign readbrokenstart (get st pos (u64 0))) (assign discard (call zero (u64 0))) (assign readbrokenret (call branch (u64 233)))
  (assign discard (call fix writefix (get st pos (u64 0))))
  (assign discard (call zero (u64 0))) (assign discard (call mem (u64 137) (u64 0) (u64 4) (u64 32) (u64 1))) (assign discard (call mem (u64 137) (u64 0) (u64 4) (u64 40) (u64 1)))
  (assign discard (call const (u64 1) (u64 18446744073709551605))) (assign discard (call calliat (u64 {slots['GetStdHandle']}))) (assign discard (call test (u64 0))) (assign writefail1 (call branch (u64 142)))
  (assign discard (call mov (u64 1) (u64 0))) (assign discard (call mov (u64 2) (u64 13))) (assign discard (call mov (u64 8) (u64 14))) (assign discard (call addrreg (u64 9) (u64 4) (u64 40)))
  (assign discard (call calliat (u64 {slots['WriteFile']}))) (assign discard (call test32 (u64 0))) (assign writefail2 (call branch (u64 132))) (assign discard (call mem (u64 139) (u64 0) (u64 4) (u64 40) (u64 1))) (assign writeret (call branch (u64 233)))
  (assign discard (call fix clockfix (get st pos (u64 0))))
  (assign discard (call calliat (u64 {clock_slot}))) (assign clockret (call branch (u64 233)))
  (assign discard (call fix mapfix (get st pos (u64 0))))
  (assign discard (call zero (u64 1))) (assign discard (call mov (u64 2) (u64 13))) (assign discard (call const (u64 8) (u64 12288))) (assign discard (call const (u64 9) (u64 4)))
  (assign discard (call calliat (u64 {slots['VirtualAlloc']}))) (assign discard (call test (u64 0))) (assign mapfail (call branch (u64 132))) (assign discard (call zero (u64 2))) (assign discard (call mem (u64 137) (u64 2) (u64 0) (u64 0) (u64 1))) (assign mapret (call branch (u64 233)))
  (assign discard (call fix remapfix (get st pos (u64 0))))
  (assign discard (call zero (u64 1))) (assign discard (call mov (u64 2) (u64 14))) (assign discard (call const (u64 8) (u64 12288))) (assign discard (call const (u64 9) (u64 4)))
  (assign discard (call calliat (u64 {slots['VirtualAlloc']}))) (assign discard (call test (u64 0))) (assign remapfail (call branch (u64 132))) (assign discard (call mov (u64 3) (u64 0)))
  (assign discard (call mov (u64 7) (u64 3))) (assign discard (call mov (u64 6) (u64 12))) (assign discard (call mov (u64 1) (u64 13))) (assign discard (call b (u64 252))) (assign discard (call b (u64 243))) (assign discard (call b (u64 164)))
  (assign discard (call mov (u64 1) (u64 12))) (assign discard (call zero (u64 2))) (assign discard (call const (u64 8) (u64 32768))) (assign discard (call calliat (u64 {slots['VirtualFree']})))
  (assign discard (call mov (u64 0) (u64 3))) (assign remapret (call branch (u64 233)))
  (assign discard (call fix exitfix (get st pos (u64 0)))) (assign discard (call mov (u64 1) (u64 12)))
  (if (eq (get dyn enabled (u64 0)) (u64 1)) (block (assign discard (call exitdiag))) (block))
  (assign discard (call calliat (u64 {slots['ExitProcess']}))) (assign discard (call b (u64 204)))
  (assign readfailstart (get st pos (u64 0))) (assign discard (call const (u64 1) (u64 80))) (assign discard (call calliat (u64 {slots['ExitProcess']}))) (assign discard (call b (u64 204)))
  (assign writefailstart (get st pos (u64 0))) (assign discard (call const (u64 1) (u64 81))) (assign discard (call calliat (u64 {slots['ExitProcess']}))) (assign discard (call b (u64 204)))
  (assign mapfailstart (get st pos (u64 0))) (assign discard (call const (u64 1) (u64 82))) (assign discard (call calliat (u64 {slots['ExitProcess']}))) (assign discard (call b (u64 204)))
  (assign remapfailstart (get st pos (u64 0))) (assign discard (call const (u64 1) (u64 83))) (assign discard (call calliat (u64 {slots['ExitProcess']}))) (assign discard (call b (u64 204)))
  (assign failstart (get st pos (u64 0))) (assign discard (call const (u64 0) (u64 18446744073709551615)))
  (assign retstart (get st pos (u64 0)))
  (assign discard (call mem (u64 139) (u64 8) (u64 4) (u64 72) (u64 1))) (assign discard (call mem (u64 139) (u64 9) (u64 4) (u64 80) (u64 1)))
  (assign discard (call mov (u64 2) (u64 14))) (assign discard (call mov (u64 10) (u64 15)))
  (assign discard (call mem (u64 139) (u64 4) (u64 4) (u64 88) (u64 1)))
  (assign discard (call pop (u64 15))) (assign discard (call pop (u64 14))) (assign discard (call pop (u64 13))) (assign discard (call pop (u64 12)))
  (assign discard (call pop (u64 7))) (assign discard (call pop (u64 6))) (assign discard (call pop (u64 5))) (assign discard (call pop (u64 3))) (assign discard (call b (u64 195)))
  (assign discard (call fix defaultret retstart)) (assign discard (call fix readfail1 readfailstart)) (assign discard (call fix readfail2 readerrorstart)) (assign discard (call fix readret retstart))
  (assign discard (call fix readbrokenfix readbrokenstart)) (assign discard (call fix readerrorret readfailstart)) (assign discard (call fix readbrokenret retstart))
  (assign discard (call fix writefail1 writefailstart)) (assign discard (call fix writefail2 writefailstart)) (assign discard (call fix writeret retstart)) (assign discard (call fix clockret retstart)) (assign discard (call fix mapfail mapfailstart)) (assign discard (call fix mapret retstart)) (assign discard (call fix remapfail remapfailstart)) (assign discard (call fix remapret retstart))
  (return start)))
"""
    prefix, dispatcher = clock_source.split(" (fn win_dispatch", 1)
    old = " (fn win_dispatch" + dispatcher
    old = old.replace(" (clockfix u64) (clockret u64)", "", 1)
    old = old.replace("  (assign discard (call imm (u64 7) (u64 5) (u64 228))) (assign clockfix (call branch (u64 132)))\n", "", 1)
    old = old.replace(f"  (assign discard (call fix clockfix (get st pos (u64 0))))\n  (assign discard (call calliat (u64 {clock_slot}))) (assign clockret (call branch (u64 233)))\n", "", 1)
    old = old.replace(" (assign discard (call fix clockret retstart))", "", 1)
    file_dispatch = " (fn win_dispatch_file" + dispatcher
    file_dispatch = file_dispatch.replace(" (clockfix u64) (clockret u64)",
        " (clockfix u64) (clockret u64) (filefix u64) (fileempty u64) (filenonzero u64) (fileopenbad u64) (filereadbad u64) (fileret u64) (filefailstart u64) (filebadret u64)", 1)
    file_dispatch = file_dispatch.replace(
        "  (assign discard (call imm (u64 7) (u64 5) (u64 228))) (assign clockfix (call branch (u64 132)))\n",
        "  (assign discard (call imm (u64 7) (u64 5) (u64 228))) (assign clockfix (call branch (u64 132)))\n"
        "  (assign discard (call imm (u64 7) (u64 5) (u64 500))) (assign filefix (call branch (u64 132)))\n", 1)
    file_body = f"""  (assign discard (call fix filefix (get st pos (u64 0))))
  (assign discard (call test (u64 13))) (assign fileempty (call branch (u64 132)))
  (assign discard (call mov (u64 0) (u64 12)))
  (assign discard (call rr (u64 1) (u64 0) (u64 13) (u64 1)))
  (assign discard (call load8 (u64 0) (u64 0) (u64 4294967295)))
  (assign discard (call test (u64 0))) (assign filenonzero (call branch (u64 133)))
  (assign discard (call zero (u64 0)))
  (assign discard (call mem (u64 137) (u64 0) (u64 4) (u64 32) (u64 1)))
  (assign discard (call mem (u64 137) (u64 0) (u64 4) (u64 40) (u64 1)))
  (assign discard (call mem (u64 137) (u64 0) (u64 4) (u64 48) (u64 1)))
  (assign discard (call mov (u64 1) (u64 12)))
  (assign discard (call const (u64 2) (u64 2147483648)))
  (assign discard (call const (u64 8) (u64 1)))
  (assign discard (call zero (u64 9)))
  (assign discard (call const (u64 0) (u64 3)))
  (assign discard (call mem (u64 137) (u64 0) (u64 4) (u64 32) (u64 1)))
  (assign discard (call const (u64 0) (u64 128)))
  (assign discard (call mem (u64 137) (u64 0) (u64 4) (u64 40) (u64 1)))
  (assign discard (call calliat (u64 {file_slots['CreateFileA']})))
  (assign discard (call imm (u64 7) (u64 0) (u64 4294967295)))
  (assign fileopenbad (call branch (u64 132)))
  (assign discard (call mov (u64 7) (u64 0)))
  (assign discard (call zero (u64 0)))
  (assign discard (call mem (u64 137) (u64 0) (u64 4) (u64 32) (u64 1)))
  (assign discard (call mov (u64 1) (u64 7)))
  (assign discard (call mov (u64 2) (u64 14)))
  (assign discard (call mov (u64 8) (u64 15)))
  (assign discard (call addrreg (u64 9) (u64 4) (u64 40)))
  (assign discard (call calliat (u64 {slots['ReadFile']})))
  (assign discard (call mov32 (u64 6) (u64 0)))
  (assign discard (call mov (u64 1) (u64 7)))
  (assign discard (call calliat (u64 {file_slots['CloseHandle']})))
  (assign discard (call test (u64 6))) (assign filereadbad (call branch (u64 132)))
  (assign discard (call mem (u64 139) (u64 0) (u64 4) (u64 40) (u64 1)))
  (assign fileret (call branch (u64 233)))
"""
    file_dispatch = file_dispatch.replace("  (assign discard (call fix mapfix (get st pos (u64 0))))\n",
                                          file_body + "  (assign discard (call fix mapfix (get st pos (u64 0))))\n", 1)
    file_dispatch = file_dispatch.replace(
        "  (assign discard (call fix writefail1 writefailstart))",
        "  (assign discard (call fix fileempty filefailstart)) (assign discard (call fix filenonzero filefailstart))"
        " (assign discard (call fix fileopenbad filefailstart)) (assign discard (call fix filereadbad filefailstart))"
        " (assign discard (call fix fileret retstart)) (assign discard (call fix filebadret retstart))\n"
        "  (assign discard (call fix writefail1 writefailstart))", 1)
    # Keep the other dispatcher's errors unchanged; file_read returns zero on error.
    file_dispatch = file_dispatch.replace("  (assign failstart (get st pos (u64 0))) (assign discard (call const (u64 0) (u64 18446744073709551615)))",
        "  (assign filefailstart (get st pos (u64 0))) (assign discard (call zero (u64 0)))"
        " (assign filebadret (call branch (u64 233)))\n"
        "  (assign failstart (get st pos (u64 0))) (assign discard (call const (u64 0) (u64 18446744073709551615)))", 1)
    args_dispatch = file_dispatch.replace(" (fn win_dispatch_file", " (fn win_dispatch_args", 1)
    args_dispatch = args_dispatch.replace(" (filefailstart u64) (filebadret u64)",
        " (filefailstart u64) (filebadret u64) (argfix u64) (argempty u64) (argmissing u64) (argcleanup u64) (argret u64)", 1)
    args_dispatch = args_dispatch.replace(
        "  (assign discard (call imm (u64 7) (u64 5) (u64 500))) (assign filefix (call branch (u64 132)))\n",
        "  (assign discard (call imm (u64 7) (u64 5) (u64 500))) (assign filefix (call branch (u64 132)))\n"
        "  (assign discard (call imm (u64 7) (u64 5) (u64 502))) (assign argfix (call branch (u64 132)))\n", 1)
    args_body = f"""  (assign discard (call fix argfix (get st pos (u64 0))))
  (assign discard (call zero (u64 0)))
  (assign discard (call mem (u64 137) (u64 0) (u64 4) (u64 40) (u64 1)))
  (assign discard (call calliat (u64 {args_slots['GetCommandLineW']})))
  (assign discard (call mov (u64 1) (u64 0)))
  (assign discard (call addrreg (u64 2) (u64 4) (u64 40)))
  (assign discard (call calliat (u64 {args_slots['CommandLineToArgvW']})))
  (assign discard (call test (u64 0))) (assign argempty (call branch (u64 132)))
  (assign discard (call mov (u64 7) (u64 0)))
  (assign discard (call mem (u64 139) (u64 6) (u64 4) (u64 40) (u64 1)))
  (assign discard (call imm (u64 5) (u64 6) (u64 1)))
  (assign discard (call rr (u64 57) (u64 12) (u64 6) (u64 1)))
  (assign argmissing (call branch (u64 131)))
  (assign discard (call mov (u64 0) (u64 12)))
  (assign discard (call scale (u64 0) (u64 8)))
  (assign discard (call rr (u64 1) (u64 0) (u64 7) (u64 1)))
  (assign discard (call mem (u64 139) (u64 8) (u64 0) (u64 8) (u64 1)))
  (assign discard (call mov (u64 0) (u64 13)))
  (assign discard (call mem (u64 137) (u64 0) (u64 4) (u64 32) (u64 1)))
  (assign discard (call mov (u64 0) (u64 14)))
  (assign discard (call mem (u64 137) (u64 0) (u64 4) (u64 40) (u64 1)))
  (assign discard (call zero (u64 0)))
  (assign discard (call mem (u64 137) (u64 0) (u64 4) (u64 48) (u64 1)))
  (assign discard (call mem (u64 137) (u64 0) (u64 4) (u64 56) (u64 1)))
  (assign discard (call const (u64 1) (u64 65001)))
  (assign discard (call zero (u64 2)))
  (assign discard (call const (u64 9) (u64 18446744073709551615)))
  (assign discard (call calliat (u64 {args_slots['WideCharToMultiByte']})))
  (assign discard (call mov32 (u64 6) (u64 0)))
  (assign argcleanup (call branch (u64 233)))
  (assign discard (call fix argmissing (get st pos (u64 0))))
  (assign discard (call zero (u64 6)))
  (assign discard (call fix argcleanup (get st pos (u64 0))))
  (assign discard (call mov (u64 1) (u64 7)))
  (assign discard (call calliat (u64 {args_slots['LocalFree']})))
  (assign discard (call mov (u64 0) (u64 6)))
  (assign argret (call branch (u64 233)))
"""
    args_dispatch = args_dispatch.replace("  (assign discard (call fix mapfix (get st pos (u64 0))))\n",
                                          args_body + "  (assign discard (call fix mapfix (get st pos (u64 0))))\n", 1)
    args_dispatch = args_dispatch.replace(
        "  (assign discard (call fix fileempty filefailstart))",
        "  (assign discard (call fix argempty filefailstart)) (assign discard (call fix argret retstart))\n"
        "  (assign discard (call fix fileempty filefailstart))", 1)
    save_dispatch = args_dispatch.replace(" (fn win_dispatch_args", " (fn win_dispatch_save", 1)
    save_dispatch = save_dispatch.replace(" (argret u64)",
        " (argret u64) (savefix u64) (saveempty u64) (savenonzero u64)"
        " (saveopenbad u64) (savewritebad u64) (saveret u64)", 1)
    save_dispatch = save_dispatch.replace(
        "  (assign discard (call imm (u64 7) (u64 5) (u64 502))) (assign argfix (call branch (u64 132)))\n",
        "  (assign discard (call imm (u64 7) (u64 5) (u64 502))) (assign argfix (call branch (u64 132)))\n"
        "  (assign discard (call imm (u64 7) (u64 5) (u64 503))) (assign savefix (call branch (u64 132)))\n", 1)
    save_body = f"""  (assign discard (call fix savefix (get st pos (u64 0))))
  (assign discard (call test (u64 13))) (assign saveempty (call branch (u64 132)))
  (assign discard (call mov (u64 0) (u64 12)))
  (assign discard (call rr (u64 1) (u64 0) (u64 13) (u64 1)))
  (assign discard (call load8 (u64 0) (u64 0) (u64 4294967295)))
  (assign discard (call test (u64 0))) (assign savenonzero (call branch (u64 133)))
  (assign discard (call zero (u64 0)))
  (assign discard (call mem (u64 137) (u64 0) (u64 4) (u64 32) (u64 1)))
  (assign discard (call mem (u64 137) (u64 0) (u64 4) (u64 40) (u64 1)))
  (assign discard (call mem (u64 137) (u64 0) (u64 4) (u64 48) (u64 1)))
  (assign discard (call mov (u64 1) (u64 12)))
  (assign discard (call const (u64 2) (u64 1073741824)))
  (assign discard (call zero (u64 8)))
  (assign discard (call zero (u64 9)))
  (assign discard (call const (u64 0) (u64 2)))
  (assign discard (call mem (u64 137) (u64 0) (u64 4) (u64 32) (u64 1)))
  (assign discard (call const (u64 0) (u64 128)))
  (assign discard (call mem (u64 137) (u64 0) (u64 4) (u64 40) (u64 1)))
  (assign discard (call calliat (u64 {file_slots['CreateFileA']})))
  (assign discard (call imm (u64 7) (u64 0) (u64 4294967295)))
  (assign saveopenbad (call branch (u64 132)))
  (assign discard (call mov (u64 7) (u64 0)))
  (assign discard (call zero (u64 0)))
  (assign discard (call mem (u64 137) (u64 0) (u64 4) (u64 32) (u64 1)))
  (assign discard (call mov (u64 1) (u64 7)))
  (assign discard (call mov (u64 2) (u64 14)))
  (assign discard (call mov (u64 8) (u64 15)))
  (assign discard (call addrreg (u64 9) (u64 4) (u64 40)))
  (assign discard (call calliat (u64 {slots['WriteFile']})))
  (assign discard (call mov32 (u64 6) (u64 0)))
  (assign discard (call mov (u64 1) (u64 7)))
  (assign discard (call calliat (u64 {file_slots['CloseHandle']})))
  (assign discard (call test (u64 6))) (assign savewritebad (call branch (u64 132)))
  (assign discard (call mem (u64 139) (u64 0) (u64 4) (u64 40) (u64 1)))
  (assign saveret (call branch (u64 233)))
"""
    save_dispatch = save_dispatch.replace("  (assign discard (call fix mapfix (get st pos (u64 0))))\n",
                                          save_body + "  (assign discard (call fix mapfix (get st pos (u64 0))))\n", 1)
    save_dispatch = save_dispatch.replace(
        "  (assign discard (call fix fileempty filefailstart))",
        "  (assign discard (call fix saveempty filefailstart))"
        " (assign discard (call fix savenonzero filefailstart))"
        " (assign discard (call fix saveopenbad filefailstart))"
        " (assign discard (call fix savewritebad filefailstart))"
        " (assign discard (call fix saveret retstart))\n"
        "  (assign discard (call fix fileempty filefailstart))", 1)
    helpers = """ (fn winlea (params (reg u64) (raw u64)) (locals (at u64) (discard u64)) (returns u64)
  (block
  (require (lt reg (u64 16)))
  (if (lt reg (u64 8)) (block (assign discard (call b (u64 72))))
   (block (assign discard (call b (u64 76))) (assign reg (sub reg (u64 8)))))
  (assign discard (call b (u64 141)))
  (assign discard (call b (add (u64 5) (mul reg (u64 8)))))
  (assign at (get st pos (u64 0))) (assign discard (call le (u64 0) (u64 4)))
  ; .idata raw bytes map 0xC00 ahead; .text maps 0x1000 ahead.
  (assign discard (call fix at (sub raw (u64 1024))))
  (return (u64 0))))
 (fn winloadiat (params (slot u64)) (locals (at u64) (discard u64)) (returns u64)
  (block
  (assign discard (call b (u64 72))) (assign discard (call b (u64 139)))
  (assign discard (call b (u64 5)))
  (assign at (get st pos (u64 0))) (assign discard (call le (u64 0) (u64 4)))
  (assign discard (call fix at (sub slot (u64 4096))))
  (return (u64 0))))
 (fn winstore32 (params (at u64)) (locals (discard u64)) (returns u64)
  (block
  (require (lt at (u64 128)))
  (assign discard (call b (u64 137))) (assign discard (call b (u64 68)))
  (assign discard (call b (u64 36))) (assign discard (call b at))
  (return (u64 0))))
 (fn winrgb (params) (locals (discard u64)) (returns u64)
  (block
   ; RGB in the command becomes Win32 COLORREF in eax.
   (assign discard (call b (u64 37)))
   (assign discard (call le (u64 16777215) (u64 4)))
   (assign discard (call b (u64 15))) (assign discard (call b (u64 200)))
   (assign discard (call b (u64 193))) (assign discard (call b (u64 232)))
   (assign discard (call b (u64 8)))
   (return (u64 0))))
 (fn winsign16 (params) (locals (discard u64)) (returns u64)
  (block
   ; movsx rax, ax: signed X11 and Win32 16-bit coordinates agree in u64.
   (assign discard (call b (u64 72))) (assign discard (call b (u64 15)))
   (assign discard (call b (u64 191))) (assign discard (call b (u64 192)))
   (return (u64 0))))
 (fn winhigh16 (params) (locals (discard u64)) (returns u64)
  (block
   (assign discard (call b (u64 72))) (assign discard (call b (u64 193)))
   (assign discard (call b (u64 232))) (assign discard (call b (u64 16)))
   (return (u64 0))))
"""
    return prefix + helpers + old + " (fn win_dispatch_clock" + dispatcher + file_dispatch + args_dispatch + save_dispatch


def extend_window_dispatch(source: str, slots: dict[str, int]) -> str:
    """Add a bounded window opcode to the dispatcher using the window IAT."""
    # CreateWindowExW takes twelve arguments. Keep its eight stack arguments
    # below the dispatcher's saved registers, unlike the smaller file calls.
    stack = "(call b (u64 72))) (assign discard (call b (u64 131))) (assign discard (call b (u64 236))) (assign discard (call b (u64 96)))"
    assert source.count(stack) == 1
    source = source.replace(stack,
        "(call b (u64 72))) (assign discard (call b (u64 129)))"
        " (assign discard (call b (u64 236))) (assign discard (call le (u64 160) (u64 4)))", 1)
    for old, new in ((72, 136), (80, 144), (88, 152)):
        saved = f"(u64 4) (u64 {old}) (u64 1)"
        assert source.count(saved) == 2
        source = source.replace(saved, f"(u64 4) (u64 {new}) (u64 1)")
    source = source.replace(" (retstart u64) (discard u64)) (returns u64)",
        " (retstart u64) (windowfix u64) (wbad1 u64) (wbad2 u64)"
        " (wopen u64) (wopenbad1 u64) (wopenbad2 u64) (wopenbad3 u64) (wopenbad4 u64) (wopenbusy u64) (wpoll u64) (wwait u64) (wlabel u64) (wfill u64) (wframe u64) (wclose u64) (wother u64) (wcreated u64)"
        " (wskipshow u64) (wopenret u64) (wnoclose u64) (wdestroyed u64)"
        " (wcloseret u64) (wnowindow u64) (wnopoll u64) (wothermsg u64)"
        " (wkeymsg u64) (wcharmsg u64) (wmouseleft u64) (wmouseright u64) (wpaintmsg u64)"
        " (wclosedone u64) (wkeydone u64) (wchardone u64) (wpaintdone u64) (wmousecoords u64) (wpollret u64)"
        " (wnowait u64) (wwaitret u64) (wwaitfail u64)"
        " (wnolabel u64) (wlabeldc u64) (wlabellen u64) (wlabelret u64) (wlabelfail u64)"
        " (wnofill u64) (wnodc u64) (wclipped u64) (wnobrush u64) (wfillfail u64) (wfillret u64)"
        " (wfillright u64) (wfillcall u64) (wfilldone u64)"
        " (wframeskip u64) (wframebad1 u64) (wframebad2 u64)"
        " (wframebad3 u64) (wframebad4 u64)"
        " (windowzero u64) (windowone u64)"
        " (wzeroend u64) (woneend u64) (discard u64)) (returns u64)", 1)
    branch = "  (assign discard (call imm (u64 7) (u64 5) (u64 503))) (assign savefix (call branch (u64 132)))\n"
    assert branch in source
    source = source.replace(branch, branch +
        "  (assign discard (call imm (u64 7) (u64 5) (u64 504))) (assign windowfix (call branch (u64 132)))\n", 1)
    body = f"""  (assign discard (call fix windowfix (get st pos (u64 0))))
  (assign discard (call imm (u64 7) (u64 13) (u64 2608)))
  (assign wbad1 (call branch (u64 133)))
  (assign discard (call imm (u64 7) (u64 15) (u64 48)))
  (assign wbad2 (call branch (u64 133)))
  (assign discard (call mem (u64 139) (u64 0) (u64 12) (u64 0) (u64 1)))
  (assign discard (call imm (u64 7) (u64 0) (u64 100)))
  (assign wopen (call branch (u64 132)))
  (assign discard (call imm (u64 7) (u64 0) (u64 101)))
  (assign wpoll (call branch (u64 132)))
  (assign discard (call imm (u64 7) (u64 0) (u64 104)))
  (assign wwait (call branch (u64 132)))
  (assign discard (call imm (u64 7) (u64 0) (u64 1)))
  (assign wlabel (call branch (u64 132)))
  (assign discard (call imm (u64 7) (u64 0) (u64 2)))
  (assign wfill (call branch (u64 132)))
  (assign discard (call imm (u64 7) (u64 0) (u64 3)))
  (assign wframe (call branch (u64 132)))
  (assign discard (call imm (u64 7) (u64 0) (u64 102)))
  (assign wclose (call branch (u64 132)))
  (assign wother (call branch (u64 233)))
  (assign discard (call fix wopen (get st pos (u64 0))))
  (assign discard (call mem (u64 139) (u64 0) (u64 12) (u64 8) (u64 1)))
  (assign discard (call imm (u64 7) (u64 0) (u64 1)))
  (assign wopenbad1 (call branch (u64 130)))
  (assign discard (call imm (u64 7) (u64 0) (u64 4096)))
  (assign wopenbad2 (call branch (u64 135)))
  (assign discard (call mem (u64 139) (u64 0) (u64 12) (u64 16) (u64 1)))
  (assign discard (call imm (u64 7) (u64 0) (u64 1)))
  (assign wopenbad3 (call branch (u64 130)))
  (assign discard (call imm (u64 7) (u64 0) (u64 4096)))
  (assign wopenbad4 (call branch (u64 135)))
  (assign discard (call winlea (u64 7) (u64 {WINDOW_STATE_RAW})))
  (assign discard (call mem (u64 139) (u64 0) (u64 7) (u64 0) (u64 1)))
  (assign discard (call test (u64 0)))
  (assign wopenbusy (call branch (u64 133)))
  (assign discard (call winlea (u64 7) (u64 {WINDOW_CLASS_RAW})))
  (assign discard (call winloadiat (u64 {slots['DefWindowProcW']})))
  (assign discard (call mem (u64 137) (u64 0) (u64 7) (u64 8) (u64 1)))
  (assign discard (call winlea (u64 0) (u64 {WINDOW_NAME_RAW})))
  (assign discard (call mem (u64 137) (u64 0) (u64 7) (u64 64) (u64 1)))
  (assign discard (call zero (u64 1)))
  (assign discard (call calliat (u64 {slots['GetModuleHandleW']})))
  (assign discard (call mov (u64 6) (u64 0)))
  (assign discard (call mem (u64 137) (u64 0) (u64 7) (u64 24) (u64 1)))
  (assign discard (call mov (u64 1) (u64 7)))
  (assign discard (call calliat (u64 {slots['RegisterClassW']})))
  (assign discard (call zero (u64 1)))
  (assign discard (call winlea (u64 2) (u64 {WINDOW_NAME_RAW})))
  (assign discard (call winlea (u64 8) (u64 {WINDOW_TITLE_RAW})))
  (assign discard (call const (u64 9) (u64 13565952)))
  (assign discard (call const (u64 0) (u64 2147483648)))
  (assign discard (call mem (u64 137) (u64 0) (u64 4) (u64 32) (u64 1)))
  (assign discard (call mem (u64 137) (u64 0) (u64 4) (u64 40) (u64 1)))
  (assign discard (call mem (u64 139) (u64 0) (u64 12) (u64 8) (u64 1)))
  (assign discard (call mem (u64 137) (u64 0) (u64 4) (u64 48) (u64 1)))
  (assign discard (call mem (u64 139) (u64 0) (u64 12) (u64 16) (u64 1)))
  (assign discard (call mem (u64 137) (u64 0) (u64 4) (u64 56) (u64 1)))
  (assign discard (call zero (u64 0)))
  (assign discard (call mem (u64 137) (u64 0) (u64 4) (u64 64) (u64 1)))
  (assign discard (call mem (u64 137) (u64 0) (u64 4) (u64 72) (u64 1)))
  (assign discard (call mem (u64 137) (u64 6) (u64 4) (u64 80) (u64 1)))
  (assign discard (call mem (u64 137) (u64 0) (u64 4) (u64 88) (u64 1)))
  (assign discard (call calliat (u64 {slots['CreateWindowExW']})))
  (assign discard (call test (u64 0)))
  (assign wcreated (call branch (u64 132)))
  (assign discard (call winlea (u64 7) (u64 {WINDOW_STATE_RAW})))
  (assign discard (call mem (u64 137) (u64 0) (u64 7) (u64 0) (u64 1)))
  (assign discard (call mem (u64 139) (u64 0) (u64 12) (u64 24) (u64 1)))
  (assign discard (call test (u64 0)))
  (assign wskipshow (call branch (u64 132)))
  (assign discard (call mem (u64 139) (u64 1) (u64 7) (u64 0) (u64 1)))
  (assign discard (call const (u64 2) (u64 5)))
  (assign discard (call calliat (u64 {slots['ShowWindow']})))
  (assign discard (call fix wskipshow (get st pos (u64 0))))
  (assign wopenret (call branch (u64 233)))
  (assign discard (call fix wclose (get st pos (u64 0))))
  (assign discard (call winlea (u64 7) (u64 {WINDOW_STATE_RAW})))
  (assign discard (call mem (u64 139) (u64 1) (u64 7) (u64 0) (u64 1)))
  (assign discard (call test (u64 1)))
  (assign wnoclose (call branch (u64 132)))
  (assign discard (call calliat (u64 {slots['DestroyWindow']})))
  (assign discard (call test32 (u64 0)))
  (assign wdestroyed (call branch (u64 132)))
  (assign discard (call zero (u64 0)))
  (assign discard (call mem (u64 137) (u64 0) (u64 7) (u64 0) (u64 1)))
  (assign wcloseret (call branch (u64 233)))
  (assign discard (call fix wpoll (get st pos (u64 0))))
  (assign discard (call winlea (u64 7) (u64 {WINDOW_STATE_RAW})))
  (assign discard (call mem (u64 139) (u64 2) (u64 7) (u64 0) (u64 1)))
  (assign discard (call test (u64 2)))
  (assign wnowindow (call branch (u64 132)))
  (assign discard (call winlea (u64 1) (u64 {WINDOW_MSG_RAW})))
  (assign discard (call zero (u64 8)))
  (assign discard (call zero (u64 9)))
  (assign discard (call const (u64 0) (u64 1)))
  (assign discard (call mem (u64 137) (u64 0) (u64 4) (u64 32) (u64 1)))
  (assign discard (call calliat (u64 {slots['PeekMessageW']})))
  (assign discard (call test32 (u64 0)))
  (assign wnopoll (call branch (u64 132)))
  (assign discard (call winlea (u64 7) (u64 {WINDOW_MSG_RAW})))
  ; MSG.message has 32 bits; the next four bytes are padding and can hold anything
  (assign discard (call mem (u64 139) (u64 0) (u64 7) (u64 8) (u64 0)))
  (assign discard (call zero (u64 3)))
  (assign discard (call zero (u64 5)))
  (assign discard (call zero (u64 8)))
  (assign discard (call zero (u64 9)))
  (assign discard (call imm (u64 7) (u64 0) (u64 256)))
  (assign wkeymsg (call branch (u64 132)))
  (assign discard (call imm (u64 7) (u64 0) (u64 258)))
  (assign wcharmsg (call branch (u64 132)))
  (assign discard (call imm (u64 7) (u64 0) (u64 513)))
  (assign wmouseleft (call branch (u64 132)))
  (assign discard (call imm (u64 7) (u64 0) (u64 517)))
  (assign wmouseright (call branch (u64 132)))
  (assign discard (call imm (u64 7) (u64 0) (u64 15)))
  (assign wpaintmsg (call branch (u64 132)))
  (assign discard (call imm (u64 7) (u64 0) (u64 16)))
  (assign wothermsg (call branch (u64 133)))
  (assign discard (call const (u64 2) (u64 6)))
  (assign wclosedone (call branch (u64 233)))
  (assign discard (call fix wpaintmsg (get st pos (u64 0))))
  (assign discard (call mem (u64 139) (u64 1) (u64 7) (u64 0) (u64 1)))
  (assign discard (call zero (u64 2)))
  (assign discard (call calliat (u64 {slots['ValidateRect']})))
  (assign discard (call zero (u64 8)))
  (assign discard (call zero (u64 9)))
  (assign discard (call const (u64 2) (u64 4)))
  (assign wpaintdone (call branch (u64 233)))
  (assign discard (call fix wkeymsg (get st pos (u64 0))))
  (assign discard (call const (u64 2) (u64 1)))
  (assign discard (call mem (u64 139) (u64 3) (u64 7) (u64 16) (u64 1)))
  (assign wkeydone (call branch (u64 233)))
  (assign discard (call fix wcharmsg (get st pos (u64 0))))
  (assign discard (call const (u64 2) (u64 1)))
  (assign discard (call mem (u64 139) (u64 5) (u64 7) (u64 16) (u64 1)))
  (assign wchardone (call branch (u64 233)))
  (assign discard (call fix wmouseleft (get st pos (u64 0))))
  (assign discard (call const (u64 2) (u64 2)))
  (assign wmousecoords (call branch (u64 233)))
  (assign discard (call fix wmouseright (get st pos (u64 0))))
  (assign discard (call const (u64 2) (u64 3)))
  (assign discard (call fix wmousecoords (get st pos (u64 0))))
  (assign discard (call mem (u64 139) (u64 0) (u64 7) (u64 24) (u64 1)))
  (assign discard (call winsign16))
  (assign discard (call mov (u64 8) (u64 0)))
  (assign discard (call mem (u64 139) (u64 0) (u64 7) (u64 24) (u64 1)))
  (assign discard (call winhigh16))
  (assign discard (call winsign16))
  (assign discard (call mov (u64 9) (u64 0)))
  (assign discard (call fix wclosedone (get st pos (u64 0))))
  (assign discard (call fix wkeydone (get st pos (u64 0))))
  (assign discard (call fix wchardone (get st pos (u64 0))))
  (assign discard (call fix wpaintdone (get st pos (u64 0))))
  (assign discard (call mem (u64 137) (u64 2) (u64 14) (u64 0) (u64 1)))
  (assign discard (call mem (u64 137) (u64 3) (u64 14) (u64 8) (u64 1)))
  (assign discard (call mem (u64 137) (u64 5) (u64 14) (u64 16) (u64 1)))
  (assign discard (call mem (u64 137) (u64 8) (u64 14) (u64 24) (u64 1)))
  (assign discard (call mem (u64 137) (u64 9) (u64 14) (u64 32) (u64 1)))
  (assign discard (call zero (u64 0)))
  (assign discard (call mem (u64 137) (u64 0) (u64 14) (u64 40) (u64 1)))
  (assign discard (call const (u64 0) (u64 48)))
  (assign wpollret (call branch (u64 233)))
  (assign discard (call fix wwait (get st pos (u64 0))))
  (assign discard (call winlea (u64 7) (u64 {WINDOW_STATE_RAW})))
  (assign discard (call mem (u64 139) (u64 0) (u64 7) (u64 0) (u64 1)))
  (assign discard (call test (u64 0)))
  (assign wnowait (call branch (u64 132)))
  (assign discard (call calliat (u64 {slots['WaitMessage']})))
  (assign discard (call test32 (u64 0)))
  (assign wwaitret (call branch (u64 133)))
  (assign wwaitfail (call branch (u64 233)))
  (assign discard (call fix wlabel (get st pos (u64 0))))
  (assign discard (call mem (u64 139) (u64 0) (u64 12) (u64 40) (u64 1)))
  (assign discard (call imm (u64 7) (u64 0) (u64 2560)))
  (assign wlabellen (call branch (u64 135)))
  (assign discard (call winlea (u64 7) (u64 {WINDOW_STATE_RAW})))
  (assign discard (call mem (u64 139) (u64 1) (u64 7) (u64 0) (u64 1)))
  (assign discard (call test (u64 1)))
  (assign wnolabel (call branch (u64 132)))
  (assign discard (call mov (u64 7) (u64 1)))
  (assign discard (call calliat (u64 {slots['GetDC']})))
  (assign discard (call test (u64 0)))
  (assign wlabeldc (call branch (u64 132)))
  (assign discard (call mov (u64 6) (u64 0)))
  (assign discard (call mov (u64 1) (u64 6)))
  (assign discard (call const (u64 2) (u64 1)))
  (assign discard (call calliat (u64 {slots['SetBkMode']})))
  (assign discard (call mem (u64 139) (u64 0) (u64 12) (u64 24) (u64 1)))
  (assign discard (call winrgb))
  (assign discard (call mov (u64 1) (u64 6)))
  (assign discard (call mov (u64 2) (u64 0)))
  (assign discard (call calliat (u64 {slots['SetTextColor']})))
  (assign discard (call mov (u64 1) (u64 6)))
  (assign discard (call mem (u64 139) (u64 0) (u64 12) (u64 8) (u64 1)))
  (assign discard (call winhigh16))
  (assign discard (call winsign16))
  (assign discard (call mov (u64 2) (u64 0)))
  (assign discard (call mem (u64 139) (u64 0) (u64 12) (u64 8) (u64 1)))
  (assign discard (call winsign16))
  (assign discard (call mov (u64 8) (u64 0)))
  (assign discard (call addrreg (u64 9) (u64 12) (u64 48)))
  (assign discard (call mem (u64 139) (u64 0) (u64 12) (u64 40) (u64 1)))
  (assign discard (call mem (u64 137) (u64 0) (u64 4) (u64 32) (u64 1)))
  (assign discard (call calliat (u64 {slots['TextOutA']})))
  (assign discard (call mov32 (u64 5) (u64 0)))
  (assign discard (call mov (u64 1) (u64 7)))
  (assign discard (call mov (u64 2) (u64 6)))
  (assign discard (call calliat (u64 {slots['ReleaseDC']})))
  (assign discard (call test (u64 5)))
  (assign wlabelret (call branch (u64 133)))
  (assign wlabelfail (call branch (u64 233)))
  (assign discard (call fix wfill (get st pos (u64 0))))
  (assign discard (call fix wframe (get st pos (u64 0))))
  (assign discard (call winlea (u64 7) (u64 {WINDOW_STATE_RAW})))
  (assign discard (call mem (u64 139) (u64 1) (u64 7) (u64 0) (u64 1)))
  (assign discard (call test (u64 1)))
  (assign wnofill (call branch (u64 132)))
  (assign discard (call mem (u64 139) (u64 0) (u64 12) (u64 0) (u64 1)))
  (assign discard (call imm (u64 7) (u64 0) (u64 3)))
  (assign wframeskip (call branch (u64 133)))
  (assign discard (call mem (u64 139) (u64 0) (u64 12) (u64 24) (u64 1)))
  (assign discard (call test (u64 0)))
  (assign wframebad1 (call branch (u64 132)))
  (assign discard (call imm (u64 7) (u64 0) (u64 4096)))
  (assign wframebad2 (call branch (u64 135)))
  (assign discard (call mem (u64 139) (u64 0) (u64 12) (u64 32) (u64 1)))
  (assign discard (call test (u64 0)))
  (assign wframebad3 (call branch (u64 132)))
  (assign discard (call imm (u64 7) (u64 0) (u64 4096)))
  (assign wframebad4 (call branch (u64 135)))
  (assign discard (call fix wframeskip (get st pos (u64 0))))
  (assign discard (call mov (u64 7) (u64 1)))
  (assign discard (call calliat (u64 {slots['GetDC']})))
  (assign discard (call test (u64 0)))
  (assign wnodc (call branch (u64 132)))
  (assign discard (call mov (u64 6) (u64 0)))
  ; A hidden window can have an empty clip region on a private desktop.
  ; ERROR (0) fails and NULLREGION (1) is a successful no-op. Release the DC in either case.
  (assign discard (call mov (u64 1) (u64 6)))
  (assign discard (call addrreg (u64 2) (u64 4) (u64 96)))
  (assign discard (call calliat (u64 {slots['GetClipBox']})))
  (assign discard (call mov32 (u64 5) (u64 0)))
  (assign discard (call cmp32 (u64 0) (u64 1)))
  (assign wclipped (call branch (u64 134)))
  (assign discard (call zero (u64 5)))
  (assign discard (call mem (u64 139) (u64 0) (u64 12) (u64 48) (u64 1)))
  (assign discard (call winrgb))
  (assign discard (call mov (u64 1) (u64 0)))
  (assign discard (call calliat (u64 {slots['CreateSolidBrush']})))
  (assign discard (call mov (u64 3) (u64 0)))
  (assign discard (call test (u64 3)))
  (assign wnobrush (call branch (u64 132)))
  (assign discard (call mem (u64 139) (u64 0) (u64 12) (u64 8) (u64 1)))
  (assign discard (call winstore32 (u64 96)))
  (assign discard (call mem (u64 139) (u64 0) (u64 12) (u64 16) (u64 1)))
  (assign discard (call winstore32 (u64 100)))
  (assign discard (call mem (u64 139) (u64 0) (u64 12) (u64 24) (u64 1)))
  (assign discard (call winstore32 (u64 104)))
  (assign discard (call mem (u64 139) (u64 0) (u64 12) (u64 32) (u64 1)))
  (assign discard (call winstore32 (u64 108)))
  (assign discard (call mem (u64 139) (u64 0) (u64 12) (u64 0) (u64 1)))
  (assign discard (call imm (u64 7) (u64 0) (u64 3)))
  (assign wfillright (call branch (u64 133)))
  (assign discard (call mem (u64 139) (u64 0) (u64 4) (u64 104) (u64 1)))
  (assign discard (call mem (u64 139) (u64 1) (u64 4) (u64 96) (u64 1)))
  (assign discard (call rr (u64 1) (u64 0) (u64 1) (u64 1)))
  (assign discard (call winstore32 (u64 104)))
  (assign discard (call mem (u64 139) (u64 0) (u64 4) (u64 108) (u64 1)))
  (assign discard (call mem (u64 139) (u64 1) (u64 4) (u64 100) (u64 1)))
  (assign discard (call rr (u64 1) (u64 0) (u64 1) (u64 1)))
  (assign discard (call winstore32 (u64 108)))
  (assign discard (call fix wfillright (get st pos (u64 0))))
  (assign discard (call mov (u64 1) (u64 6)))
  (assign discard (call addrreg (u64 2) (u64 4) (u64 96)))
  (assign discard (call mov (u64 8) (u64 3)))
  (assign discard (call mem (u64 139) (u64 0) (u64 12) (u64 0) (u64 1)))
  (assign discard (call imm (u64 7) (u64 0) (u64 3)))
  (assign wfillcall (call branch (u64 133)))
  (assign discard (call calliat (u64 {slots['FrameRect']})))
  (assign wfilldone (call branch (u64 233)))
  (assign discard (call fix wfillcall (get st pos (u64 0))))
  (assign discard (call calliat (u64 {slots['FillRect']})))
  (assign discard (call fix wfilldone (get st pos (u64 0))))
  (assign discard (call mov32 (u64 5) (u64 0)))
  (assign discard (call mov (u64 1) (u64 3)))
  (assign discard (call calliat (u64 {slots['DeleteObject']})))
  (assign discard (call fix wclipped (get st pos (u64 0))))
  (assign discard (call fix wnobrush (get st pos (u64 0))))
  (assign discard (call mov (u64 1) (u64 7)))
  (assign discard (call mov (u64 2) (u64 6)))
  (assign discard (call calliat (u64 {slots['ReleaseDC']})))
  (assign discard (call test (u64 5)))
  (assign wfillfail (call branch (u64 132)))
  (assign wfillret (call branch (u64 233)))
  (assign windowzero (get st pos (u64 0)))
  (assign discard (call zero (u64 0)))
  (assign wzeroend (call branch (u64 233)))
  (assign windowone (get st pos (u64 0)))
  (assign discard (call const (u64 0) (u64 1)))
  (assign woneend (call branch (u64 233)))
"""
    marker = "  (assign discard (call fix mapfix (get st pos (u64 0))))\n"
    assert marker in source
    source = source.replace(marker, body + marker, 1)
    fixes = """  (assign discard (call fix wbad1 windowzero))
  (assign discard (call fix wbad2 windowzero))
  (assign discard (call fix wopenbad1 windowzero))
  (assign discard (call fix wopenbad2 windowzero))
  (assign discard (call fix wopenbad3 windowzero))
  (assign discard (call fix wopenbad4 windowzero))
  (assign discard (call fix wopenbusy windowzero))
  (assign discard (call fix wother windowzero))
  (assign discard (call fix wcreated windowzero))
  (assign discard (call fix wnoclose windowzero))
  (assign discard (call fix wdestroyed windowzero))
  (assign discard (call fix wnowindow windowzero))
  (assign discard (call fix wnopoll windowzero))
  (assign discard (call fix wothermsg windowzero))
  (assign discard (call fix wnowait windowzero))
  (assign discard (call fix wwaitfail windowzero))
  (assign discard (call fix wnolabel windowzero))
  (assign discard (call fix wlabeldc windowzero))
  (assign discard (call fix wlabellen windowzero))
  (assign discard (call fix wlabelfail windowzero))
  (assign discard (call fix wnofill windowzero))
  (assign discard (call fix wnodc windowzero))
  (assign discard (call fix wfillfail windowzero))
  (assign discard (call fix wframebad1 windowzero))
  (assign discard (call fix wframebad2 windowzero))
  (assign discard (call fix wframebad3 windowzero))
  (assign discard (call fix wframebad4 windowzero))
  (assign discard (call fix wopenret windowone))
  (assign discard (call fix wwaitret windowone))
  (assign discard (call fix wlabelret windowone))
  (assign discard (call fix wcloseret windowone))
  (assign discard (call fix wfillret windowone))
  (assign discard (call fix wpollret retstart))
  (assign discard (call fix wzeroend retstart))
  (assign discard (call fix woneend retstart))
"""
    marker = "  (return start)))"
    assert source.count(marker) == 1
    return source.replace(marker, fixes + marker, 1)


def native_dispatch_source() -> str:
    blob = bytes.fromhex(WIN_NATIVE_EXEC_HEX)
    if len(blob) != 3216:
        raise ValueError("Windows native execution shim is not pinned")
    lines = [" (fn emit_win_native_exec (params) (locals (discard u64)) (returns u64)",
             "  (block", "   ; NATIVE_EXEC_BYTES_BEGIN"]
    for at in range(0, len(blob), 8):
        chunk = blob[at:at + 8]
        lines.append(f"   (assign discard (call le (u64 {int.from_bytes(chunk, 'little')}) (u64 {len(chunk)})))")
    lines.extend(["   ; NATIVE_EXEC_BYTES_END", "   (return (u64 0))))"])
    return "\n".join(lines) + "\n" + """ (fn win_dispatch_native
  (params (withwindow u64) (allocslot u64) (protectslot u64) (freeslot u64))
  (locals (start u64) (nativefix u64) (basefix u64) (nativecall u64) (base u64) (discard u64))
  (returns u64)
  (block
   (assign start (get st pos (u64 0)))
   (assign discard (call imm (u64 7) (u64 0) (u64 505)))
   (assign nativefix (call branch (u64 132)))
   (assign basefix (call branch (u64 233)))
   (assign discard (call fix nativefix (get st pos (u64 0))))
   (assign discard (call mov (u64 1) (u64 7)))
   (assign discard (call mov (u64 8) (u64 2)))
   (assign discard (call mov (u64 2) (u64 6)))
   (assign discard (call mov (u64 9) (u64 10)))
   (assign discard (call push (u64 3)))
   (assign discard (call mov (u64 3) (u64 4)))
   (assign discard (call b (u64 72))) (assign discard (call b (u64 131)))
   (assign discard (call b (u64 228))) (assign discard (call b (u64 240)))
   (assign discard (call b (u64 72))) (assign discard (call b (u64 131)))
   (assign discard (call b (u64 236))) (assign discard (call b (u64 64)))
   (assign discard (call winloadiat allocslot))
   (assign discard (call mem (u64 137) (u64 0) (u64 4) (u64 40) (u64 1)))
   (assign discard (call winloadiat protectslot))
   (assign discard (call mem (u64 137) (u64 0) (u64 4) (u64 48) (u64 1)))
   (assign discard (call winloadiat freeslot))
   (assign discard (call mem (u64 137) (u64 0) (u64 4) (u64 56) (u64 1)))
   (assign discard (call addrreg (u64 0) (u64 4) (u64 40)))
   (assign discard (call mem (u64 137) (u64 0) (u64 4) (u64 32) (u64 1)))
   (assign nativecall (call branch (u64 232)))
   (assign discard (call mov (u64 4) (u64 3)))
   (assign discard (call pop (u64 3)))
   (assign discard (call b (u64 195)))
   (if (eq withwindow (u64 1))
    (block (assign base (call win_dispatch_window)))
    (block (assign base (call win_dispatch_save))))
   (assign discard (call fix basefix base))
   (assign discard (call fix nativecall (get st pos (u64 0))))
   (assign discard (call emit_win_native_exec))
   (return start)))
"""


def header_source(template: bytes, clock_template: bytes, file_template: bytes,
                  args_template: bytes, window_template: bytes,
                  native_template: bytes, window_native_template: bytes) -> str:
    return f""" (fn pe_header (params ) (locals (code_size u64) (raw_size u64) (image_size u64) (discard u64)) (returns u64)
  (block
  (assign code_size (sub (get st pos (u64 0)) (u64 4096)))
  (assign raw_size (mul (udiv (add code_size (u64 511)) (u64 512)) (u64 512)))
  (assign image_size (add (u64 8192) (mul (udiv (add code_size (u64 4095)) (u64 4096)) (u64 4096))))
  (while 150000000 (lt (get st pos (u64 0)) (add (u64 4096) raw_size)) (block (assign discard (call b (u64 0)))))
{patch_lines(template)}
  (if (and (eq (get wp system (u64 0)) (u64 1)) (or (eq (get wp system2 (u64 0)) (u64 1)) (not (lt (get wp binds (u64 0)) (u64 3))))) (block
{clock_patch_lines(template, clock_template)}) (block))
  (if (and (eq (get wp system (u64 0)) (u64 1)) (or (eq (get wp system2 (u64 0)) (u64 1)) (not (lt (get wp binds (u64 0)) (u64 4))))) (block
{clock_patch_lines(clock_template, file_template)}) (block))
  (if (and (eq (get wp system (u64 0)) (u64 1)) (or (eq (get wp system2 (u64 0)) (u64 1)) (not (lt (get wp binds (u64 0)) (u64 5))))) (block
{clock_patch_lines(file_template, args_template)}) (block))
  (if (eq (get wp window (u64 0)) (u64 1)) (block
{clock_patch_lines(args_template, window_template)}) (block))
  (if (eq (get wp nativeexec (u64 0)) (u64 1)) (block
   (if (eq (get wp window (u64 0)) (u64 1)) (block
{clock_patch_lines(window_template, window_native_template)}) (block
{clock_patch_lines(args_template, native_template)}))) (block))
  (assign discard (call patch (u64 156) raw_size (u64 4)))
  (assign discard (call patch (u64 168) (add (get dyn entryoffset (u64 0)) (u64 4096)) (u64 4)))
  (assign discard (call patch (u64 208) image_size (u64 4)))
  (assign discard (call patch (u64 440) code_size (u64 4)))
  (assign discard (call patch (u64 448) raw_size (u64 4)))
  (return (get st pos (u64 0)))))
"""


def derive() -> bytes:
    raw = BASE.read_bytes()
    if hashlib.sha256(raw).hexdigest() != EXPECTED_BASE_SHA256:
        raise SystemExit("BASE_COMPILER_SOURCE_CHANGED")
    text = raw.decode("ascii")
    # The Linux runtime reports refusal offsets through a stderr syscall.
    # Windows process status already carries that offset, so keep its derived
    # runtime and compiler bytes unchanged when this Linux-only block changes.
    linux_diagnostic = """   ; Only the native_compiler runtime sends MCDIAG01 and the source offset.
   ; Ordinary program halts keep their prior stderr and output bytes. Linux
   ; process status retains only the refusal category. The marker uses
   ; st relocs, next to st diag; both are no longer needed after a halt.
   (if (and (not (eq k (u64 0))) (eq (get dyn enabled (u64 0)) (u64 1))) (block
   (assign discard (call test (u64 12)))
   (assign diag_skip1 (call branch (u64 132)))
   (assign discard (call mem (u64 139) (u64 6) (u64 12) (u64 96) (u64 1)))
   (assign discard (call test (u64 6)))
   (assign diag_skip2 (call branch (u64 132)))
   (assign discard (call const (u64 0) (u64 3544411252468237133)))
   (assign discard (call mem (u64 137) (u64 0) (u64 6) (u64 128) (u64 1)))
   (assign discard (call imm (u64 0) (u64 6) (u64 128)))
   (assign discard (call const (u64 7) (u64 2)))
   (assign discard (call const (u64 2) (u64 16)))
   (assign discard (call sys (u64 1)))
   (assign discard (call fix diag_skip1 (get st pos (u64 0))))
   (assign discard (call fix diag_skip2 (get st pos (u64 0))))) (block))
"""
    linux_only = [
        (" (diag_skip1 u64) (diag_skip2 u64)", ""),
        (linux_diagnostic, ""),
        ("  (if (eq (get dyn enabled (u64 0)) (u64 1)) (block\n   (assign discard (call zero (u64 12)))) (block))\n", ""),
    ]
    for old, new in linux_only:
        if text.count(old) != 1:
            raise SystemExit("LINUX_DIAGNOSTIC_DERIVATION_CHANGED")
        text = text.replace(old, new, 1)
    # The Linux socket state is not part of a Windows program's arena layout.
    linux_state = """  (if (eq (get wp window (u64 0)) (u64 1)) (block
   (put wp windowcell (u64 0) (get st cells (u64 0)))
   (put st cells (u64 0) (add (get st cells (u64 0)) (u64 1)))) (block))
"""
    if text.count(linux_state) != 1:
        raise SystemExit("LINUX_WINDOW_STATE_ALLOCATION_CHANGED")
    text = text.replace(linux_state, "", 1)
    template, slots = pe_template()
    clock_template, clock_slots = pe_template(True)
    file_template, file_slots = pe_template(True, True)
    args_template, args_slots = pe_template(True, True, True)
    window_template, window_slots = pe_window_template()
    native_template, native_slots = pe_native_template(args_template, args_slots, False)
    window_native_template, window_native_slots = pe_native_template(window_template, window_slots, True)
    text = text.replace("(arena dyn 1 (record (enabled u64) (growentry u64)))", "(arena dyn 1 (record (enabled u64) (growentry u64) (sysentry u64) (entryoffset u64)))", 1)
    old_sys = """ (fn sys (params (n u64)) (locals (discard u64)) (returns u64)\n  (block\n  (assign discard (call const (u64 0) n))\n  (assign discard (call b (u64 15)))\n  (assign discard (call b (u64 5)))\n  (return (u64 0))))\n"""
    new_sys = """ (fn sys (params (n u64)) (locals (discard u64)) (returns u64)\n  (block\n  (assign discard (call const (u64 0) n))\n  (assign discard (call jump (u64 232) (get dyn sysentry (u64 0))))\n  (return (u64 0))))\n"""
    if old_sys not in text:
        raise SystemExit("SYS_EMITTER_NOT_FOUND")
    text = text.replace(old_sys, new_sys, 1)
    window_runtime = runtime_source(window_slots, window_slots["GetTickCount64"],
                                    window_slots, window_slots)
    window_dispatch = window_runtime[window_runtime.index(" (fn win_dispatch_save"):]
    window_dispatch = window_dispatch.replace(" (fn win_dispatch_save",
                                              " (fn win_dispatch_window", 1)
    window_dispatch = extend_window_dispatch(window_dispatch, window_slots)
    text = text.replace(" (fn emitgrow",
                        runtime_source(slots, clock_slots["GetTickCount64"],
                                       file_slots, args_slots) + window_dispatch +
                        native_dispatch_source() + " (fn emitgrow", 1)
    clock_start = "  (if (and (eq (get wp system (u64 0)) (u64 1)) (or (eq (get wp system2 (u64 0)) (u64 1)) (not (lt (get wp binds (u64 0)) (u64 3))))) (block\n"
    clock_at = text.index(clock_start, text.index(" (fn runtime_legacy"))
    clock_end = text.index("  (assign discard (call fix initial", clock_at)
    text = text[:clock_at] + clock_start + """   (assign osclock (get st pos (u64 0)))
   (assign discard (call sys (u64 228)))
   (assign discard (call b (u64 195)))) (block))
  (if (and (eq (get wp system (u64 0)) (u64 1)) (or (eq (get wp system2 (u64 0)) (u64 1)) (not (lt (get wp binds (u64 0)) (u64 4))))) (block
   (assign osfile (get st pos (u64 0)))
   (assign discard (call push (u64 7)))
   (assign discard (call push (u64 6)))
   (assign discard (call mov (u64 7) (u64 1)))
   (assign discard (call mov (u64 6) (u64 2)))
   (assign discard (call mov (u64 2) (u64 8)))
   (assign discard (call mov (u64 10) (u64 9)))
   (assign discard (call sys (u64 500)))
   (assign discard (call pop (u64 6)))
   (assign discard (call pop (u64 7)))
   (assign discard (call b (u64 195)))) (block))
  (if (and (eq (get wp system (u64 0)) (u64 1)) (or (eq (get wp system2 (u64 0)) (u64 1)) (not (lt (get wp binds (u64 0)) (u64 5))))) (block
   (assign osarg (get st pos (u64 0)))
   (assign discard (call push (u64 7)))
   (assign discard (call push (u64 6)))
   (assign discard (call mov (u64 7) (u64 1)))
   (assign discard (call mov (u64 6) (u64 2)))
   (assign discard (call mov (u64 2) (u64 8)))
   (assign discard (call sys (u64 502)))
   (assign discard (call pop (u64 6)))
   (assign discard (call pop (u64 7)))
   (assign discard (call b (u64 195)))) (block))
  (if (and (eq (get wp system (u64 0)) (u64 1)) (or (eq (get wp system2 (u64 0)) (u64 1)) (eq (get wp binds (u64 0)) (u64 6)))) (block
   (assign osfilewrite (get st pos (u64 0)))
   (assign discard (call push (u64 7)))
   (assign discard (call push (u64 6)))
   (assign discard (call mov (u64 7) (u64 1)))
   (assign discard (call mov (u64 6) (u64 2)))
   (assign discard (call mov (u64 2) (u64 8)))
   (assign discard (call mov (u64 10) (u64 9)))
   (assign discard (call sys (u64 503)))
   (assign discard (call pop (u64 6)))
   (assign discard (call pop (u64 7)))
   (assign discard (call b (u64 195)))) (block))
  (if (eq (get wp window (u64 0)) (u64 1)) (block
   (assign oswindow (get st pos (u64 0)))
   (assign discard (call push (u64 7)))
   (assign discard (call push (u64 6)))
   (assign discard (call mov (u64 7) (u64 1)))
   (assign discard (call mov (u64 6) (u64 2)))
   (assign discard (call mov (u64 2) (u64 8)))
   (assign discard (call mov (u64 10) (u64 9)))
   (assign discard (call sys (u64 504)))
   (assign discard (call pop (u64 6)))
   (assign discard (call pop (u64 7)))
   (assign discard (call b (u64 195)))) (block))
  (if (eq (get wp nativeexec (u64 0)) (u64 1)) (block
   (assign osnative (get st pos (u64 0)))
   (assign discard (call push (u64 7)))
   (assign discard (call push (u64 6)))
   (assign discard (call mov (u64 7) (u64 1)))
   (assign discard (call mov (u64 6) (u64 2)))
   (assign discard (call mov (u64 2) (u64 8)))
   (assign discard (call mov (u64 10) (u64 9)))
   (assign discard (call sys (u64 505)))
   (assign discard (call pop (u64 6)))
   (assign discard (call pop (u64 7)))
   (assign discard (call b (u64 195)))) (block))
""" + text[clock_end:]
    marker = "  (put st pos (u64 0) (u64 4096))\n"
    replacement = marker + """  (if (or (eq (get wp window (u64 0)) (u64 1)) (and (eq (get wp system (u64 0)) (u64 1)) (or (eq (get wp system2 (u64 0)) (u64 1)) (eq (get wp binds (u64 0)) (u64 6))))) (block
   (if (eq (get wp window (u64 0)) (u64 1)) (block
    (put dyn sysentry (u64 0) (call win_dispatch_window))) (block
    (put dyn sysentry (u64 0) (call win_dispatch_save))))) (block
   (if (and (eq (get wp system (u64 0)) (u64 1)) (eq (get wp binds (u64 0)) (u64 5))) (block
    (put dyn sysentry (u64 0) (call win_dispatch_args))) (block
   (if (and (eq (get wp system (u64 0)) (u64 1)) (eq (get wp binds (u64 0)) (u64 4))) (block
    (put dyn sysentry (u64 0) (call win_dispatch_file))) (block
    (if (and (eq (get wp system (u64 0)) (u64 1)) (eq (get wp binds (u64 0)) (u64 3))) (block
     (put dyn sysentry (u64 0) (call win_dispatch_clock))) (block
     (put dyn sysentry (u64 0) (call win_dispatch))))))))))
  (put dyn entryoffset (u64 0) (get st pos (u64 0)))
"""
    native_selector = f"""  (if (eq (get wp nativeexec (u64 0)) (u64 1)) (block
   (if (eq (get wp window (u64 0)) (u64 1)) (block
    (put dyn sysentry (u64 0) (call win_dispatch_native (u64 1)
     (u64 {window_native_slots['VirtualAlloc']}) (u64 {window_native_slots['VirtualProtect']})
     (u64 {window_native_slots['VirtualFree']})))) (block
    (put dyn sysentry (u64 0) (call win_dispatch_native (u64 0)
     (u64 {native_slots['VirtualAlloc']}) (u64 {native_slots['VirtualProtect']})
     (u64 {native_slots['VirtualFree']})))))) (block
"""
    replacement = replacement.replace(marker, marker + native_selector, 1)
    replacement = replacement.replace("  (put dyn entryoffset", "  ))\n  (put dyn entryoffset", 1)
    if text.count(marker) != 2:
        raise SystemExit("RUNTIME_ENTRY_COUNT_CHANGED")
    text = text.replace(marker, replacement)
    start = text.index(" (fn elf_header")
    end = text.index(" (fn normalized_index", start)
    text = text[:start] + header_source(template, clock_template, file_template,
                                      args_template, window_template,
                                      native_template, window_native_template) + text[end:]
    text = text.replace("(return (call elf_header))", "(return (call pe_header))", 1)
    return (text.rstrip("\n") + "\n").encode("ascii")


def main() -> int:
    value = derive()
    OUTPUT.write_bytes(value)
    print(f"{OUTPUT.name} {len(value)} {hashlib.sha256(value).hexdigest()}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
