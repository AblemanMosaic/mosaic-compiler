"""Mosaic's own sin/cos: a loop-free x86-64 library the r002 compiler emits after a program's functions.

This file is the source of the bytes in growable-compiler-v1.hlir (fn emitlib); qualify.py checks they agree.

Algorithm (fdlibm lineage, Sun Microsystems 1993 coefficients, which are freely licensed):
  reduce:  fn = roundeven(x * 2/pi) + 0.0; n = (int) fn
           r = x - fn*pio2_1; w = fn*pio2_1t; y0 = r - w
           if exp(x) - exp(y0) > 16: second step with pio2_2, pio2_2t
           if then exp(x) - exp(y0) > 49: third step with pio2_3, pio2_3t
           y1 = (r - y0) - w
  sin x = [ksin, kcos, -ksin, -kcos][n & 3] (y0, y1);  cos x uses n + 1.
  Defined for |x| below about 1647099.6 (2^20 pi/2: bits < 0x413921FC00000000); the call site halts with code 5 outside.
Registers: rax rcx rdx rsi rdi r8 r9, xmm0-xmm7; never rbx, r12-r15, no memory operands, no rip.
"""
from __future__ import annotations

import math
import struct

# --- constants -------------------------------------------------------------------------------

def bits(f: float) -> int:
    return struct.unpack("<Q", struct.pack("<d", f))[0]


def flt(b: int) -> float:
    return struct.unpack("<d", struct.pack("<Q", b))[0]


HW = lambda hi, lo: (hi << 32) | lo
INVPIO2 = HW(0x3FE45F30, 0x6DC9C883)
PIO2_1, PIO2_1T = HW(0x3FF921FB, 0x54400000), HW(0x3DD0B461, 0x1A626331)
PIO2_2, PIO2_2T = HW(0x3DD0B461, 0x1A600000), HW(0x3BA3198A, 0x2E037073)
PIO2_3, PIO2_3T = HW(0x3BA3198A, 0x2E000000), HW(0x397B839A, 0x252049C1)
S = [HW(0xBFC55555, 0x55555549), HW(0x3F811111, 0x1110F8A6), HW(0xBF2A01A0, 0x19C161D5),
     HW(0x3EC71DE3, 0x57B1FE7D), HW(0xBE5AE5E6, 0x8A2B9CEB), HW(0x3DE5D93A, 0x5ACFD57C)]
C = [HW(0x3FA55555, 0x5555554C), HW(0xBF56C16C, 0x16C15177), HW(0x3EFA01A0, 0x19CB1590),
     HW(0xBE927E4F, 0x809C52AD), HW(0x3E21EE9E, 0xBDB4B1C4), HW(0xBDA8FAE9, 0xBE8838D4)]
HALF, ONE = bits(0.5), bits(1.0)
QX_BIG = bits(0.28125)
DOMAIN = 0x413921FC00000000          # fdlibm's medium-path bound: |x| high word <= 0x413921FB
assert 2 ** 20 * math.pi / 2 < flt(DOMAIN) < 2 ** 20 * math.pi / 2 + 1   # about 1647099.6

# --- model: the same operations, in the same order, in Python floats (IEEE binary64) ------------


def expo(f: float) -> int:
    return (bits(f) >> 52) & 0x7FF


def reduce(x: float):
    fn = float(round(x * flt(INVPIO2))) + 0.0   # ties to even (roundsd mode 0), then + 0.0 so never -0
    n = int(fn)
    r = x - fn * flt(PIO2_1)
    w = fn * flt(PIO2_1T)
    y0 = r - w
    j = expo(x)
    if j - expo(y0) > 16:
        t = r
        w = fn * flt(PIO2_2)
        r = t - w
        w = fn * flt(PIO2_2T) - ((t - r) - w)
        y0 = r - w
        if j - expo(y0) > 49:
            t = r
            w = fn * flt(PIO2_3)
            r = t - w
            w = fn * flt(PIO2_3T) - ((t - r) - w)
            y0 = r - w
    y1 = (r - y0) - w
    return n, y0, y1


def ksin(x: float, y: float) -> float:
    z = x * x
    v = z * x
    r = flt(S[1]) + z * (flt(S[2]) + z * (flt(S[3]) + z * (flt(S[4]) + z * flt(S[5]))))
    return x - ((z * (0.5 * y - v * r) - y) - v * flt(S[0]))


