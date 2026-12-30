"""Instruction and branch checks corresponding to mosaic-loader.c's r010 body check.

The first no-GCC Linux loader uses this on each compiler-produced ELF before mapping it.
It also runs over the Linux kit's deliberately changed bodies to check refusal parity.
"""
from __future__ import annotations

import struct
from dataclasses import dataclass

PLAIN, JMP, JCC, CALL, RET, HOSTCALL = range(6)
PROLOGUE = b"\x55\x48\x89\xe5"


@dataclass
class Insn:
    length: int
    kind: int = PLAIN
    r11: bool = False
    rip: bool = False
    lea: bool = False
    target: int = 0
    used: int = 0


def decode(t: bytes, at: int, end: int) -> Insn | None:
    i, imm, prefix, rex, mod, reg, rel = at, 0, 0, 0, 0, 0, 0
    kind, r11, rip, lea, target, used = PLAIN, False, False, False, 0, 0
    if i >= end: return None
    if t[i] == 0xc4:
        if i + 5 > end or t[i + 1] != 0xe2 or t[i + 2] & 0x87 != 0x81 or t[i + 3] != 0xb9 or t[i + 4] < 0xc0:
            return None
        return Insn(5)
    if t[i] in (0x66, 0xf2, 0xf3):
        prefix = t[i]
        i += 1
    if i < end and t[i] & 0xf0 == 0x40:
        rex = t[i]
        i += 1
    if i >= end: return None
    op = t[i]
    i += 1

    def operand(reg_is_operand=True):
        nonlocal i, mod, reg, r11, rip, target, used
        if i >= end: return False
        m = t[i]
        i += 1
        mod, reg, rm = m >> 6, (m >> 3) & 7, m & 7
        if reg | (8 if rex & 4 else 0) == 11: r11 = True
        if reg_is_operand: used |= 1 << (reg | (8 if rex & 4 else 0))
        if mod == 3:
            if rm | (8 if rex & 1 else 0) == 11: r11 = True
            used |= 1 << (rm | (8 if rex & 1 else 0))
            return True
        if rm == 4:
            if i >= end: return False
            sib = t[i]
            i += 1
            base, index = sib & 7, (sib >> 3) & 7 | (8 if rex & 2 else 0)
            if index == 11: r11 = True
            if index != 4: used |= 1 << index
            if mod == 0 and base == 5: return False
            if base | (8 if rex & 1 else 0) == 11: r11 = True
            used |= 1 << (base | (8 if rex & 1 else 0))
        elif mod == 0 and rm == 5:
            if i + 4 > end: return False
            target = struct.unpack_from("<i", t, i)[0]
            i += 4
            rip = True
            return True
        elif rm | (8 if rex & 1 else 0) == 11:
            r11 = True
            used |= 1 << (rm | (8 if rex & 1 else 0))
        else:
            used |= 1 << (rm | (8 if rex & 1 else 0))
        if mod == 1:
            if i + 1 > end: return False
            i += 1
        if mod == 2:
            if i + 4 > end: return False
            i += 4
        return True

    if op == 0x0f:
        if i >= end: return None
        op = 0x100 | t[i]
        i += 1
        if prefix == 0:
            if 0x180 <= op <= 0x18f: kind, rel = JCC, 4
            elif 0x190 <= op <= 0x19f:
                if not operand() or reg: return None
            elif op in (0x1af, 0x1b6):
                if not operand(): return None
            elif op == 0x1ba:
                if not operand() or reg < 6: return None
                imm = 1
            elif op == 0x1ae:
                if not operand() or mod == 3 or reg not in (2, 3): return None
            else: return None
        elif prefix == 0xf2:
            if op not in (0x110, 0x151, 0x158, 0x159, 0x15c, 0x15e, 0x12a, 0x12c): return None
            if not operand() or mod != 3: return None
        elif prefix == 0x66:
            if op == 0x13a:
                if i >= end or t[i] != 0x0b: return None
                i += 1
                if not operand(): return None
                imm = 1
            elif op in (0x16e, 0x17e, 0x12e, 0x157):
                if not operand(): return None
            else: return None
            if mod != 3: return None
        else: return None
    elif prefix == 0xf3:
        if op != 0xa5 or rex != 0x48: return None
    elif prefix:
        return None
    elif op in (0x01, 0x03, 0x09, 0x0b, 0x20, 0x21, 0x29, 0x31, 0x39, 0x3b,
                0x63, 0x85, 0x88, 0x89, 0x8b):
        if not operand(): return None
    elif op == 0x8d:
        if not operand() or mod == 3: return None
        lea = True
    elif op == 0x69:
        if not operand(): return None
        imm = 4
    elif op in (0x2d, 0x3d): imm = 4
    elif op in (0x50, 0x55, 0x58, 0x59, 0x5a, 0x5d, 0x5e, 0x5f):
        if (op & 7) | (8 if rex & 1 else 0) == 11: r11 = True
        used |= 1 << ((op & 7) | (8 if rex & 1 else 0))
    elif op in (0x81, 0x83):
        if not operand(False) or reg in (2, 3): return None
        imm = 4 if op == 0x81 else 1
    elif op == 0x99: pass
    elif op == 0xa8: imm = 1
    elif op in (0xb8, 0xb9, 0xba, 0xbf):
        if (op & 7) | (8 if rex & 1 else 0) == 11: r11 = True
        used |= 1 << ((op & 7) | (8 if rex & 1 else 0))
        imm = 8 if rex & 8 else 4
    elif op == 0xc1:
        if not operand(False) or reg not in (4, 5, 7): return None
        imm = 1
    elif op in (0xd1, 0xd3):
        if not operand(False) or reg not in (4, 5, 7): return None
    elif op == 0xc3: kind = RET
    elif op == 0xe8: kind, rel = CALL, 4
    elif op == 0xe9: kind, rel = JMP, 4
    elif op == 0xf6:
        if not operand(False) or reg != 0: return None
        imm = 1
    elif op == 0xf7:
        if not operand(False) or reg < 3: return None
    elif op == 0xff:
        if rex == 0x41 and i < end and t[i] == 0xd3:
            i += 1
            kind, r11 = HOSTCALL, True
        elif not operand(False) or reg > 1:
            return None
    elif 0x70 <= op <= 0x7f:
        kind, rel = JCC, 1
    else:
        return None
    if rel:
        if i + rel > end: return None
        disp = struct.unpack_from("<b" if rel == 1 else "<i", t, i)[0]
        i += rel
        target = i + disp
    if i + imm > end: return None
    i += imm
    if rip: target += i
    return Insn(i - at, kind, r11, rip, lea, target, used)


