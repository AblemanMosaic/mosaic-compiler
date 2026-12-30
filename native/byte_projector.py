"""Toolchain-free instruction inventory for the Windows body projectors.

The retained objdump route remains an independent check. This route uses the same
closed instruction grammar as the GCC-free Linux loader and validates the complete
body before either projector copies or patches any code.
"""
from __future__ import annotations

from python_body_validator import CALL, HOSTCALL, JCC, JMP, decode, verify_body


def inventory(text, user, end, main, tail, address):
    host = -1 if tail is None or tail["host_cell"] is None else tail["host_cell"]
    bindings = 0 if tail is None else len(tail["bindings"])
    data = [] if tail is None else [end + item["offset"] for item in tail["data"]]
    verify_body(text, user, end, 0x273, 27, 32, main, host, bindings, data)
    instructions = {}
    used = 0
    calls = 0
    at = user
    while at < end:
        x = decode(text, at, end)
        if x is None:
            raise ValueError(f"Mosaic PE body instruction differs at {at:#x}")
        encoded = text[at:at + x.length]
        used |= x.used
        if x.kind == HOSTCALL:
            calls += 1
            op, operands = "hostcall", "*"
        elif x.kind == CALL:
            op, operands = "call", f"{address + x.target:#x}"
        elif x.kind in (JMP, JCC):
            op, operands = "j", f"{address + x.target:#x}"
        else:
            op, operands = "plain", ""
        instructions[at] = encoded, op, operands
        at += x.length
    spare = next((name for name, number in (("r15", 15), ("rbx", 3))
                  if not used & (1 << number)), None)
    if spare is None:
        raise ValueError("Mosaic PE body uses every spare register")
    return instructions, spare, calls