def kcos(x: float, y: float) -> float:
    z = x * x
    r = z * (flt(C[0]) + z * (flt(C[1]) + z * (flt(C[2]) + z * (flt(C[3]) + z * (flt(C[4]) + z * flt(C[5]))))))
    high = (bits(x) & 0x7FFFFFFFFFFFFFFF) >> 32
    if high < 0x3FD33333:
        return 1.0 - (0.5 * z - (z * r - x * y))
    qx = flt(QX_BIG) if high > 0x3FE90000 else flt((high - 0x00200000) << 32)
    hz = 0.5 * z - qx
    a = 1.0 - qx
    return a - (hz - (z * r - x * y))


def model(x: float, cosine: bool) -> float:
    if (bits(x) & 0x7FFFFFFFFFFFFFFF) >= DOMAIN:
        raise ArithmeticError("domain")
    n, y0, y1 = reduce(x)
    q = (n + (1 if cosine else 0)) & 3
    v = ksin(y0, y1) if q & 1 == 0 else kcos(y0, y1)
    return -v if q & 2 else v

# --- assembler ---------------------------------------------------------------------------------

RAX, RCX, RDX, RSI, RDI, R8, R9 = 0, 1, 2, 6, 7, 8, 9


class Asm:
    def __init__(self):
        self.code = bytearray()
        self.labels: dict[str, int] = {}
        self.fixups: list[tuple[int, str]] = []

    def emit(self, *bs):
        for b in bs:
            self.code += bytes(b) if isinstance(b, (bytes, bytearray, list)) else bytes([b])

    def label(self, name):
        self.labels[name] = len(self.code)

    def rel32(self, name):
        self.fixups.append((len(self.code), name))
        self.emit(0, 0, 0, 0)

    def finish(self) -> bytes:
        for at, name in self.fixups:
            struct.pack_into("<i", self.code, at, self.labels[name] - (at + 4))
        return bytes(self.code)

    # function frame, exactly the compiler's prologue / epilogue
    def prologue(self, name):
        self.label(name)
        self.emit(0x55, 0x48, 0x89, 0xE5)

    def epilogue(self):
        self.emit(0x48, 0x89, 0xEC, 0x5D, 0xC3)

    # integer
    def rex(self, w, r, b):
        v = 0x40 | (8 if w else 0) | (4 if r >= 8 else 0) | (1 if b >= 8 else 0)
        if v != 0x40:
            self.emit(v)

    def movabs(self, reg, imm):
        self.rex(1, 0, reg)
        self.emit(0xB8 + (reg & 7))
        self.emit(*struct.pack("<Q", imm))

    def mov(self, dst, src):
        self.rex(1, src, dst)
        self.emit(0x89, 0xC0 | ((src & 7) << 3) | (dst & 7))

    def sub(self, dst, src):
        self.rex(1, src, dst)
        self.emit(0x29, 0xC0 | ((src & 7) << 3) | (dst & 7))

    def add(self, dst, src):
        self.rex(1, src, dst)
        self.emit(0x01, 0xC0 | ((src & 7) << 3) | (dst & 7))

    def shr(self, reg, k):
        self.rex(1, 0, reg)
        self.emit(0xC1, 0xE8 | (reg & 7), k)

    def and_imm(self, reg, imm):
        self.rex(1, 0, reg)
        self.emit(0x81, 0xE0 | (reg & 7))
        self.emit(*struct.pack("<i", imm))

    def cmp_imm(self, reg, imm):
        self.rex(1, 0, reg)
        self.emit(0x81, 0xF8 | (reg & 7))
        self.emit(*struct.pack("<i", imm))

    def cmp(self, a, b):           # flags from a - b
        self.rex(1, b, a)
        self.emit(0x39, 0xC0 | ((b & 7) << 3) | (a & 7))

    def btc63(self, reg):
        self.rex(1, 0, reg)
        self.emit(0x0F, 0xBA, 0xF8 | (reg & 7), 63)

    def btr63(self, reg):
        self.rex(1, 0, reg)
        self.emit(0x0F, 0xBA, 0xF0 | (reg & 7), 63)

    def test_imm8_al(self, imm):
        self.emit(0xA8, imm)

    def jcc(self, cc, name):       # 6-byte jcc rel32
        self.emit(0x0F, 0x80 | cc)
        self.rel32(name)

    def jmp(self, name):
        self.emit(0xE9)
        self.rel32(name)

    def call(self, name):
        self.emit(0xE8)
        self.rel32(name)

    # SSE2 / SSE4.1, xmm0-7 only
    def movq_x_r(self, x, r):
        self.emit(0x66)
        self.rex(1, 0, r)
        self.emit(0x0F, 0x6E, 0xC0 | (x << 3) | (r & 7))

    def movq_r_x(self, r, x):
        self.emit(0x66)
        self.rex(1, 0, r)
        self.emit(0x0F, 0x7E, 0xC0 | (x << 3) | (r & 7))

    def sd(self, op, dst, src):
        self.emit(0xF2, 0x0F, op, 0xC0 | (dst << 3) | src)

    def movsd(self, d, s): self.sd(0x10, d, s)
    def addsd(self, d, s): self.sd(0x58, d, s)
    def mulsd(self, d, s): self.sd(0x59, d, s)
    def subsd(self, d, s): self.sd(0x5C, d, s)

    def roundsd(self, d, s, mode):
        self.emit(0x66, 0x0F, 0x3A, 0x0B, 0xC0 | (d << 3) | s, mode)

    def cvttsd2si(self, r, x):
        self.emit(0xF2)
        self.rex(1, r, 0)
        self.emit(0x0F, 0x2C, 0xC0 | ((r & 7) << 3) | x)

    def loadc(self, x, value, via=RAX):
        self.movabs(via, value)
        self.movq_x_r(x, via)