def verify_body(t: bytes, body: int, end: int, first: int, stub: int, stubs: int,
                entry: int, host_cell: int, bindings: int, data: list[int]):
    starts, host_inside, instructions = set(), set(), []
    at = body
    step = 0
    load = 0
    def refuse(at, reason):
        raise ValueError(f"mosaic-loader: the body is refused at byte 0x{at:x} of the code: {reason}")
    def is_exit(target, code): return target == first + code * stub
    while at < end:
        x = decode(t, at, end)
        if x is None: refuse(at, "an instruction the compiler does not emit")
        starts.add(at)
        instructions.append((at, x))
        s = t[at:at + x.length]
        if step == 0 and host_cell >= 0 and x.length == 8 and s[:4] == b"\x4d\x8b\x9c\x24" and struct.unpack_from("<I", s, 4)[0] == host_cell * 8:
            step, load = 1, at
        elif step in (1, 4):
            if x.length != 3 or s != b"\x4d\x85\xdb": refuse(at, "the host call sequence differs")
            step += 1
        elif step in (2, 5):
            if x.kind != JCC or x.length != 6 or s[1] != 0x84 or not is_exit(x.target, 11):
                refuse(at, "the host call sequence differs")
            step += 1
        elif step == 3:
            if x.length != 7 or s[:3] != b"\x4d\x8b\x9b" or struct.unpack_from("<I", s, 3)[0] % 8 or struct.unpack_from("<I", s, 3)[0] // 8 >= bindings:
                refuse(at, "the host call sequence differs (binding index)")
            step += 1
        elif step == 6:
            if x.kind == HOSTCALL:
                host_inside.update(range(load + 1, at + 1))
                step = 0
            elif x.r11 or x.kind != PLAIN:
                refuse(at, "r11 named, or a branch, inside a host call sequence")
        elif x.r11:
            refuse(at, "a host call without its sequence" if x.kind == HOSTCALL else "r11 named outside a host call sequence")
        at += x.length
    if at != end or step:
        refuse(at, "the code does not end with a whole instruction")
    if not instructions or entry not in starts or t[entry:entry + 4] != PROLOGUE:
        refuse(entry, "the entry function is not a function of the body")
    for at, x in instructions:
        if x.kind in (JMP, JCC, CALL):
            target = x.target
            inside = body <= target < end
            if inside and target not in starts: refuse(at, "a branch lands inside an instruction")
            if inside and target in host_inside: refuse(at, "a branch lands inside a host call sequence")
            if x.kind == CALL:
                if not inside or t[target:target + 4] != PROLOGUE:
                    refuse(at, "a call that does not land on a function of the body")
            elif not inside and not any(is_exit(target, code) for code in range(1, stubs)):
                refuse(at, "a jump that leaves the body")
        if x.rip and (not x.lea or x.target not in data):
            refuse(at, "a rip-relative operand that is not a lea of constant bytes")
    if instructions[-1][1].kind not in (RET, JMP):
        refuse(instructions[-1][0], "the code may run on past its end")