JL, JLE, JNE, JE, JA, JB = 0xC, 0xE, 0x5, 0x4, 0x7, 0x2


def reduction_step(a: Asm, p, pt, after, skip):
    # t = r (xmm7); w = fn*p (xmm6); r = t - w (xmm5); w = fn*pt - ((t - r) - w); y0 = r - w
    a.movsd(7, 5)
    a.loadc(6, p)
    a.mulsd(6, 3)
    a.movsd(5, 7)
    a.subsd(5, 6)
    a.movsd(4, 7)
    a.subsd(4, 5)
    a.subsd(4, 6)
    a.loadc(6, pt)
    a.mulsd(6, 3)
    a.subsd(6, 4)
    a.movsd(0, 5)
    a.subsd(0, 6)
    # i = j - exp(y0) in rsi; j is in rcx
    a.movq_r_x(RDX, 0)
    a.shr(RDX, 52)
    a.and_imm(RDX, 0x7FF)
    a.mov(RSI, RCX)
    a.sub(RSI, RDX)
    if after is not None:
        a.cmp_imm(RSI, after)
        a.jcc(JLE, skip)


def build() -> tuple[bytes, int, int]:
    a = Asm()
    # fsin(x bits in rdi) -> bits in rax
    a.prologue("fsin")
    a.movabs(R9, 0)
    a.call("dispatch")
    a.epilogue()
    a.prologue("fcos")
    a.movabs(R9, 1)
    a.call("dispatch")
    a.epilogue()

    # dispatch: reduce, pick the kernel by (n + r9) & 3, negate for quadrants 2 and 3
    a.prologue("dispatch")
    a.call("reduce")                 # rax = n, xmm0 = y0, xmm1 = y1
    a.add(RAX, R9)
    a.mov(R8, RAX)
    a.test_imm8_al(1)
    a.jcc(JNE, "use_cos")
    a.call("ksin")
    a.jmp("sign")
    a.label("use_cos")
    a.call("kcos")
    a.label("sign")                  # result bits in rax
    a.mov(RCX, R8)
    a.and_imm(RCX, 2)
    a.cmp_imm(RCX, 0)
    a.jcc(JE, "done")
    a.btc63(RAX)
    a.label("done")
    a.epilogue()

    # reduce: x bits in rdi
    a.prologue("reduce")
    a.movq_x_r(2, RDI)               # xmm2 = x
    a.loadc(3, INVPIO2)
    a.mulsd(3, 2)
    a.roundsd(3, 3, 8)               # xmm3 = fn (nearest, ties to even, no precision exception)
    a.emit(0x66, 0x0F, 0x57, 0xE4)   # xorpd xmm4, xmm4
    a.addsd(3, 4)                    # fn + 0.0: -0 becomes +0, so sin(-0) stays -0
    a.cvttsd2si(RAX, 3)
    a.mov(R8, RAX)                   # n
    a.loadc(4, PIO2_1)
    a.mulsd(4, 3)
    a.movsd(5, 2)
    a.subsd(5, 4)                    # r
    a.loadc(6, PIO2_1T)
    a.mulsd(6, 3)                    # w
    a.movsd(0, 5)
    a.subsd(0, 6)                    # y0
    a.mov(RCX, RDI)
    a.shr(RCX, 52)
    a.and_imm(RCX, 0x7FF)            # j
    a.movq_r_x(RDX, 0)
    a.shr(RDX, 52)
    a.and_imm(RDX, 0x7FF)
    a.mov(RSI, RCX)
    a.sub(RSI, RDX)
    a.cmp_imm(RSI, 16)
    a.jcc(JLE, "reduced")
    reduction_step(a, PIO2_2, PIO2_2T, 49, "reduced")
    reduction_step(a, PIO2_3, PIO2_3T, None, None)
    a.label("reduced")
    a.movsd(1, 5)
    a.subsd(1, 0)
    a.subsd(1, 6)                    # y1 = (r - y0) - w
    a.mov(RAX, R8)
    a.epilogue()

    # ksin(x = xmm0, y = xmm1) -> rax
    a.prologue("ksin")
    a.movsd(2, 0)
    a.mulsd(2, 0)                    # z
    a.movsd(3, 2)
    a.mulsd(3, 0)                    # v = z*x
    a.loadc(4, S[5])
    a.mulsd(4, 2)
    for k in (4, 3, 2):
        a.loadc(5, S[k])
        a.addsd(4, 5)
        a.mulsd(4, 2)
    a.loadc(5, S[1])
    a.addsd(4, 5)                    # r = S2 + z*(S3 + z*(S4 + z*(S5 + z*S6)))
    a.loadc(5, HALF)
    a.mulsd(5, 1)                    # half*y
    a.movsd(6, 3)
    a.mulsd(6, 4)                    # v*r
    a.subsd(5, 6)
    a.mulsd(5, 2)                    # z*(half*y - v*r)
    a.subsd(5, 1)                    # ... - y
    a.loadc(6, S[0])
    a.mulsd(6, 3)                    # v*S1
    a.subsd(5, 6)
    a.movsd(7, 0)
    a.subsd(7, 5)
    a.movq_r_x(RAX, 7)
    a.epilogue()

    # kcos(x = xmm0, y = xmm1) -> rax
    a.prologue("kcos")
    a.movsd(2, 0)
    a.mulsd(2, 0)                    # z
    a.loadc(4, C[5])
    a.mulsd(4, 2)
    for k in (4, 3, 2, 1):
        a.loadc(5, C[k])
        a.addsd(4, 5)
        a.mulsd(4, 2)
    a.loadc(5, C[0])
    a.addsd(4, 5)
    a.mulsd(4, 2)                    # r = z*(C1 + z*(...))
    a.movsd(6, 2)
    a.mulsd(6, 4)                    # z*r
    a.movsd(7, 0)
    a.mulsd(7, 1)                    # x*y
    a.subsd(6, 7)                    # zr_xy = z*r - x*y
    a.loadc(5, HALF)
    a.mulsd(5, 2)                    # 0.5*z
    a.movq_r_x(RCX, 0)
    a.btr63(RCX)
    a.shr(RCX, 32)                   # high word of |x|
    a.cmp_imm(RCX, 0x3FD33333)
    a.jcc(JB, "kcos_small")
    a.cmp_imm(RCX, 0x3FE90000)
    a.jcc(JA, "kcos_big")
    a.mov(RAX, RCX)
    a.movabs(RDX, 0x00200000)
    a.sub(RAX, RDX)                  # high word of |x|/4
    a.emit(0x48, 0xC1, 0xE0, 32)     # shl rax, 32: low word zero
    a.movq_x_r(3, RAX)               # qx
    a.jmp("kcos_q")
    a.label("kcos_big")
    a.loadc(3, QX_BIG)
    a.label("kcos_q")
    a.subsd(5, 3)                    # hz = 0.5*z - qx
    a.loadc(0, ONE)
    a.subsd(0, 3)                    # a = 1 - qx
    a.subsd(5, 6)                    # hz - (z*r - x*y)
    a.subsd(0, 5)
    a.movq_r_x(RAX, 0)
    a.epilogue()
    a.label("kcos_small")
    a.subsd(5, 6)                    # 0.5*z - (z*r - x*y)
    a.loadc(0, ONE)
    a.subsd(0, 5)
    a.movq_r_x(RAX, 0)
    a.epilogue()

    code = a.finish()
    return code, a.labels["fsin"], a.labels["fcos"]


if __name__ == "__main__":
    code, s, c = build()
    print(len(code), s, c, code.hex())
