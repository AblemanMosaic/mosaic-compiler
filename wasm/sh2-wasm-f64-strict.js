/* Tessera (profile sh2) -> WebAssembly: the JavaScript target of the Mosaic Compiler, r017.
   r017 refuses unbounded call cycles and call paths above the conservative resource envelope.
   r016 permits sparse, reordered named system bindings after the console pair.
   Accepted earlier modules retain their bytes.
   This is the strict target: it repeats the compiler's front-end refusals (strictFrontEnd) and is the
   executable reference for the language. The compiler's (target wasm) output is these bytes.
   The history of the file follows, oldest revision last; r005 and r006 are at the end of this
   comment.

   r004 (stages S1 and S2 of the platform bindings proposal r001). A copy of the r003 target
   (mosaic.sh2.wasm.f64.w4.local-candidate) with three additions, described at "r004" below:
   constant bytes (data), declared platform bindings (effects platform, bind, host) and the
   custom section mosaic.bindings. A source that uses none of them compiles to the bytes the
   r003 target gives.

   The r003 header follows.

   Mosaic SH2 f64 -> WebAssembly target (stage W1, local candidate, not installed).

   Derived from Mosaic Polyglot R027 web/sh2-wasm.js (the integer bounded-stream SH2 target,
   sha256 2d11ee6d290db810a93b0332e96cf082451057a7e2ec022e98820c53812bc2ac). This target takes
   the language of the Chads f64 r002 compiler (mosaic.sh2.win64.f64.r002) and keeps the
   observable rules of its Win64 code:

   - fuel: 1 per executed statement, and 1 per while-loop test (the failing test included);
     running out halts with code 8;
   - guards halt with the native codes: 4 index out of range, 5 float conversion or maths
     domain, 6 division by zero, 7 shift count >= the type's width, 8 fuel, 9 loop limit,
     10 or the given code for require;
   - u8 and u32 arithmetic wraps to its width; `and`/`or` evaluate both sides, `andthen`/
     `orelse` short-circuit;
   - fsin/fcos are Mosaic's own (source/mosaic_libm.py model, same operations in the same
     order); ffma is exact (a port of musl's integer fma, MIT licence) because WebAssembly has
     no fused multiply-add.

   The source must already be accepted by the r002 compiler: this target re-derives types but
   does not repeat every front-end refusal. A halt sets the exported global `halt` and traps.

   Memory: input bytes at 0, output bytes at the input capacity, then each arena with one
   8-byte slot per field per record. Exports: run (the entry), memory, inputLength, fuel, halt.

   r004 additions.

   (data NAME (bytes "text" ...)) / (data NAME (hex 1a2b "3c4d" ...)): a read-only arena of
   (record (byte u8)), its length the literal's length. Unlike an ordinary arena it is PACKED:
   one byte of memory a byte, at its place in declaration order, the space rounded up to 8.
   The bytes are an active data segment. get and getword read it (getword as on a stream),
   (len NAME) is its length as a constant, put and putword are refused. A quote is a token only
   here; escapes \0 \n \" \\ \xHH; the characters of a literal are printable ASCII.

   (effects platform) with (bind NAME (class sink|source) (params (p u64|f64) ...)
   [(returns u64|f64)] [(reads ARENA)] [(writes ARENA)]): an import mosaic_platform.NAME with
   i64/f64 parameters, then for reads and for writes the arena's byte offset and byte length as
   two i32. Imports take the first function indices. (host NAME args...) calls it: a statement
   for a sink, an expression for a source. Every host call costs 1 fuel (a host statement costs
   that 1 and no more). An f64 result that is a NaN becomes the default NaN; a writes count
   above the arena's byte length halts with code 11.

   A module with a data or a bind form ends with the custom section mosaic.bindings:
     u8 version (1), u8 effects (0 bounded_stream, 1 platform),
     vec(binding): name, u8 class (0 sink, 1 source), vec(u8 parameter type: 0x7e u64, 0x7c f64),
                   u8 result (0x40 none, 0x7e, 0x7c), u8 flags (1 reads, 2 writes),
                   [reads arena] [writes arena], an arena = name, offset, bytes, stride,
     vec(data): name, offset, length.
   Names are a LEB128 length and bytes, numbers unsigned LEB128, vec a LEB128 count.

   r009: (reads A B ...) and (writes A B ...) take 1 to 4 regions each. The import gets an
   offset and a byte length for every reads region in order, then for every writes region. A
   region may stand once in each list. With two or more writes regions the result is a plain
   u64, not a count, and is not checked; with exactly one it is the count as before. A module
   in which some bind has two or more regions in a list writes the section as version 2:
     u8 version (2), u8 effects, vec(binding): name, u8 class, vec(parameter type), u8 result,
                   vec(reads arena), vec(writes arena); vec(data) as above.
   Every other module writes version 1, the bytes it had.

   r005 addition.

   (arena NAME N (bytes)): a writable arena of N times (record (byte u8)), PACKED like a data form:
   one byte of memory a byte, at its place in declaration order, the space rounded up to 8, zero at
   the start. get, put, getword and putword work on it as on the output stream (halt 4 out of
   bounds); (len NAME) is refused, as for every arena. A bind may read or write it: its byte length
   is N and its stride 1. N is a plain decimal, 1 to 16777216.

   r006 additions.

   Signed integers i32 and i64: (i32 -5), (i64 -5) literals, variables, parameters, results and
   arena fields. Every integer is an i64 on the WebAssembly stack; an i32 is kept sign-extended.
   add, sub, mul wrap to the type; lt is signed; band, bor, bxor, shl and cast take them; lshr,
   udiv and urem do not. sdiv and srem divide signed (toward zero; a zero divisor halts 6; the one
   overflow, the least value by -1, halts 5 for sdiv and gives 0 for srem). ashr shifts a signed
   value right and keeps the sign. itof takes u64, i32 or i64.

   Checked arithmetic: cadd, csub, cmul on any integer type halt 5 when the exact result does not
   fit the type, instead of wrapping.

   (get32 R byte at) reads four bytes as a u32, low byte first; (put32 R byte at v) writes them.
   (cap R) is the declared extent of a stream or an arena. (bnot v) is the bitwise complement.
   A function may have up to 12 parameters.

   r009.

   (for LIMIT VAR FROM TO BLOCK) takes a variable of any integer type T: it is (assign VAR FROM)
   and (while LIMIT (lt VAR TO) BLOCK), the block ending with (assign VAR (add VAR (T 1))).
   Forms nest 4095 deep at most, as in the compiler program. The passes here are recursive: if
   the JavaScript stack runs out below that depth, compile refuses with "nesting limit" and a
   note (it does not let the engine's RangeError out). node --stack-size=4000 reaches 4095.
   run(input) returns {halt: 11} when the entry returns more than (output N) and {halt: 2}, with
   nothing run and nothing written, when the input is longer than (input N): the exit codes of a
   native program in the two cases.

   (depth N), an optional header form directly after (output N), N 1 to 500: at most N calls
   made with (call F ...) may be active at once; the entry itself is not counted. A call that
   would be one more halts with code 32. The count is a fourth global (i32, not exported): each
   call site tests it, adds 1 before the call and takes 1 off after it. The exported run is then
   a function added after the library that sets the count to 0 and calls the entry, so a run
   that halted leaves nothing behind for the next run of the instance. The test costs no fuel.
   A module without the form compiles to the bytes it had.

   Region parameters. A parameter may be declared with a shape in place of a type:
   (NAME (bytes read)), (NAME (bytes)) or (NAME (record (FIELD TYPE) ...)). The argument is then
   the name of a region, or a region parameter of the calling function passed on, checked here:
   (bytes read) takes the input, the output, a byte arena or a data form and is only read;
   (bytes) takes the output or a byte arena; a record shape takes a record arena with exactly
   those fields. The parameter is the region operand of get, put, getword, putword, get32, put32
   and (cap P) (not of a (bytes read) parameter; there is no len) and nothing else: it is not a
   value. It is two WebAssembly parameters: the bound (i64: the extent, for the input the length
   of the run) and the byte address (i32). An index is checked against the bound, halt 4, as for
   a named region. A module without such a parameter compiles to the bytes it had.

   Fixed arrays as fields. A field of a record, in an arena or in a record shape, may be written
   (NAME TYPE COUNT), COUNT 1 to 65536: COUNT cells of 8 bytes, one after another, at the
   field's place in the record. (geta R FIELD INDEX SUB) reads cell SUB of the field in record
   INDEX and (puta R FIELD INDEX SUB VALUE) writes it; INDEX is checked when it has been
   evaluated, then SUB is evaluated and checked against COUNT (halt 4), then VALUE. get, put and
   the word forms do not take such a field, and geta and puta take no other. A record is as many
   cells as its fields have together; two records are of one shape when names, types, order and
   counts agree.

   (copy DST DI SRC SI) copies record SI of SRC to record DI of DST: two record arenas, or record
   parameters, of one shape. (copy DST DI SRC SI COUNT) copies COUNT bytes from byte SI of SRC to
   byte DI of DST: byte regions (the streams, byte arenas, data forms, byte parameters), DST one
   that may be written. The operands are evaluated left to right; then the destination and the
   source are checked (halt 4: a record index not below the extent, or bytes that do not all lie
   inside); then the fuel beyond the statement's own 1 is taken, 1 for every full 64 bytes
   copied (halt 8 with no fuel left if there is not that much); then the bytes move, as if
   through a buffer (memory.copy, a bulk memory instruction). Nothing is written by a copy that
   halts. A module without these forms compiles to the bytes it had. */
"use strict";

const Sh2WasmF64 = (() => {
  const VERSION = "mosaic.sh2.wasm.f64.r009.candidate";
  const I32 = 0x7f, I64 = 0x7e, F64 = 0x7c, VOID = 0x40;
  const MAGIC = [0, 0x61, 0x73, 0x6d, 1, 0, 0, 0];
  const G_INPUT = 0, G_FUEL = 1, G_HALT = 2, G_DEPTH = 3;
  const DEPTH_MAX = 500, HALT_DEPTH = 32;   // r009: (depth N)
  const BIND_REGIONS = 4;                   // r009: regions in one (reads ...) or (writes ...)
  const ARRAY_MAX = 65536, CELLS_MAX = 4000000, COPY_CHUNK_BITS = 6;   // r009: array fields, copy
  const encoder = new TextEncoder();

  // r009: the compiler program reads a module without (profile sh2) as the base profile, natively only
  const NO_PROFILE = "no (profile sh2): a module without it is the base profile, which only the compiler program's native target compiles";
  function refuse(detail) { throw new Error("SH2 f64 WASM target refused " + detail); }
  function invariant(condition, detail) { if (!condition) refuse(detail); }

  // ---- encoding ------------------------------------------------------------------------------
  function uleb(n) {
    n = BigInt(n);
    invariant(n >= 0n, "negative unsigned LEB");
    const out = [];
    do { let b = Number(n & 127n); n >>= 7n; if (n) b |= 128; out.push(b); } while (n);
    return out;
  }
  function sleb(n) {
    n = BigInt.asIntN(64, BigInt(n));
    const out = [];
    for (;;) {
      const b = Number(n & 127n);
      n >>= 7n;
      if ((n === 0n && !(b & 64)) || (n === -1n && (b & 64))) { out.push(b); return out; }
      out.push(b | 128);
    }
  }
  const vec = items => uleb(items.length).concat(items.flat());
  const section = (id, bytes) => [id, ...uleb(bytes.length), ...bytes];
  const str = s => vec(Array.from(encoder.encode(s)));
  const le64 = bits => {
    bits = BigInt.asUintN(64, BigInt(bits));
    const out = [];
    for (let k = 0n; k < 8n; k++) out.push(Number((bits >> (8n * k)) & 255n));
    return out;
  };
  const scratch = new DataView(new ArrayBuffer(8));
  const bitsOfNumber = x => { scratch.setFloat64(0, x, true); return scratch.getBigUint64(0, true); };

  // ---- byte combinators (shared by the program compiler and the library) ---------------------
  const X = i => [0x20, ...uleb(i)];
  const SET = (i, e) => [...e, 0x21, ...uleb(i)];
  const TEE = i => [0x22, ...uleb(i)];
  const K = v => [0x42, ...sleb(v)];
  const C = bits => [0x44, ...le64(bits)];
  const Cn = x => C(bitsOfNumber(x));
  const GG = i => [0x23, ...uleb(i)];
  const GS = i => [0x24, ...uleb(i)];
  const bin = code => (a, b) => [...a, ...b, code];
  const F = {add: bin(0xa0), sub: bin(0xa1), mul: bin(0xa2), div: bin(0xa3),
             eq: bin(0x61), lt: bin(0x63), ge: bin(0x66)};
  const N = {add: bin(0x7c), sub: bin(0x7d), mul: bin(0x7e), and: bin(0x83), or: bin(0x84),
             xor: bin(0x85), shl: bin(0x86), shr: bin(0x88), eq: bin(0x51), ne: bin(0x52),
             ltS: bin(0x53), ltU: bin(0x54), gtS: bin(0x55), gtU: bin(0x56), geS: bin(0x59),
             geU: bin(0x5a)};
  const OR32 = bin(0x72);
  const IF = (cond, then, otherwise = []) =>
    [...cond, 0x04, VOID, ...then.flat(Infinity), ...(otherwise.length ? [0x05, ...otherwise.flat(Infinity)] : []), 0x0b];
  const RET = e => [...e, 0x0f];
  const EQZ = e => [...e, 0x50];                // i64 == 0, as i32
  const NZ = e => [...e, 0x50, 0x45];           // i64 != 0, as i32
  const B2I = e => [...e, 0xad];                // i32 -> i64 (0 or 1)
  const NE0 = e => B2I(NZ(e));                  // C's !!e, as i64
  const BITS = e => [...e, 0xbd];
  const FLT = e => [...e, 0xbf];
  const CLZ = e => [...e, 0x79];
  const CVT = e => [...e, 0xb9];
  const HALT = code => [0x41, ...sleb(code), ...GS(G_HALT), 0x00];

  // ---- Mosaic sin/cos (source/mosaic_libm.py model) -----------------------------------------
  const HW = (hi, lo) => (BigInt(hi) << 32n) | BigInt(lo);
  const INVPIO2 = HW(0x3FE45F30, 0x6DC9C883);
  const PIO2_1 = HW(0x3FF921FB, 0x54400000), PIO2_1T = HW(0x3DD0B461, 0x1A626331);
  const PIO2_2 = HW(0x3DD0B461, 0x1A600000), PIO2_2T = HW(0x3BA3198A, 0x2E037073);
  const PIO2_3 = HW(0x3BA3198A, 0x2E000000), PIO2_3T = HW(0x397B839A, 0x252049C1);
  const S = [HW(0xBFC55555, 0x55555549), HW(0x3F811111, 0x1110F8A6), HW(0xBF2A01A0, 0x19C161D5),
             HW(0x3EC71DE3, 0x57B1FE7D), HW(0xBE5AE5E6, 0x8A2B9CEB), HW(0x3DE5D93A, 0x5ACFD57C)];
  const CC = [HW(0x3FA55555, 0x5555554C), HW(0xBF56C16C, 0x16C15177), HW(0x3EFA01A0, 0x19CB1590),
              HW(0xBE927E4F, 0x809C52AD), HW(0x3E21EE9E, 0xBDB4B1C4), HW(0xBDA8FAE9, 0xBE8838D4)];
  const HALF = bitsOfNumber(0.5), ONE = bitsOfNumber(1.0), QX_BIG = bitsOfNumber(0.28125);
  const DOMAIN = 0x413921FC00000000n;
  const ABS = 0x7FFFFFFFFFFFFFFFn;

  function libFunction(params, result, build) {
    const locals = [];
    const local = type => { locals.push(type); return params.length + locals.length - 1; };
    const code = build(local).flat(Infinity);
    return {params, result, locals, code: [...code, 0x00]};
  }

  // trig(x, cosine) -> f64: Mosaic's fsin (cosine = 0) and fcos (cosine = 1)
  const trig = () => libFunction([F64, I64], F64, local => {
    const x = 0, cos = 1;
    const fn = local(F64), n = local(I64), r = local(F64), w = local(F64), y0 = local(F64),
          y1 = local(F64), t = local(F64), j = local(I64), q = local(I64), res = local(F64),
          z = local(F64), v = local(F64), rr = local(F64), high = local(I64), qx = local(F64);
    const expo = e => N.and(N.shr(BITS(e), K(52)), K(0x7ff));
    const step = (p, pt) => [
      SET(t, X(r)), SET(w, F.mul(X(fn), C(p))), SET(r, F.sub(X(t), X(w))),
      SET(w, F.sub(F.mul(X(fn), C(pt)), F.sub(F.sub(X(t), X(r)), X(w)))),
      SET(y0, F.sub(X(r), X(w)))];
    // Horner chains: horner([k1..kn]) = k1 + z*(k2 + z*(... + z*kn))
    const horner = ks => ks.length === 1 ? C(ks[0]) : F.add(C(ks[0]), F.mul(X(z), horner(ks.slice(1))));
    // ksin: x - ((z*(0.5*y - v*r) - y) - v*S1), r = S2 + z*(S3 + z*(S4 + z*(S5 + z*S6)))
    const sinInner = F.mul(X(z), F.sub(F.mul(C(HALF), X(y1)), F.mul(X(v), X(rr))));
    const ksin = [
      SET(z, F.mul(X(y0), X(y0))), SET(v, F.mul(X(z), X(y0))),
      SET(rr, horner(S.slice(1))),
      SET(res, F.sub(X(y0), F.sub(F.sub(sinInner, X(y1)), F.mul(X(v), C(S[0])))))];
    const zr_xy = F.sub(F.mul(X(z), X(rr)), F.mul(X(y0), X(y1)));
    // kcos: r = z*(C1 + z*(C2 + ... + z*C6))
    const kcos = [
      SET(z, F.mul(X(y0), X(y0))),
      SET(rr, F.mul(X(z), horner(CC))),
      SET(high, N.shr(N.and(BITS(X(y0)), K(ABS)), K(32))),
      IF(N.ltU(X(high), K(0x3FD33333)),
         [SET(res, F.sub(C(ONE), F.sub(F.mul(C(HALF), X(z)), zr_xy)))],
         [IF(N.gtU(X(high), K(0x3FE90000)),
             [SET(qx, C(QX_BIG))],
             [SET(qx, FLT(N.shl(N.sub(X(high), K(0x00200000)), K(32))))]),
          SET(res, F.sub(F.sub(C(ONE), X(qx)), F.sub(F.sub(F.mul(C(HALF), X(z)), X(qx)), zr_xy)))])];
    return [
      ...IF(N.geU(N.and(BITS(X(x)), K(ABS)), K(DOMAIN)), [HALT(5)]),
      ...SET(fn, F.add([...F.mul(X(x), C(INVPIO2)), 0x9e], C(0n))),
      ...SET(n, [...X(fn), 0xb0]),
      ...SET(r, F.sub(X(x), F.mul(X(fn), C(PIO2_1)))),
      ...SET(w, F.mul(X(fn), C(PIO2_1T))),
      ...SET(y0, F.sub(X(r), X(w))),
      ...SET(j, expo(X(x))),
      ...IF(N.gtS(N.sub(X(j), expo(X(y0))), K(16)), [
        ...step(PIO2_2, PIO2_2T),
        IF(N.gtS(N.sub(X(j), expo(X(y0))), K(49)), step(PIO2_3, PIO2_3T))]),
      ...SET(y1, F.sub(F.sub(X(r), X(y0)), X(w))),
      ...SET(q, N.and(N.add(X(n), X(cos)), K(3))),
      ...IF(EQZ(N.and(X(q), K(1))), ksin, kcos),
      ...IF(NZ(N.and(X(q), K(2))), [SET(res, [...X(res), 0x9a])]),
      ...RET(X(res))];
  });

  // fma(a, b, c) = a*b + c with one rounding: musl src/math/fma.c (generic), with one change:
  // a zero c with finite non-zero a and b returns a*b, so a product that rounds to -0 stays -0.
  // nan2(a, b) -> f64: the NaN an x64 SSE operation gives once its raw result is a NaN. Called only
  // then. The first NaN operand, quieted; with no NaN operand (an invalid operation such as 0/0,
  // inf-inf, sqrt(-1)) the x64 default NaN. A unary operation passes its operand twice. Every
  // instruction here is bit-exact in WebAssembly, so the result is the same on every platform.
  const DEFAULT_NAN = 0xFFF8000000000000n, QUIET = 1n << 51n;
  const nan2 = () => libFunction([F64, F64], F64, () => [
    IF([...X(0), ...X(0), 0x62], [RET(FLT(N.or(BITS(X(0)), K(QUIET))))]),
    IF([...X(1), ...X(1), 0x62], [RET(FLT(N.or(BITS(X(1)), K(QUIET))))]),
    RET(C(DEFAULT_NAN))]);
  // An f64 operation, then the x64 NaN rule when its result is a NaN: f(a, b) with a and b already
  // evaluated into the locals A and B.
  const CANON = (op, A, B, R, nanIndex) => [...X(A), ...X(B), op, 0x21, ...uleb(R), ...X(R), ...X(R), 0x62,
    0x04, F64, ...X(A), ...X(B), 0x10, ...uleb(nanIndex), 0x05, ...X(R), 0x0b];
  const CANON1 = (op, A, R, nanIndex) => [...X(A), op, 0x21, ...uleb(R), ...X(R), ...X(R), 0x62,
    0x04, F64, ...X(A), ...X(A), 0x10, ...uleb(nanIndex), 0x05, ...X(R), 0x0b];

  const fma = nanIndex => libFunction([F64, F64, F64], F64, local => {
    const a = 0, b = 1, c = 2;
    const L = () => local(I64);
    const ix = L(), mx = L(), ex = L(), sx = L(), my = L(), ey = L(), sy = L(), mz = L(), ez = L(),
          sz = L(), rhi = L(), rlo = L(), zhi = L(), zlo = L(), e = L(), d = L(), sign = L(), t = L(),
          nonzero = L(), i = L(), xlo = L(), xhi = L(), ylo = L(), yhi = L(), t1 = L(), t2 = L(),
          t3 = L(), n = L();
    const r = local(F64), cc = local(F64), y = local(F64);
    const pa = local(F64), pb = local(F64), pr = local(F64);
    // a*b + c on the zero, infinite and NaN operand paths with x64 vfmadd231sd's NaN rule: the
    // first NaN of a, b, c, quieted; with none, an invalid product or sum (inf*0, inf-inf) gives
    // the default NaN. (Checked against the native instruction by diff_native's nan_ffma.)
    const product = [...SET(pa, X(a)), ...SET(pb, X(b)), ...CANON(0xa2, pa, pb, pr, nanIndex)];
    const quietIf = v => IF([...X(v), ...X(v), 0x62], [RET(FLT(N.or(BITS(X(v)), K(QUIET))))]);
    const productPlusC = [quietIf(a), quietIf(b), quietIf(c),
      ...SET(pr, F.add(F.mul(X(a), X(b)), X(c))),
      IF([...X(pr), ...X(pr), 0x62], [RET(C(DEFAULT_NAN))]),
      ...X(pr)];
    const quietC = [...X(c), ...X(c), 0x62, 0x04, F64, ...FLT(N.or(BITS(X(c)), K(QUIET))), 0x05, ...X(c), 0x0b];
    const ZEROINFNAN = 0x7ff - 0x3ff - 52 - 1;
    const normalize = (p, m, ee, s) => [
      SET(ix, BITS(X(p))),
      SET(ee, N.shr(X(ix), K(52))),
      SET(s, N.and(X(ee), K(0x800))),
      SET(ee, N.and(X(ee), K(0x7ff))),
      IF(EQZ(X(ee)), [
        SET(ix, BITS(F.mul(X(p), Cn(2 ** 63)))),
        SET(ee, N.and(N.shr(X(ix), K(52)), K(0x7ff))),
        IF(EQZ(X(ee)), [SET(ee, K(0x800))], [SET(ee, N.sub(X(ee), K(63)))])]),
      SET(m, N.shl(N.or(N.and(X(ix), K((1n << 52n) - 1n)), K(1n << 52n)), K(1))),
      SET(ee, N.sub(X(ee), K(0x3ff + 52 + 1)))];
    const neg = v => [SET(v, N.sub(K(0), X(v)))];
    return [
      ...normalize(a, mx, ex, sx), ...normalize(b, my, ey, sy), ...normalize(c, mz, ez, sz),
      ...IF(OR32(N.geS(X(ex), K(ZEROINFNAN)), N.geS(X(ey), K(ZEROINFNAN))),
            [productPlusC, 0x0f]),
      ...IF(N.geS(X(ez), K(ZEROINFNAN)),
            [IF(N.gtS(X(ez), K(ZEROINFNAN)), [RET(product)], [RET(quietC)])]),
      // mul: (rhi, rlo) = mx * my
      ...SET(xlo, N.and(X(mx), K(0xffffffffn))), ...SET(xhi, N.shr(X(mx), K(32))),
      ...SET(ylo, N.and(X(my), K(0xffffffffn))), ...SET(yhi, N.shr(X(my), K(32))),
      ...SET(t1, N.mul(X(xlo), X(ylo))),
      ...SET(t2, N.add(N.mul(X(xlo), X(yhi)), N.mul(X(xhi), X(ylo)))),
      ...SET(t3, N.mul(X(xhi), X(yhi))),
      ...SET(rlo, N.add(X(t1), N.shl(X(t2), K(32)))),
      ...SET(rhi, N.add(N.add(X(t3), N.shr(X(t2), K(32))), B2I(N.gtU(X(t1), X(rlo))))),
      // align exponents
      ...SET(e, N.add(X(ex), X(ey))),
      ...SET(d, N.sub(X(ez), X(e))),
      ...IF(N.gtS(X(d), K(0)), [
        IF(N.ltS(X(d), K(64)), [
          SET(zlo, N.shl(X(mz), X(d))),
          SET(zhi, N.shr(X(mz), N.sub(K(64), X(d))))], [
          SET(zlo, K(0)), SET(zhi, X(mz)), SET(e, N.sub(X(ez), K(64))), SET(d, N.sub(X(d), K(64))),
          IF(NZ(X(d)), [
            IF(N.ltS(X(d), K(64)), [
              SET(rlo, N.or(N.or(N.shl(X(rhi), N.sub(K(64), X(d))), N.shr(X(rlo), X(d))),
                            NE0(N.shl(X(rlo), N.sub(K(64), X(d)))))),
              SET(rhi, N.shr(X(rhi), X(d)))], [
              SET(rlo, K(1)), SET(rhi, K(0))])])])], [
        SET(zhi, K(0)), SET(d, N.sub(K(0), X(d))),
        IF(EQZ(X(d)), [SET(zlo, X(mz))], [
          IF(N.ltS(X(d), K(64)), [
            SET(zlo, N.or(N.shr(X(mz), X(d)), NE0(N.shl(X(mz), N.sub(K(64), X(d))))))], [
            SET(zlo, K(1))])])]),
      // add
      ...SET(sign, N.xor(X(sx), X(sy))),
      ...SET(nonzero, K(1)),
      ...IF(EQZ(N.xor(X(sign), X(sz))), [
        SET(rlo, N.add(X(rlo), X(zlo))),
        SET(rhi, N.add(X(rhi), N.add(X(zhi), B2I(N.ltU(X(rlo), X(zlo))))))], [
        SET(t, X(rlo)),
        SET(rlo, N.sub(X(rlo), X(zlo))),
        SET(rhi, N.sub(N.sub(X(rhi), X(zhi)), B2I(N.ltU(X(t), X(rlo))))),
        IF(NZ(N.shr(X(rhi), K(63))), [
          ...neg(rlo),
          SET(rhi, N.sub(N.sub(K(0), X(rhi)), NE0(X(rlo)))),
          SET(sign, B2I(EQZ(X(sign))))]),
        SET(nonzero, NE0(X(rhi)))]),
      // top 63 bits of the result, the last one sticky
      ...IF(NZ(X(nonzero)), [
        SET(e, N.add(X(e), K(64))),
        SET(d, N.sub(CLZ(X(rhi)), K(1))),
        SET(rhi, N.or(N.or(N.shl(X(rhi), X(d)), N.shr(X(rlo), N.sub(K(64), X(d)))),
                      NE0(N.shl(X(rlo), X(d)))))], [
        IF(NZ(X(rlo)), [
          SET(d, N.sub(CLZ(X(rlo)), K(1))),
          IF(N.ltS(X(d), K(0)),
             [SET(rhi, N.or(N.shr(X(rlo), K(1)), N.and(X(rlo), K(1))))],
             [SET(rhi, N.shl(X(rlo), X(d)))])], [
          productPlusC, 0x0f])]),
      ...SET(e, N.sub(X(e), X(d))),
      // to double
      ...SET(i, X(rhi)),
      ...IF(NZ(X(sign)), [neg(i)]),
      ...SET(r, CVT(X(i))),
      ...IF(N.ltS(X(e), K(-1022 - 62)), [
        IF(N.eq(X(e), K(-1022 - 63)), [
          IF(NZ(X(sign)), [SET(cc, Cn(-(2 ** 63)))], [SET(cc, Cn(2 ** 63))]),
          IF(F.eq(X(r), X(cc)), [
            // minimum normal after rounding: DBL_MIN/FLT_MIN * (float)(0x0.ffffff8p-63*FLT_MIN*r)
            RET(F.mul(Cn(2 ** -896), [...F.mul(Cn((1 - 2 ** -25) * 2 ** -63 * 2 ** -126), X(r)), 0xb6, 0xbb]))]),
          IF(NZ(N.shl(X(rhi), K(53))), [
            SET(i, N.or(N.or(N.shr(X(rhi), K(1)), N.and(X(rhi), K(1))), K(1n << 62n))),
            IF(NZ(X(sign)), [neg(i)]),
            SET(r, CVT(X(i))),
            SET(r, F.sub(F.mul(Cn(2), X(r)), X(cc)))])], [
          SET(i, N.shl(N.or(N.shr(X(rhi), K(10)), NE0(N.shl(X(rhi), K(54)))), K(10))),
          IF(NZ(X(sign)), [neg(i)]),
          SET(r, CVT(X(i)))])]),
      // scalbn(r, e)
      ...SET(y, X(r)), ...SET(n, X(e)),
      ...IF(N.gtS(X(n), K(1023)), [
        SET(y, F.mul(X(y), Cn(2 ** 1023))), SET(n, N.sub(X(n), K(1023))),
        IF(N.gtS(X(n), K(1023)), [
          SET(y, F.mul(X(y), Cn(2 ** 1023))), SET(n, N.sub(X(n), K(1023))),
          IF(N.gtS(X(n), K(1023)), [SET(n, K(1023))])])], [
        IF(N.ltS(X(n), K(-1022)), [
          SET(y, F.mul(X(y), Cn(2 ** -969))), SET(n, N.add(X(n), K(969))),
          IF(N.ltS(X(n), K(-1022)), [
            SET(y, F.mul(X(y), Cn(2 ** -969))), SET(n, N.add(X(n), K(969))),
            IF(N.ltS(X(n), K(-1022)), [SET(n, K(-1022))])])])]),
      ...RET(F.mul(X(y), FLT(N.shl(N.add(K(0x3ff), X(n)), K(52)))))];
  });

  // ---- walking without the JavaScript stack (r009) ----------------------------------------------
  // Forms nest up to 4095 deep, and a walk that calls itself once a level can exhaust the stack
  // long before that. So: eachNode visits every node of a tree in source order with a list as
  // its stack, and drive runs a walk written as generators. A generator yields what it would
  // have called itself on: another generator, or a value that enter turns into one. It receives
  // what that walk returned. The order of the work is the order of the recursive walk.
  function eachNode(tree, visit) {
    const stack = [tree];
    while (stack.length > 0) {
      const node = stack.pop();
      visit(node);
      if (Array.isArray(node)) for (let k = node.length - 1; k >= 0; k--) stack.push(node[k]);
    }
  }
  function drive(first, enter) {
    const stack = [first];
    let value;
    for (;;) {
      const step = stack.at(-1).next(value);
      if (!step.done) {
        const v = step.value;
        stack.push(v !== null && typeof v === "object" && typeof v.next === "function" ? v : enter(v));
        value = undefined;
        continue;
      }
      stack.pop();
      if (stack.length === 0) return step.value;
      value = step.value;
    }
  }

  // ---- reading ---------------------------------------------------------------------------------
  // r004: a quoted literal is one token, kept as {lit: the text between the quotes}; a ';' inside
  // it starts no comment. A source with no quote outside its comments gives the r003 tokens.
  const isLit = node => node !== null && typeof node === "object" && !Array.isArray(node);
  // r007: where each list starts in the source text, for the source map
  const SPANS = new WeakMap();
  // r009: where each part of a list starts (words too), for the finer source map; and which
  // parts of a form are the expressions it evaluates, in the order it evaluates them, when
  // they are not simply parts 1, 2, 3 (call and host say it themselves)
  const PARTS = new WeakMap();
  const OPERANDS = new Map(Object.entries({assign: [2], put: [3, 4], puta: [3, 4, 5], putword: [3, 4], put32: [3, 4],
    copy: [2, 4, 5], while: [2], get: [3], getword: [3], get32: [3], geta: [3, 4], cast: [2]}));
  function parse(source) {
    invariant(typeof source === "string", "source text");
    const scan = /;[^\n]*|"((?:[^"\\\n]|\\[^\n])*)"|(")|[()]|[^\s()";]+/g;
    const stack = [[]], partAt = [[]];
    for (let m; (m = scan.exec(source));) {
      const token = m[0];
      if (token[0] === ";") continue;
      invariant(m[2] === undefined, "unterminated quote");
      if (token[0] === '"') { stack.at(-1).push({lit: m[1]}); partAt.at(-1).push(m.index); continue; }
      if (token === ")") {
        invariant(stack.length > 1, "unexpected close");
        const list = stack.pop();
        stack.at(-1).push(list);
        partAt.pop();
        partAt.at(-1).push(SPANS.get(list));
      } else if (token === "(") {
        invariant(stack.length < 4096, "nesting limit");
        stack.push([]);
        SPANS.set(stack.at(-1), m.index);
        partAt.push([]);
        PARTS.set(stack.at(-1), partAt.at(-1));
      } else {
        stack.at(-1).push(token);
        partAt.at(-1).push(m.index);
      }
    }
    invariant(stack.length === 1 && stack[0].length === 1, "unclosed or multiple modules");
    return stack[0][0];
  }

  // r004: the bytes of a (bytes "...") literal and of a (hex ...) item
  function literalBytes(raw, out) {
    for (let k = 0; k < raw.length; k++) {
      const c = raw.charCodeAt(k);
      invariant(c >= 0x20 && c <= 0x7e, "data character outside printable ASCII");
      if (c !== 0x5c) { out.push(c); continue; }
      const e = raw[++k];
      if (e === "0") out.push(0);
      else if (e === "n") out.push(10);
      else if (e === '"') out.push(34);
      else if (e === "\\") out.push(92);
      else if (e === "x") {
        const digits = raw.slice(k + 1, k + 3);
        invariant(/^[0-9a-fA-F]{2}$/.test(digits), "bad escape \\x" + digits);
        out.push(parseInt(digits, 16));
        k += 2;
      } else refuse("bad escape \\" + (e === undefined ? "" : e));
    }
  }
  function hexBytes(text, out) {
    invariant(/^[0-9a-fA-F]*$/.test(text), "hex digit " + text);
    invariant(text.length % 2 === 0, "odd hex " + text);
    for (let k = 0; k < text.length; k += 2) out.push(parseInt(text.slice(k, k + 2), 16));
  }

  // nearest binary64 (ties to even) of [-]digits[.digits][e[+-]digits], normal range only
  function decimalBits(text) {
    // r008: as the compiler reads it: digits with at most one point anywhere among them (1. and -.5
    // are numbers; a word cannot start with a point), at least one digit, at most 40 digits from the first that is not 0
    const m = /^(-?)(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/.exec(text);
    invariant(m && (m[2] + (m[3] || "")).length > 0, "float literal " + text);
    const sign = m[1] === "-" ? 1n << 63n : 0n;
    const digits = (m[2] + (m[3] || "")).replace(/^0+/, "");
    invariant(digits.length <= 40, "float literal of more than 40 digits " + text);
    if (!digits) return sign;
    const exp10 = (m[4] ? Number(m[4]) : 0) - (m[3] ? m[3].length : 0);
    let num = BigInt(digits), den = 1n;
    if (exp10 >= 0) num *= 10n ** BigInt(exp10); else den = 10n ** BigInt(-exp10);
    let e2 = num.toString(2).length - den.toString(2).length - 52;
    const scaled = () => e2 >= 0 ? [num, den << BigInt(e2)] : [num << BigInt(-e2), den];
    let [p, q] = scaled();
    while (p / q >= (1n << 53n)) { e2++; [p, q] = scaled(); }
    while (p / q < (1n << 52n)) { e2--; [p, q] = scaled(); }
    let mant = p / q;
    const rem = p % q;
    if (2n * rem > q || (2n * rem === q && (mant & 1n))) mant++;
    if (mant === 1n << 53n) { mant >>= 1n; e2++; }
    const biased = BigInt(e2 + 52 + 1023);
    invariant(biased >= 1n && biased <= 2046n, "float literal outside the normal range " + text);
    return sign | (biased << 52n) | (mant - (1n << 52n));
  }

  const INT = new Set(["u8", "u32", "u64"]);
  // r006: signed integers. An i32 value is kept sign-extended in its i64.
  const SINT = new Set(["i32", "i64"]);
  const ANYINT = new Set(["u8", "u32", "u64", "i32", "i64"]);
  const SMIN = {i32: -(1n << 31n), i64: -(1n << 63n)}, SMAX = {i32: (1n << 31n) - 1n, i64: (1n << 63n) - 1n};
  const SX32 = [0xc4];                // i64.extend32_s
  const WIDTH = {u8: 8n, u32: 32n, u64: 64n, i32: 32n, i64: 64n};
  const MASK = {u8: 255n, u32: 0xffffffffn};
  const vt = type => type === "f64" ? F64 : I64;

  // r009: a region parameter's shape, (bytes read), (bytes) or (record (FIELD TYPE) ...)
  function regionShape(t, where) {
    invariant(Array.isArray(t) && t.length > 0 && typeof t[0] === "string", "region parameter shape in " + where);
    if (t[0] === "bytes") {
      invariant(t.length === 1 || (t.length === 2 && t[1] === "read"), "region parameter shape in " + where + ": (bytes) or (bytes read)");
      return {kind: t.length === 2 ? "read" : "bytes"};
    }
    invariant(t[0] === "record" && t.length > 1, "region parameter shape in " + where);
    const fields = t.slice(1).map(field => {
      invariant(Array.isArray(field) && (field.length === 2 || field.length === 3) && typeof field[0] === "string", "region parameter field in " + where);
      invariant(ANYINT.has(field[1]) || field[1] === "f64" || field[1] === "bool", "region parameter field type " + field[1] + " in " + where);
      return {name: field[0], type: field[1], count: field.length === 3 ? arrayCount(field[2], where) : 0};
    });
    invariant(new Set(fields.map(field => field.name)).size === fields.length, "duplicate field in a region parameter of " + where);
    const cells = placeFields(fields);
    invariant(cells <= CELLS_MAX, "more than " + CELLS_MAX + " cells in a record shape of " + where);
    return {kind: "record", fields, cells};
  }
  // r009: (FIELD TYPE COUNT) is a fixed array of COUNT cells; count 0 here marks a plain field
  function arrayCount(text, where) {
    invariant(typeof text === "string" && /^[1-9][0-9]{0,4}$/.test(text) && Number(text) <= ARRAY_MAX, "array field count " + text + " in " + where);
    return Number(text);
  }
  // each field's first cell in its record; returns the cells of a record
  function placeFields(fields) {
    let cells = 0;
    for (const field of fields) { field.offset = cells; cells += field.count || 1; }
    return cells;
  }
  const sameFields = (a, b) => a.length === b.length && a.every((field, k) => field.name === b[k].name && field.type === b[k].type && field.count === b[k].count);

  function uses(tree, names) {
    const seen = new Set();
    eachNode(tree, node => { if (typeof node === "string" && names.has(node)) seen.add(node); });
    return seen;
  }

  // ---- strict front end (added 2026-12-25) ------------------------------------------------------
  // The self-hosted compiler runs r002's whole front end before it writes a module; this target
  // "re-derives types but does not repeat every front-end refusal". strictFrontEnd repeats the
  // refusals that are rules of the language (source/win64-growable-compiler-v1.hlir: scan, main,
  // add_region, add_define, declarefn, lowerfn, lowerbody, expression, number, nameid, keyword).
  // It only refuses: it emits nothing, so a source this target accepted before and still accepts
  // gives the same bytes. Not repeated: the compiler's own capacity (its fuel and tables) and the
  // native reading of an f64 literal inside a define.
  const STRICT_NEW_FORMS = true;      // data, bind, host, (effects platform): r004 and later
  const STRICT_BYTE_ARENA = true;    // (arena NAME N (bytes)): r005
  const STRICT_RESERVED = new Set(("module profile entry fuel effects bounded_stream input output arena record fn " +
    "params locals returns block assign put if while require return call get len cap cast u8 u32 u64 bool true " +
    "false f64 f64bits fdiv add sub mul udiv urem band bor bxor shl lshr define ffma andthen orelse getword " +
    "putword fsqrt ffloor fceil ftrunc fround fabs fnegate itof utof ftoi fsin fcos eq lt not bnot and or " +
    "i32 i64 cadd csub cmul sdiv srem ashr get32 put32 for copy geta puta").split(" "));
  const STRICT_TYPES = new Set(["u8", "u32", "u64", "bool", "f64", "i32", "i64"]);
  const STRICT_ARITY = {u8: 2, u32: 2, u64: 2, f64: 2, f64bits: 2, len: 2, cap: 2, not: 2, bnot: 2, cast: 3,
    get: 4, getword: 4, ffma: 4, andthen: 3, orelse: 3, fdiv: 3, add: 3, sub: 3, mul: 3, udiv: 3, urem: 3,
    band: 3, bor: 3, bxor: 3, shl: 3, lshr: 3, eq: 3, lt: 3, and: 3, or: 3, fsqrt: 2, ffloor: 2, fceil: 2,
    ftrunc: 2, fround: 2, fabs: 2, fnegate: 2, itof: 2, utof: 2, ftoi: 2, fsin: 2, fcos: 2,
    i32: 2, i64: 2, cadd: 3, csub: 3, cmul: 3, sdiv: 3, srem: 3, ashr: 3, get32: 4, geta: 5};
  const STRICT_SIGNED = {i32: [-(1n << 31n), (1n << 31n) - 1n], i64: [-(1n << 63n), (1n << 63n) - 1n]};
  const STRICT_MAX = {u8: 255n, u32: 0xffffffffn, u64: (1n << 64n) - 1n, f64bits: (1n << 64n) - 1n};
  function strictFrontEnd(source, tree) {
    const need = (condition, detail) => invariant(condition, "(strict) " + detail);
    const isList = Array.isArray;
    const isWord = node => typeof node === "string";
    // scan: every character is a space, a tab, a line end or printable ASCII, comments included
    for (let k = 0; k < source.length; k++) {
      const c = source.charCodeAt(k);
      need(c === 9 || c === 10 || c === 13 || (c >= 32 && c <= 126), "character " + c + " at " + k);
    }
    // scan: a word is a-z then a-z 0-9 _; a token that starts with a digit or - is a number
    // (digits . e + -, at most 64 characters). The items of a top-level (data NAME (hex ...)) are free.
    const words = (tree, free) => eachNode(tree, node => {
      if (isWord(node) && !(free && node === tree)) need(/^[a-z][a-z0-9_]*$/.test(node) || /^[0-9-][0-9.e+-]{0,63}$/.test(node), "word " + node);
    });
    need(isList(tree), "module form");
    tree.forEach((form, k) => {
      const hex = STRICT_NEW_FORMS && k >= 2 && isList(form) && form[0] === "data" && isList(form[2]) && form[2][0] === "hex";
      if (!hex) { words(form, false); return; }
      form.forEach((part, j) => {
        if (j !== 2) words(part, false);
        else part.forEach((item, i) => words(item, i > 0));
      });
    });
    // number: 1 to 20 digits, no leading zero, at most limit
    const number = (token, limit, what) => {
      need(isWord(token) && /^(0|[1-9][0-9]{0,19})$/.test(token) && BigInt(token) <= BigInt(limit), what + " " + token);
      return BigInt(token);
    };
    // r006: [-]digits, no leading zero, no -0, inside the type's range
    const signed = (token, type, what) => {
      need(isWord(token) && /^(0|-?[1-9][0-9]{0,19})$/.test(token) && BigInt(token) >= STRICT_SIGNED[type][0] &&
           BigInt(token) <= STRICT_SIGNED[type][1], what + " " + token);
    };
    const name = (token, what) => {
      need(isWord(token) && /^[a-z]/.test(token) && !STRICT_RESERVED.has(token), what + " name " + (isWord(token) ? token : ""));
      return token;
    };
    const shape = (form, head, size, what) => {
      need(isList(form) && form[0] === head && (size === 0 || form.length === size), what);
      return form;
    };
    need(tree[0] === "module", "module form");
    name(tree[1], "module");
    // data and bind forms may stand anywhere after the name; the other forms keep r002's order
    const lifted = form => STRICT_NEW_FORMS && isList(form) && (form[0] === "data" || form[0] === "bind");
    const dataNames = new Set(tree.slice(2).filter(form => lifted(form) && form[0] === "data" && isWord(form[1])).map(form => form[1]));
    const forms = tree.slice(2).filter(form => !lifted(form));
    let at = 0;
    const next = (head, what) => shape(forms[at++], head, 2, what);
    need(isList(forms[0]) && forms[0][0] === "profile", NO_PROFILE);
    need(next("profile", "(profile sh2)")[1] === "sh2", "(profile sh2)");
    const entry = name(next("entry", "(entry NAME)")[1], "entry");
    need(number(next("fuel", "(fuel N)")[1], 150000000, "fuel") > 0n, "fuel 0");
    const effects = next("effects", "(effects WORD)")[1];
    need(effects === "bounded_stream" || (STRICT_NEW_FORMS && (effects === "platform" || effects === "system")), "effects");
    let cells = 0n;
    for (const head of ["input", "output"]) {
      const extent = number(next(head, "(" + head + " N)")[1], 2097168, head);
      need(extent > 0n, head + " 0");
      cells += extent;
    }
    need(cells <= 4000000n, "more than 4000000 cells");
    // r009: (depth N), optional, directly after (output N)
    let declaredDepth = 0n;
    if (isList(forms[at]) && forms[at][0] === "depth") {
      declaredDepth = number(next("depth", "(depth N)")[1], DEPTH_MAX, "depth");
      need(declaredDepth > 0n, "depth 0");
    }
    // expressions and statements: the number of parts of each form, and the integers written in them
    // a define that holds a new form is an expression, written out at each use and read only then
    const written = new Map(), reading = new Set();
    let scope = new Set();
    // r009: expression, block and statement are generators, run by drive
    const expression = function* (e) {
      if (!isList(e)) {                             // a word: the target resolves it
        if (isWord(e) && !scope.has(e) && written.has(e) && !reading.has(e)) {
          reading.add(e); yield expression(written.get(e)); reading.delete(e);
        }
        return;
      }
      const op = e[0];
      if (op === "call" || (op === "host" && STRICT_NEW_FORMS)) {
        if (op === "call") calls.get(currentFunction).add(e[1]);
        for (let k = 2; k < e.length; k++) yield expression(e[k]);
        return;
      }
      const size = STRICT_ARITY[op];
      if (size === undefined) return;               // the target refuses an unknown operator
      need(e.length === size, "parts of " + op);
      if (STRICT_MAX[op] !== undefined) number(e[1], STRICT_MAX[op], op + " literal");
      else if (STRICT_SIGNED[op] !== undefined) signed(e[1], op, op + " literal");
      else if (op === "f64" || op === "len" || op === "cap") return;
      else if (op === "cast") yield expression(e[2]);
      else if (op === "get" || op === "getword" || op === "get32") yield expression(e[3]);
      else if (op === "geta") { yield expression(e[3]); yield expression(e[4]); }
      else for (let k = 1; k < e.length; k++) yield expression(e[k]);
    };
    const block = function* (list, what) {
      need(isList(list) && list[0] === "block", what);
      for (let k = 1; k < list.length; k++) yield statement(list[k]);
    };
    const defineForms = new Map();           // r008: for require codes given by name
    const statement = function* (s) {
      need(isList(s) && s.length > 0, "statement");
      const op = s[0];
      if (op === "assign") { need(s.length === 3, "parts of assign"); yield expression(s[2]); }
      else if (op === "put" || op === "putword" || op === "put32") { need(s.length === 5, "parts of " + op); yield expression(s[3]); yield expression(s[4]); }
      else if (op === "puta") { need(s.length === 6, "parts of puta"); yield expression(s[3]); yield expression(s[4]); yield expression(s[5]); }
      else if (op === "copy") {
        need(s.length === 5 || s.length === 6, "parts of copy");
        yield expression(s[2]); yield expression(s[4]);
        if (s.length === 6) yield expression(s[5]);
      }
      else if (op === "if") { need(s.length === 4, "parts of if"); yield expression(s[1]); yield block(s[2], "if block"); yield block(s[3], "if block"); }
      else if (op === "while") {
        need(s.length === 4, "parts of while");
        need(number(s[1], 150000000, "loop limit") > 0n, "loop limit 0");
        yield expression(s[2]); yield block(s[3], "while block");
      } else if (op === "for") {
        need(s.length === 6, "parts of for");
        need(number(s[1], 150000000, "loop limit") > 0n, "loop limit 0");
        need(isWord(s[2]), "for variable");
        yield expression(s[3]); yield expression(s[4]); yield block(s[5], "for block");
      } else if (op === "require") {
        need(s.length === 2 || s.length === 3, "parts of require");
        yield expression(s[1]);
        if (s.length === 3 && isWord(s[2]) && !/^[0-9]/.test(s[2])) {
          const held = defineForms.get(s[2]);
          need(held !== undefined, "unknown require code name " + s[2]);
          need(isList(held) && held[0] === "u64", "require code name " + s[2] + " is not a u64 define");
          need(number(held[1], 31, "require code") > 11n, "require code " + s[2]);
        } else if (s.length === 3) need(number(s[2], 31, "require code") > 11n, "require code " + s[2]);
      } else if (op === "return") { need(s.length === 2, "parts of return"); yield expression(s[1]); }
      else if (op === "host" && STRICT_NEW_FORMS) for (let k = 2; k < s.length; k++) yield expression(s[k]);
      // anything else: the target refuses an unknown statement
    };
    // arenas and defines, in any order, before the first function
    const holdsNewForm = tree => {
      let found = false;
      if (STRICT_NEW_FORMS) eachNode(tree, value => {
        if (!isList(value)) return;
        if (value[0] === "host") found = true;
        if ((value[0] === "len" || value[0] === "get" || value[0] === "getword") && isWord(value[1]) && dataNames.has(value[1])) found = true;
      });
      return found;
    };
    const regions = new Set(), defined = new Set();
    for (; at < forms.length; at++) {
      const form = forms[at];
      need(isList(form) && form.length > 0, "module form");
      if (form[0] === "arena") {
        need(form.length === 4, "parts of arena");
        const id = name(form[1], "arena");
        need(!regions.has(id) && !dataNames.has(id), "duplicate arena " + id);
        regions.add(id);
        if (STRICT_BYTE_ARENA && isList(form[3]) && form[3][0] === "bytes") {
          need(form[3].length === 1, "byte arena form " + id);
          const extent = number(form[2], 16777216, "arena extent");
          need(extent > 0n, "arena extent 0");
          cells += (extent + 7n) / 8n;
        } else {
          const extent = number(form[2], 3600000, "arena extent");
          need(extent > 0n, "arena extent 0");
          need(isList(form[3]) && form[3][0] === "record" && form[3].length > 1, "arena record " + id);
          const fields = new Set();
          let record = 0n;
          for (const field of form[3].slice(1)) {
            need(isList(field) && (field.length === 2 || field.length === 3), "arena field in " + id);
            name(field[0], "field");
            need(STRICT_TYPES.has(field[1]), "arena field type " + field[1]);
            need(!fields.has(field[0]), "duplicate field " + field[0] + " in " + id);
            fields.add(field[0]);
            // r009: (FIELD TYPE COUNT), a fixed array of COUNT cells
            if (field.length === 3) need(number(field[2], ARRAY_MAX, "array field count") > 0n, "array field count 0");
            record += field.length === 3 ? BigInt(field[2]) : 1n;
          }
          cells += extent * record;
        }
        need(cells <= 4000000n, "more than 4000000 cells");
      } else if (form[0] === "define") {
        need(form.length === 3, "parts of define");
        const id = name(form[1], "define");
        const value = form[2];
        if (holdsNewForm(value)) written.set(id, value);
        else {
          need(isList(value) && value.length === 2 && (value[0] === "f64" || STRICT_MAX[value[0]] !== undefined ||
               STRICT_SIGNED[value[0]] !== undefined), "define value " + id);
          if (STRICT_SIGNED[value[0]] !== undefined) signed(value[1], value[0], "define literal");
          else if (value[0] !== "f64") number(value[1], STRICT_MAX[value[0]], "define literal");
          else { need(isWord(value[1]), "define literal " + id); decimalBits(value[1]); }   // r008: read even if never used
        }
        need(!defined.has(id), "duplicate define " + id);
        defined.add(id);
        defineForms.set(id, form[2]);
        need(defined.size <= 256, "more than 256 defines");
      } else break;
    }
    // functions, to the end of the module
    need(at < forms.length, "module without a function");
    const functions = new Map(), calls = new Map();
    let currentFunction = "";
    const resourceNodes = form => { let count = 0; eachNode(form, () => { count++; }); return count; };
    const defineNodes = [...defineForms.values()].reduce((total, form) => total + resourceNodes(form), 0);
    for (; at < forms.length; at++) {
      const form = shape(forms[at], "fn", 6, "function form");
      const id = name(form[1], "function");
      need(!functions.has(id), "duplicate function " + id);
      const params = shape(form[2], "params", 0, "params of " + id), locals = shape(form[3], "locals", 0, "locals of " + id);
      need(params.length - 1 <= 12, "more than 12 parameters in " + id);
      const variables = new Set();
      for (const variable of [...params.slice(1), ...locals.slice(1)]) {
        need(isList(variable) && variable.length === 2, "variable form in " + id);
        name(variable[0], "variable");
        if (isList(variable[1]) && params.includes(variable)) {
          // r009: a region parameter: (bytes read), (bytes) or (record (FIELD TYPE) ...)
          const shape = variable[1];
          if (shape[0] === "bytes") need(shape.length === 1 || (shape.length === 2 && shape[1] === "read"), "region parameter shape in " + id);
          else {
            need(shape[0] === "record" && shape.length > 1, "region parameter shape in " + id);
            const fields = new Set();
            let record = 0n;
            for (const field of shape.slice(1)) {
              need(isList(field) && (field.length === 2 || field.length === 3), "region parameter field in " + id);
              name(field[0], "field");
              need(STRICT_TYPES.has(field[1]), "region parameter field type " + field[1] + " in " + id);
              need(!fields.has(field[0]), "duplicate field " + field[0] + " in a region parameter of " + id);
              fields.add(field[0]);
              if (field.length === 3) need(number(field[2], ARRAY_MAX, "array field count") > 0n, "array field count 0");
              record += field.length === 3 ? BigInt(field[2]) : 1n;
              need(record <= BigInt(CELLS_MAX), "more than " + CELLS_MAX + " cells in a record shape of " + id);
            }
          }
        } else
        need(STRICT_TYPES.has(variable[1]), "variable type " + variable[1] + " in " + id);
        need(!variables.has(variable[0]), "duplicate variable " + variable[0] + " in " + id);
        variables.add(variable[0]);
      }
      const returns = shape(form[4], "returns", 2, "returns of " + id)[1];
      need(STRICT_TYPES.has(returns), "return type " + returns + " in " + id);
      const body = shape(form[5], "block", 0, "block of " + id);
      need(body.length >= 2 && isList(body.at(-1)) && body.at(-1)[0] === "return", "function " + id + " does not end with return");
      scope = variables;
      currentFunction = id;
      calls.set(id, new Set());
      drive(block(body, "block of " + id));
      functions.set(id, {parameters: params.length - 1, returns,
        weight: BigInt(12 * (resourceNodes(form) + defineNodes) + 256)});
    }
    const main = functions.get(entry);
    need(main && main.parameters === 0 && main.returns === "u64", "entry signature");
    const distance = new Map([...functions].map(([id, fn]) => [id, fn.weight]));
    let changed = false;
    const passes = declaredDepth > 0n ? Number(declaredDepth) : functions.size;
    for (let pass = 0; pass < passes; pass++) {
      changed = false;
      const next = new Map(distance);
      for (const [id, fn] of functions) for (const callee of calls.get(id)) {
        if (!functions.has(callee)) continue; // the typing pass reports the unknown name
        const candidate = fn.weight + distance.get(callee);
        if (candidate > next.get(id)) next.set(id, candidate);
      }
      for (const [id, value] of next) {
        if (value > distance.get(id)) changed = true;
        distance.set(id, value);
      }
      if (!changed) break;
    }
    need(!changed || declaredDepth > 0n, "resource recursion requires (depth N)");
    const worst = [...distance.values()].reduce((max, value) => value > max ? value : max, 0n);
    need(worst <= 524288n, "resource call stack exceeds 524288 bytes");
  }

  // ---- compiling -------------------------------------------------------------------------------
  // options.nan: "x64" (default) gives every NaN the bits native x64 code gives it, on any
  // platform; "raw" leaves NaN bits to the platform, as WebAssembly allows (faster, x64 only).
  function compile(source, options_ = {}) {
    // r009: a source nested deeply enough to exhaust the stack is refused, like one past 4095
    try { return compileSource(source, options_); }
    catch (error) {
      const overflow = error !== null && typeof error === "object" && (error.name === "RangeError" || error.name === "InternalError") &&
                       /call stack|recursion/i.test(String(error.message));
      if (!overflow) throw error;
    }
    refuse("nesting limit (the JavaScript stack ran out below 4095 levels: give the engine a larger stack)");
  }
  function compileSource(source, options_) {
    const nanMode = options_.nan || "x64";
    invariant(nanMode === "x64" || nanMode === "raw", "nan option " + nanMode);
    const tree = parse(source);
    strictFrontEnd(source, tree);
    const noQuote = tree => eachNode(tree, node => invariant(!isLit(node), "quote outside data"));
    invariant(!isLit(tree), "quote outside data");
    const [keyword, moduleName, ...forms] = tree;
    invariant(!isLit(keyword) && !isLit(moduleName), "quote outside data");
    invariant(keyword === "module" && typeof moduleName === "string", "module header");
    const options = new Map(), functions = [], calls = new Map(), arenas = new Map(), defines = new Map();
    const haltNames = {};
    const bindForms = new Map();
    for (const form of forms) {
      invariant(!isLit(form), "quote outside data");
      invariant(Array.isArray(form) && form.length > 0, "module form");
      const [kind, id] = form;
      if (kind === "data") {
        // r004: (data NAME (bytes "..." ...)) or (data NAME (hex ITEM ...)), the only home of a quote
        noQuote(kind); noQuote(id); form.slice(3).forEach(noQuote);
        const content = form[2];
        const how = Array.isArray(content) ? content[0] : undefined;
        if (how !== "bytes" && how !== "hex") noQuote(content);
        else content.slice(1).forEach(item => { if (!isLit(item)) noQuote(item); });
        invariant(typeof id === "string" && form.length === 3, "data form");
        invariant(how === "bytes" || how === "hex", "data content " + id);
        invariant(id !== "input" && id !== "output", "data name " + id);
        invariant(!arenas.has(id), "duplicate data " + id);
        const bytes = [];
        for (const item of content.slice(1)) {
          if (how === "bytes") { invariant(isLit(item), "data bytes literal " + id); literalBytes(item.lit, bytes); }
          else {
            invariant(isLit(item) || typeof item === "string", "data hex item " + id);
            hexBytes(isLit(item) ? item.lit : item, bytes);
          }
        }
        invariant(bytes.length > 0, "empty data " + id);
        arenas.set(id, {size: bytes.length, fields: [{name: "byte", type: "u8"}], data: bytes});
        continue;
      }
      noQuote(form);
      if (kind === "bind") {
        // r004: read once every arena is known (a bind may name an arena declared after it)
        invariant(typeof id === "string", "bind form");
        invariant(!bindForms.has(id), "duplicate bind " + id);
        bindForms.set(id, form);
      } else if (kind === "fn") {
        invariant(!calls.has(id), "duplicate function " + id);
        calls.set(id, functions.length);
        functions.push(form);
      } else if (kind === "arena") {
        invariant(!arenas.has(id), "duplicate arena " + id);
        if (Array.isArray(form[3]) && form[3][0] === "bytes") {
          // r005: (arena NAME N (bytes)), a writable packed arena
          invariant(typeof id === "string" && form.length === 4 && form[3].length === 1, "byte arena form " + id);
          invariant(id !== "input" && id !== "output", "byte arena name " + id);
          invariant(typeof form[2] === "string" && /^[1-9][0-9]{0,7}$/.test(form[2]) && Number(form[2]) <= 16777216,
                    "byte arena extent " + id);
          arenas.set(id, {size: Number(form[2]), fields: [{name: "byte", type: "u8"}], packed: true});
          continue;
        }
        invariant(Array.isArray(form[3]) && form[3][0] === "record", "arena record " + id);
        const fields = form[3].slice(1).map(([field, type, count, ...more]) => {
          invariant(ANYINT.has(type) || type === "f64" || type === "bool", "arena field type " + type);
          invariant(more.length === 0, "arena field in " + id);
          return {name: field, type, count: count === undefined ? 0 : arrayCount(count, id)};
        });
        invariant(fields.length > 0, "empty arena " + id);
        arenas.set(id, {size: Number(form[2]), fields, cells: placeFields(fields)});
      } else if (kind === "define") {
        invariant(!defines.has(id), "duplicate define " + id);
        defines.set(id, form[2]);
      } else {
        if (kind === "depth") invariant(form.length === 2, "(depth N)");
        invariant(!options.has(kind), "duplicate option " + kind);
        options.set(kind, id);
      }
    }
    const effects = options.get("effects");
    invariant(options.has("profile"), NO_PROFILE);
    invariant(options.get("profile") === "sh2" && (effects === "bounded_stream" || effects === "platform" || effects === "system"),
              "profile or effects");
    // r004: the declared platform bindings, in declaration order (the import order)
    const system = effects === "system";
    const platform = effects === "platform" || system;
    const binds = new Map();
    for (const [name, form] of bindForms) {
      invariant(platform, "bind under bounded_stream " + name);
      const cls = form[2], params = form[3];
      invariant(Array.isArray(cls) && cls.length === 2 && cls[0] === "class" &&
                (cls[1] === "sink" || cls[1] === "source"), "bind class " + name);
      invariant(Array.isArray(params) && params[0] === "params", "bind params " + name);
      const seen = new Set();
      const types = params.slice(1).map(p => {
        invariant(Array.isArray(p) && p.length === 2 && typeof p[0] === "string", "bind parameter in " + name);
        invariant(p[1] === "u64" || p[1] === "f64", "bind parameter type " + p[1] + " in " + name);
        invariant(!seen.has(p[0]), "duplicate bind parameter " + p[0] + " in " + name);
        seen.add(p[0]);
        return p[1];
      });
      let k = 4;
      const part = word => Array.isArray(form[k]) && form[k][0] === word && form[k].length === 2 ? form[k++][1] : null;
      // r009: 1 to BIND_REGIONS regions in (reads ...) and in (writes ...)
      const regions = word => {
        if (!Array.isArray(form[k]) || form[k][0] !== word || form[k].length < 2) return [];
        invariant(form[k].length <= 1 + BIND_REGIONS, "more than " + BIND_REGIONS + " regions in " + word + " of " + name);
        return form[k++].slice(1);
      };
      const returns = part("returns"), readNames = regions("reads"), writeNames = regions("writes");
      const reads = readNames.length ? readNames[0] : null, writes = writeNames.length ? writeNames[0] : null;
      invariant(k === form.length, "bind form " + name);
      invariant(returns === null || returns === "u64" || returns === "f64", "bind return type " + returns + " in " + name);
      if (cls[1] === "sink") {
        invariant(returns === null, "sink with returns " + name);
        invariant(writes === null, "sink with writes " + name);
      } else {
        invariant(returns !== null, "source without returns " + name);
        invariant(writes === null || returns === "u64", "writes without returns u64 " + name);
      }
      const arenasOf = (ids, what) => ids.map((id, j) => {
        invariant(typeof id === "string", what + " region in " + name);
        const arena = id === "input" || id === "output" ? undefined : arenas.get(id);
        invariant(arena, what + " of unknown arena " + id + " in " + name);
        invariant(what !== "writes" || !arena.data, "writes of data arena " + id + " in " + name);
        invariant(ids.indexOf(id) === j, id + " twice in " + what + " of " + name);
        return arena;
      });
      const readArenas = arenasOf(readNames, "reads"), writeArenas = arenasOf(writeNames, "writes");
      binds.set(name, {name, class: cls[1], params: types, returns, reads: readArenas, writes: writeArenas,
                       index: binds.size});
    }
    invariant(!platform || binds.size > 0, "platform module without bind");
    if (system) {
      const [read, write, ...optional] = [...binds.values()];
      const clock = optional.find(b => b.name === "clock_ms");
      const file = optional.find(b => b.name === "file_read");
      const arg = optional.find(b => b.name === "arg_read");
      const save = optional.find(b => b.name === "file_write");
      const window = optional.find(b => b.name === "window_io");
      const native = optional.find(b => b.name === "native_exec");
      invariant((binds.size >= 2 && binds.size <= 8) && read.name === "console_read" && write.name === "console_write" &&
                optional.every(b => ["clock_ms", "file_read", "arg_read", "file_write", "window_io", "native_exec"].includes(b.name)) &&
                read.class === "source" && read.params.length === 0 && read.returns === "u64" &&
                read.reads.length === 0 && read.writes.length === 1 && read.writes[0].packed &&
                write.class === "source" && write.params.length === 0 && write.returns === "u64" &&
                write.reads.length === 1 && (write.reads[0].packed || write.reads[0].data) &&
                write.writes.length === 0 &&
                (!clock || (clock.name === "clock_ms" && clock.class === "source" &&
                            clock.params.length === 0 && clock.returns === "u64" &&
                            clock.reads.length === 0 && clock.writes.length === 0)) &&
                (!file || (file.name === "file_read" && file.class === "source" &&
                           file.params.length === 0 && file.returns === "u64" &&
                           file.reads.length === 1 && (file.reads[0].data || file.reads[0].packed) &&
                           file.reads[0].size <= 4096 && file.writes.length === 1 && file.writes[0].packed)) &&
                (!arg || (arg.name === "arg_read" && arg.class === "source" &&
                          arg.params.length === 1 && arg.params[0] === "u64" && arg.returns === "u64" &&
                          arg.reads.length === 0 && arg.writes.length === 1 && arg.writes[0].packed)) &&
                (!save || (save.name === "file_write" && save.class === "source" &&
                           save.params.length === 0 && save.returns === "u64" &&
                           save.reads.length === 2 && (save.reads[0].data || save.reads[0].packed) &&
                           save.reads[0].size <= 4096 && (save.reads[1].data || save.reads[1].packed) &&
                           save.writes.length === 0)) &&
                (!window || (window.class === "source" && window.params.length === 0 &&
                             window.returns === "u64" && window.reads.length === 1 &&
                             window.reads[0].packed && window.reads[0].size === 2608 &&
                             window.writes.length === 1 && window.writes[0].packed &&
                             window.writes[0].size === 48)) &&
                (!native || (native.class === "source" && native.params.length === 0 &&
                             native.returns === "u64" && native.reads.length === 1 &&
                             native.reads[0].packed && native.reads[0].size <= 1572864 &&
                             native.writes.length === 1 && !native.writes[0].packed &&
                             !native.writes[0].data && native.writes[0].size >= 6 &&
                             native.writes[0].cells === 1 &&
                             native.writes[0].fields.length === 1 &&
                             native.writes[0].fields[0].type === "u64")),
                "system bindings must be console_read, console_write, then named clock_ms, file_read, arg_read, file_write, window_io, or native_exec");
    }
    const nI = binds.size;               // imported functions come first in the index space
    const inputCap = Number(options.get("input")), outputCap = Number(options.get("output"));
    const fuel = BigInt(options.get("fuel"));
    invariant([inputCap, outputCap].every(n => Number.isInteger(n) && n > 0 && n <= 1 << 28),
              "stream capacities");
    invariant(fuel > 0n && fuel < 1n << 62n, "fuel");
    // r009: (depth N): at most N calls active at once; 0 here when the module has no such form
    const depthText = options.get("depth");
    invariant(!options.has("depth") || (typeof depthText === "string" && /^[1-9][0-9]{0,2}$/.test(depthText) && Number(depthText) <= DEPTH_MAX),
              "depth " + depthText);
    const depthLimit = options.has("depth") ? Number(depthText) : 0;
    const outputBase = inputCap;
    let cursor = Math.ceil((outputBase + outputCap) / 8) * 8;
    const arenaBase = cursor;
    for (const [name, arena] of arenas) {
      invariant(Number.isInteger(arena.size) && arena.size > 0, "arena extent");
      arena.name = name;
      arena.base = cursor;
      arena.stride = arena.data || arena.packed ? 1 : arena.cells * 8;
      arena.bytes = arena.size * arena.stride;
      cursor += arena.data || arena.packed ? Math.ceil(arena.size / 8) * 8 : arena.bytes;
      invariant(cursor <= 1 << 30, "arena memory");
    }
    const entry = calls.get(options.get("entry"));
    invariant(entry !== undefined && functions[entry][2].length === 1 && functions[entry][4][1] === "u64", "entry signature");
    const signature = new Map(functions.map(form => {
      invariant(form[2][0] === "params" && form[3][0] === "locals" && form[4][0] === "returns",
                "function signature " + form[1]);
      return [form[1], {params: form[2].slice(1).map(([, t]) => Array.isArray(t) ? regionShape(t, form[1]) : t), returns: form[4][1]}];
    }));
    const used = uses(tree, new Set(["fsin", "fcos", "ffma"]));
    const library = [];
    const libIndex = {};
    libIndex.nan = nI + functions.length + library.length; library.push(nan2());
    if (used.has("fsin") || used.has("fcos")) { libIndex.trig = nI + functions.length + library.length; library.push(trig()); }
    if (used.has("ffma")) { libIndex.fma = nI + functions.length + library.length; library.push(fma(libIndex.nan)); }

    function bodyFor([, id, params, locals, returnsForm, block]) {
      const returnType = returnsForm[1];
      const vars = new Map();
      // r009: a region parameter is two parameters of the function, its bound and its address
      let paramCount = 0;
      for (const [n, t] of params.slice(1)) {
        if (Array.isArray(t)) { vars.set(n, {index: paramCount, region: regionShape(t, id)}); paramCount += 2; }
        else vars.set(n, {index: paramCount++, type: t});
      }
      const localTypes = [];
      for (const [n, t] of locals.slice(1)) {
        invariant(!vars.has(n), "duplicate local " + n + " in " + id);
        invariant(typeof t === "string", "local type of " + n + " in " + id);
        vars.set(n, {index: paramCount + localTypes.length, type: t});
        localTypes.push(vt(t));
      }
      const temp = type => { localTypes.push(type); return paramCount + localTypes.length - 1; };
      const code = [];
      const marks = [];
      // r009, the finer source map: [source offset, first byte, one past the last] of the code of
      // each expression. frames holds the forms being walked and how many of its expressions each
      // has started; nextPart is set by a form that names the part it is about to walk.
      const fine = [], frames = [];
      let nextPart;
      const emit = bytes => { for (const b of bytes) code.push(b); };
      const checkIf = (cond, haltCode) => emit(IF(cond, [HALT(haltCode)]));
      let scratch = null;    // A, B, R for the NaN rule: an operation's operands are already values
      const scr = () => scratch || (scratch = [temp(F64), temp(F64), temp(F64)]);
      const floatOp = (code, arity) => {
        if (nanMode === "raw") { emit([code]); return; }
        const [A, B, R] = scr();
        if (arity === 2) { emit([0x21, ...uleb(B), 0x21, ...uleb(A)]); emit(CANON(code, A, B, R, libIndex.nan)); }
        else { emit([0x21, ...uleb(A)]); emit(CANON1(code, A, R, libIndex.nan)); }
      };

      // r009: above 0 while the expression of a define is walked: there a name is the module's region
      let inDefine = 0;
      function region(r, f, array = false) {
        const reg = regionOf(r, f);
        invariant(Boolean(reg.count) === array, array ? "not an array field " + r + "." + f : "array field " + r + "." + f + " without a sub-index");
        return reg;
      }
      function regionOf(r, f) {
        // r009: a region parameter of this function hides a region of the same name
        const own = typeof r === "string" && !inDefine ? vars.get(r) : undefined;
        if (own && own.region) {
          if (own.region.kind !== "record") {
            invariant(f === "byte", "region parameter field " + r + "." + f);
            return {param: own, stream: true, name: r, type: "u8", readonly: own.region.kind === "read"};
          }
          const field = own.region.fields.findIndex(x => x.name === f);
          invariant(field >= 0, "unknown field " + r + "." + f);
          return {param: own, stream: false, name: r, field, type: own.region.fields[field].type, stride: own.region.cells * 8,
                  offset: own.region.fields[field].offset, count: own.region.fields[field].count};
        }
        if (r === "input" || r === "output") {
          invariant(f === "byte", "stream field " + r + "." + f);
          return {stream: true, name: r, type: "u8", base: r === "input" ? 0 : outputBase};
        }
        const arena = arenas.get(r);
        invariant(arena, "unknown region " + r);
        if (arena.data) {
          invariant(f === "byte", "data field " + r + "." + f);
          return {stream: true, data: true, name: r, type: "u8", base: arena.base, size: arena.size};
        }
        if (arena.packed) {
          invariant(f === "byte", "byte arena field " + r + "." + f);
          return {stream: true, packed: true, name: r, type: "u8", base: arena.base, size: arena.size};
        }
        const field = arena.fields.findIndex(x => x.name === f);
        invariant(field >= 0, "unknown field " + r + "." + f);
        return {stream: false, name: r, arena, field, type: arena.fields[field].type, offset: arena.fields[field].offset, count: arena.fields[field].count};
      }
      // r009: a whole region as an operand of copy: a record region (records true) or a byte region
      function wholeRegion(r, records, written) {
        const what = "copy " + (written ? "to " : "from ") + r;
        invariant(typeof r === "string", "copy region");
        const own = vars.get(r);
        if (own && own.region) {
          if (own.region.kind === "record") {
            invariant(records, what + ": a record parameter in a copy of bytes");
            return {param: own, stream: false, name: r, stride: own.region.cells * 8, offset: 0, fields: own.region.fields};
          }
          invariant(!records, what + ": a byte parameter in a copy of a record");
          invariant(!written || own.region.kind === "bytes", what + ": a (bytes read) parameter");
          return {param: own, stream: true, name: r};
        }
        if (r === "input" || r === "output") {
          invariant(!records, what + ": a stream in a copy of a record");
          invariant(!written || r === "output", what);
          return {stream: true, name: r, base: r === "input" ? 0 : outputBase};
        }
        const arena = arenas.get(r);
        invariant(arena, "unknown region " + r);
        if (arena.data || arena.packed) {
          invariant(!records, what + ": a byte region in a copy of a record");
          invariant(!written || !arena.data, what + ": a data form");
          return {stream: true, data: Boolean(arena.data), packed: Boolean(arena.packed), name: r, base: arena.base, size: arena.size};
        }
        invariant(records, what + ": a record arena in a copy of bytes");
        return {stream: false, name: r, arena, offset: 0, fields: arena.fields, stride: arena.stride};
      }
      // r009: fuel beyond a statement's own 1: if there is less left, none is left and the run halts 8
      const charge = amount => emit([...IF(N.ltU(GG(G_FUEL), amount), [K(0), GS(G_FUEL), HALT(8)]), ...GG(G_FUEL), ...amount, 0x7d, ...GS(G_FUEL)]);
      const bound = reg => reg.param ? X(reg.param.index) : reg.data || reg.packed ? K(reg.size)
        : reg.name === "input" ? GG(G_INPUT) : K(reg.stream ? outputCap : reg.arena.size);
      // i32 byte address of cell `index` (an i64 already in range)
      const cellAddress = (reg, index) => reg.param
        ? [...index, 0xa7, ...(reg.stream ? [] : [0x41, ...sleb(reg.stride), 0x6c]), ...X(reg.param.index + 1), 0x6a]
        : reg.stream
        ? [...index, 0xa7, ...(reg.base ? [0x41, ...sleb(reg.base), 0x6a] : [])]
        : [...index, 0xa7, 0x41, ...sleb(reg.arena.stride), 0x6c,
           0x41, ...sleb(reg.arena.base + reg.offset * 8), 0x6a];
      // r009: the offset of a load or store of an 8-byte cell: a record parameter's field
      const cellOffset = reg => reg.param ? uleb(reg.offset * 8) : [0];
      // r009: the sub-index of an array field -> checked against the field's count, in a temp
      function* subIndexWalk(reg, at) {
        invariant((yield at) === "u64", "sub-index type in " + reg.name);
        const sub = temp(I64);
        emit(SET(sub, []));
        checkIf(N.geU(X(sub), K(reg.count)), 4);
        return sub;
      }
      // the i32 address of cell sub of the array field of record at
      const arrayCell = (reg, at, sub) => [...cellAddress(reg, X(at)), ...X(sub), 0xa7, 0x41, 3, 0x74, 0x6a];
      // r009: the two values of a region argument, for a parameter of shape want
      function regionArgument(arg, want, callee, k) {
        const what = "argument " + k + " of " + callee;
        invariant(typeof arg === "string", what + " must name a region");
        const own = vars.get(arg);
        if (own && own.region) {
          const have = own.region;
          if (want.kind === "record") invariant(have.kind === "record" && sameFields(have.fields, want.fields), what + ": region parameter " + arg + " has another shape");
          else invariant(have.kind === "bytes" || (have.kind === "read" && want.kind === "read"), what + ": region parameter " + arg + " has another shape");
          return [...X(own.index), ...X(own.index + 1)];
        }
        if (arg === "input" || arg === "output") {
          invariant(want.kind === "read" || (want.kind === "bytes" && arg === "output"), what + ": " + arg + " does not fit the parameter");
          return arg === "input" ? [...GG(G_INPUT), 0x41, 0] : [...K(outputCap), 0x41, ...sleb(outputBase)];
        }
        const arena = arenas.get(arg);
        invariant(arena, "unknown region " + arg);
        const bytesLike = Boolean(arena.data || arena.packed);
        if (want.kind === "record") invariant(!bytesLike && sameFields(arena.fields, want.fields), what + ": " + arg + " has not the parameter's fields");
        else invariant(bytesLike && (want.kind === "read" || !arena.data), what + ": " + arg + " does not fit the parameter");
        return [...K(arena.size), 0x41, ...sleb(arena.base)];
      }
      // index expression -> checked, in a temp; returns the temp
      function* checkedIndexWalk(reg, at, word) {
        invariant((yield at) === "u64", "index type in " + reg.name);
        const first = temp(I64);
        emit(SET(first, []));
        if (word) {
          const last = temp(I64);
          emit(SET(last, N.add(X(first), K(word === true ? 7 : word - 1))));
          checkIf(N.ltU(X(last), X(first)), 4);
          checkIf(N.geU(X(last), bound(reg)), 4);
        } else {
          checkIf(N.geU(X(first), bound(reg)), 4);
        }
        return first;
      }

      // r009: expressions and statements are walked by drive. walkExpr, checkedIndexWalk, hostWalk,
      // walkStatement and walkStatements are generators: one yields a sub-expression and receives
      // its type, or yields the walk of a statement or a block.
      function* walkExpr(e) {
        // r009: every expression walked is one entry of the finer map, a name too (its offset is
        // its part of the form that holds it). Nothing inside a define's form is an entry: the
        // name that stands for it is. A list made here, not read (the parts of for), has no offset.
        const parent = frames.at(-1);
        const part = nextPart !== undefined ? nextPart : ((OPERANDS.get(parent.form[0]) || [])[parent.n] ?? parent.n + 1);
        nextPart = undefined;
        parent.n++;
        const source = inDefine ? undefined : typeof e === "string" ? (PARTS.get(parent.form) || [])[part] : SPANS.get(e);
        const from = code.length;
        frames.push({form: e, n: 0});
        const type = yield* walkExprInner(e);
        frames.pop();
        if (source !== undefined) fine.push([source, from, code.length]);
        return type;
      }
      const expanding = new Set();
      function* walkExprInner(e) {
        if (typeof e === "string") {
          if (e === "true" || e === "false") { emit(K(e === "true" ? 1 : 0)); return "bool"; }
          if (vars.has(e)) { const v = vars.get(e); invariant(!v.region, "region parameter " + e + " used as a value"); emit(X(v.index)); return v.type; }
          invariant(defines.has(e), "unknown name " + e);
          // a define whose expression names itself, directly or through others, expands without
          // end: refused, as the compiler refuses it (category 19, define cycle)
          invariant(!expanding.has(e), "define cycle: " + e);
          expanding.add(e); inDefine++;
          const held = yield defines.get(e);
          inDefine--; expanding.delete(e);
          return held;
        }
        const [op, a, b, c] = e;
        switch (op) {
          case "u8": case "u32": case "u64": {
            const v = BigInt(a);
            invariant(v >= 0n && (op === "u64" ? v < 1n << 64n : v <= MASK[op]), "literal " + a);
            emit(K(v)); return op;
          }
          case "f64": emit(C(decimalBits(a))); return "f64";
          case "f64bits": {
            const v = BigInt(a);
            invariant(v >= 0n && v < 1n << 64n, "f64bits " + a);
            emit(C(v)); return "f64";
          }
          case "i32": case "i64": {
            // r006: a signed literal, [-]digits
            invariant(typeof a === "string" && /^(0|-?[1-9][0-9]{0,19})$/.test(a), "literal " + a);
            const v = BigInt(a);
            invariant(v >= SMIN[op] && v <= SMAX[op], "literal " + a);
            emit(K(v)); return op;
          }
          case "add": case "sub": case "mul": {
            const t = (yield a), u = (yield b);
            invariant(t === u && (ANYINT.has(t) || t === "f64"), op + " types " + t + " " + u);
            if (t === "f64") floatOp({add: 0xa0, sub: 0xa1, mul: 0xa2}[op], 2);
            else {
              emit([{add: 0x7c, sub: 0x7d, mul: 0x7e}[op]]);
              if (MASK[t]) emit([...K(MASK[t]), 0x83]);
              if (t === "i32") emit(SX32);
            }
            return t;
          }
          case "cadd": case "csub": case "cmul": {
            // r006: checked arithmetic, halt 5 when the exact result does not fit the type
            const t = (yield a), u = (yield b);
            invariant(t === u && ANYINT.has(t), op + " types " + t + " " + u);
            const A = temp(I64), B = temp(I64), R = temp(I64);
            emit([0x21, ...uleb(B), 0x21, ...uleb(A)]);
            const code = {cadd: 0x7c, csub: 0x7d, cmul: 0x7e}[op];
            emit(SET(R, [...X(A), ...X(B), code]));
            if (t === "u64") {
              if (op === "cadd") checkIf(N.ltU(X(R), X(A)), 5);
              else if (op === "csub") checkIf(N.ltU(X(A), X(B)), 5);
              else emit(IF(NZ(X(B)), [IF(N.ne([...X(R), ...X(B), 0x80], X(A)), [HALT(5)])]));
            } else if (t === "i64") {
              if (op === "cadd") checkIf(N.ltS(N.and(N.xor(X(A), X(R)), N.xor(X(B), X(R))), K(0)), 5);
              else if (op === "csub") checkIf(N.ltS(N.and(N.xor(X(A), X(B)), N.xor(X(A), X(R))), K(0)), 5);
              else emit(IF(NZ(X(A)), [IF(N.eq(X(A), K(-1)),
                [IF(N.eq(X(B), K(SMIN.i64)), [HALT(5)])],
                [IF(N.ne([...X(R), ...X(A), 0x7f], X(B)), [HALT(5)])])]));
            } else if (t === "i32") checkIf(N.ne([...X(R), ...SX32], X(R)), 5);
            else checkIf(N.gtU(X(R), K(MASK[t])), 5);
            emit(X(R));
            return t;
          }
          case "sdiv": case "srem": {
            // r006: signed division toward zero; zero divisor halts 6; least value by -1 halts 5 (sdiv) or is 0 (srem)
            const t = (yield a), u = (yield b);
            invariant(t === u && SINT.has(t), op + " types " + t + " " + u);
            const A = temp(I64), B = temp(I64);
            emit([0x21, ...uleb(B), 0x21, ...uleb(A)]);
            checkIf(EQZ(X(B)), 6);
            if (op === "sdiv") {
              checkIf([...N.eq(X(A), K(SMIN[t])), ...N.eq(X(B), K(-1)), 0x71], 5);
              emit([...X(A), ...X(B), 0x7f]);
            } else emit([...X(A), ...X(B), 0x81]);
            return t;
          }
          case "ashr": {
            // r006: arithmetic shift right of a signed value; count >= width halts 7
            const t = (yield a);
            invariant(SINT.has(t), op + " type " + t);
            invariant((yield b) === t, op + " count type");
            const count = temp(I64);
            emit(TEE(count));
            checkIf(N.geU([], K(WIDTH[t])), 7);
            emit([...X(count), 0x87]);
            return t;
          }
          case "bnot": {
            // r006: bitwise complement
            const t = (yield a);
            invariant(ANYINT.has(t), "bnot type " + t);
            emit([...K(-1), 0x85]);
            if (MASK[t]) emit([...K(MASK[t]), 0x83]);
            return t;
          }
          case "cap": {
            // r006: the declared extent of a stream or an arena
            const own = typeof a === "string" && !inDefine ? vars.get(a) : undefined;
            if (own && own.region) {
              // r009: of a region parameter that may be written: its bound
              invariant(own.region.kind !== "read", "cap of the (bytes read) parameter " + a);
              emit(X(own.index)); return "u64";
            }
            if (a === "input") { emit(K(inputCap)); return "u64"; }
            if (a === "output") { emit(K(outputCap)); return "u64"; }
            const arena = typeof a === "string" ? arenas.get(a) : undefined;
            invariant(arena, "cap of " + a);
            emit(K(arena.size)); return "u64";
          }
          case "get32": {
            // r006: four bytes as a u32, low byte first
            const reg = region(a, b);
            invariant(reg.type === "u8", "get32 field type");
            const at = yield* checkedIndexWalk(reg, c, 4);
            if (reg.stream) { emit(cellAddress(reg, X(at))); emit([0x35, 0, 0]); return "u32"; }
            for (let k = 0; k < 4; k++) {
              emit(cellAddress(reg, N.add(X(at), K(k))));
              emit([0x29, 3, ...cellOffset(reg), ...K(255), 0x83]);
              if (k) emit([...K(8 * k), 0x86, 0x84]);
            }
            return "u32";
          }
          case "fdiv": {
            invariant((yield a) === "f64" && (yield b) === "f64", "fdiv types");
            floatOp(0xa3, 2); return "f64";
          }
          case "udiv": case "urem": {
            const t = (yield a), u = (yield b);
            invariant(t === u && INT.has(t), op + " types");
            const divisor = temp(I64);
            emit(TEE(divisor));
            checkIf(EQZ([]), 6);
            emit([...X(divisor), op === "udiv" ? 0x80 : 0x82]);
            return t;
          }
          case "band": case "bor": case "bxor": {
            const t = (yield a), u = (yield b);
            invariant(t === u && ANYINT.has(t), op + " types");
            emit([{band: 0x83, bor: 0x84, bxor: 0x85}[op]]);
            return t;
          }
          case "shl": case "lshr": {
            const t = (yield a);
            invariant(op === "shl" ? ANYINT.has(t) : INT.has(t), op + " type " + t);
            invariant((yield b) === t, op + " count type");
            const count = temp(I64);
            emit(TEE(count));
            checkIf(N.geU([], K(WIDTH[t])), 7);
            emit([...X(count), op === "shl" ? 0x86 : 0x88]);
            if (op === "shl" && MASK[t]) emit([...K(MASK[t]), 0x83]);
            if (op === "shl" && t === "i32") emit(SX32);
            return t;
          }
          case "eq": case "lt": {
            const t = (yield a), u = (yield b);
            invariant(t === u && (op === "eq" || t !== "bool"), op + " types " + t + " " + u);
            emit(t === "f64" ? [op === "eq" ? 0x61 : 0x63, 0xad] : [op === "eq" ? 0x51 : SINT.has(t) ? 0x53 : 0x54, 0xad]);
            return "bool";
          }
          case "not": invariant((yield a) === "bool", "not type"); emit([0x50, 0xad]); return "bool";
          case "and": case "or": {
            invariant((yield a) === "bool" && (yield b) === "bool", op + " types");
            emit([op === "and" ? 0x83 : 0x84]);
            return "bool";
          }
          case "andthen": case "orelse": {
            invariant((yield a) === "bool", op + " type");
            emit([0xa7, 0x04, I64]);
            if (op === "andthen") { invariant((yield b) === "bool", op + " type"); emit([0x05, ...K(0)]); }
            else { emit([...K(1), 0x05]); invariant((yield b) === "bool", op + " type"); }
            emit([0x0b]);
            return "bool";
          }
          case "cast": {
            const from = (yield b);
            if (a === "f64") { invariant(from === "u64", "cast f64 from " + from); emit([0xbf]); return "f64"; }
            invariant(ANYINT.has(a), "cast to " + a);
            if (from === "f64") { invariant(a === "u64", "cast " + a + " from f64"); emit([0xbd]); return "u64"; }
            invariant(ANYINT.has(from), "cast from " + from);
            if (MASK[a] && (from === "u64" || SINT.has(from) || (from === "u32" && a === "u8"))) emit([...K(MASK[a]), 0x83]);
            if (a === "i32" && from !== "i32" && from !== "u8") emit(SX32);
            return a;
          }
          case "len": {
            invariant(!(typeof a === "string" && !inDefine && vars.has(a) && vars.get(a).region), "length of the region parameter " + a);
            const data = typeof a === "string" && a !== "input" && a !== "output" ? arenas.get(a) : undefined;
            if (data && data.data) { emit(K(data.size)); return "u64"; }
            invariant(a === "input", "length of " + a); emit(GG(G_INPUT)); return "u64";
          }
          case "host": return yield* hostWalk(e, false);
          case "get": {
            const reg = region(a, b);
            const at = yield* checkedIndexWalk(reg, c, false);
            emit(cellAddress(reg, X(at)));
            if (reg.stream) emit([0x31, 0, 0]);
            else emit([reg.type === "f64" ? 0x2b : 0x29, 3, ...cellOffset(reg)]);
            return reg.type;
          }
          case "geta": {
            // r009: one cell of a fixed array field
            invariant(e.length === 5, "parts of geta");
            const reg = region(a, b, true);
            const at = yield* checkedIndexWalk(reg, c, false);
            const sub = yield* subIndexWalk(reg, e[4]);
            emit(arrayCell(reg, at, sub));
            emit([reg.type === "f64" ? 0x2b : 0x29, 3, ...cellOffset(reg)]);
            return reg.type;
          }
          case "getword": {
            const reg = region(a, b);
            invariant(reg.type === "u8", "getword field type");
            const at = yield* checkedIndexWalk(reg, c, true);
            if (reg.stream) { emit(cellAddress(reg, X(at))); emit([0x29, 0, 0]); return "u64"; }
            for (let k = 0; k < 8; k++) {
              emit(cellAddress(reg, N.add(X(at), K(k))));
              emit([0x29, 3, ...cellOffset(reg), ...K(255), 0x83]);
              if (k) emit([...K(8 * k), 0x86, 0x84]);
            }
            return "u64";
          }
          case "call": {
            invariant(calls.has(a), "unknown call " + a);
            const sig = signature.get(a);
            const args = e.slice(2);
            invariant(args.length === sig.params.length, "argument count for " + a);
            for (let k = 0; k < args.length; k++) {
              // r009: a region argument is a name, not an expression
              if (typeof sig.params[k] !== "string") emit(regionArgument(args[k], sig.params[k], a, k));
              else { nextPart = k + 2; invariant((yield args[k]) === sig.params[k], "argument " + k + " of " + a); }
            }
            if (depthLimit) {
              // r009: one more call than (depth N) allows halts 32; the arguments are already evaluated
              checkIf([...GG(G_DEPTH), 0x41, ...sleb(depthLimit), 0x4f], HALT_DEPTH);
              emit([...GG(G_DEPTH), 0x41, 1, 0x6a, ...GS(G_DEPTH)]);
            }
            emit([0x10, ...uleb(nI + calls.get(a))]);
            if (depthLimit) emit([...GG(G_DEPTH), 0x41, 1, 0x6b, ...GS(G_DEPTH)]);
            return sig.returns;
          }
          case "fsqrt": case "ffloor": case "fceil": case "ftrunc": case "fround": case "fabs": case "fnegate": {
            invariant((yield a) === "f64", op + " type");
            const code = {fsqrt: 0x9f, ffloor: 0x9c, fceil: 0x9b, ftrunc: 0x9d, fround: 0x9e, fabs: 0x99, fnegate: 0x9a}[op];
            if (op === "fabs" || op === "fnegate") emit([code]);     // sign-bit operations: exact by the spec
            else floatOp(code, 1);
            return "f64";
          }
          case "itof": case "utof": {
            const t = (yield a);
            invariant(t === "u64" || (op === "itof" && SINT.has(t)), op + " type");
            emit([op === "itof" ? 0xb9 : 0xba]);
            return "f64";
          }
          case "ftoi": {
            invariant((yield a) === "f64", "ftoi type");
            const x = temp(F64);
            emit(SET(x, []));
            checkIf([...F.ge(X(x), Cn(-(2 ** 63))), ...F.lt(X(x), Cn(2 ** 63)), 0x71, 0x45], 5);
            emit([...X(x), 0xb0]);
            return "u64";
          }
          case "fsin": case "fcos":
            invariant((yield a) === "f64", op + " type");
            emit([...K(op === "fcos" ? 1 : 0), 0x10, ...uleb(libIndex.trig)]);
            return "f64";
          case "ffma":
            invariant((yield a) === "f64" && (yield b) === "f64" && (yield c) === "f64", "ffma types");
            emit([0x10, ...uleb(libIndex.fma)]);
            return "f64";
          default: refuse("expression " + op);
        }
      }

      const TICK = [...IF(EQZ(GG(G_FUEL)), [HALT(8)]), ...GG(G_FUEL), ...K(1), 0x7d, ...GS(G_FUEL)];

      // r004: (host NAME args...). One fuel a call: as an expression it ticks here, before its
      // arguments; as a statement the statement's own tick is that fuel. Returns the result type.
      function* hostWalk(e, asStatement) {
        const name = e[1];
        invariant(platform, "host under bounded_stream");
        const bind = typeof name === "string" ? binds.get(name) : undefined;
        invariant(bind, "host to undeclared " + name);
        if (asStatement) invariant(bind.returns === null, "host statement drops the result of " + name);
        else invariant(bind.returns !== null, "host expression without a result " + name);
        if (!asStatement) emit(TICK);
        const args = e.slice(2);
        invariant(args.length === bind.params.length, "host argument count for " + name);
        for (let k = 0; k < args.length; k++) { nextPart = k + 2; invariant((yield args[k]) === bind.params[k], "host argument " + k + " of " + name); }
        for (const arena of [...bind.reads, ...bind.writes])
          emit([0x41, ...sleb(arena.base), 0x41, ...sleb(arena.bytes)]);
        emit([0x10, ...uleb(bind.index)]);
        if (bind.returns === "f64") {
          // whatever NaN the platform hands over, the module sees the default NaN
          const r = temp(F64);
          emit([...TEE(r), ...X(r), 0x62, 0x04, F64, ...C(DEFAULT_NAN), 0x05, ...X(r), 0x0b]);
        }
        if (bind.writes.length === 1) {
          // the count of bytes written must fit the arena: halt 11, a platform contract breach
          // (r009: with two or more writes regions the result is not a count and is not checked)
          const count = temp(I64);
          emit(TEE(count));
          checkIf(N.gtU([], K(bind.writes[0].bytes)), 11);
          emit(X(count));
        }
        return bind.returns;
      }

      function* walkStatement(s) {
        invariant(Array.isArray(s), "statement");
        frames.push({form: s, n: 0});
        yield* walkStatementInner(s);
        frames.pop();
      }
      function* walkStatementInner(s) {
        const [op, a, b, c, d] = s;
        if (op === "for") {
          // r008: (for LIMIT VAR FROM TO BLOCK) is exactly an assign and a while
          // r009: the variable has any integer type T; the step is (add VAR (T 1))
          invariant(s.length === 6 && typeof b === "string" && vars.has(b) && ["u8", "u32", "u64", "i32", "i64"].includes(vars.get(b).type), "for variable");
          invariant(Array.isArray(s[5]) && s[5][0] === "block", "for block");
          // r009, the finer map: of the forms made here only FROM and TO have a place in the source
          const first = ["assign", b, c], test = ["lt", b, d], at = PARTS.get(s) || [];
          PARTS.set(first, [undefined, undefined, at[3]]);
          PARTS.set(test, [undefined, undefined, at[4]]);
          yield walkStatement(first);
          yield walkStatement(["while", a, test, [...s[5], ["assign", b, ["add", b, [vars.get(b).type, "1"]]]]]);
          return;
        }
        emit(TICK);
        switch (op) {
          case "assign": {
            invariant(vars.has(a) && !vars.get(a).region, "unknown destination " + a);
            const t = (yield b);
            invariant(t === vars.get(a).type, "assign type " + a);
            emit([0x21, ...uleb(vars.get(a).index)]);
            break;
          }
          case "put": {
            const reg = region(a, b);
            invariant(reg.name !== "input", "put into input");
            invariant(!reg.data, "put into data " + a);
            invariant(!reg.readonly, "put through the (bytes read) parameter " + a);
            const at = yield* checkedIndexWalk(reg, c, false);
            emit(cellAddress(reg, X(at)));
            invariant((yield d) === reg.type, "put value type");
            if (reg.stream) emit([0x3c, 0, 0]);
            else emit([reg.type === "f64" ? 0x39 : 0x37, 3, ...cellOffset(reg)]);
            break;
          }
          case "puta": {
            // r009: one cell of a fixed array field
            invariant(s.length === 6, "parts of puta");
            const reg = region(a, b, true);
            const at = yield* checkedIndexWalk(reg, c, false);
            const sub = yield* subIndexWalk(reg, d);
            emit(arrayCell(reg, at, sub));
            invariant((yield s[5]) === reg.type, "puta value type");
            emit([reg.type === "f64" ? 0x39 : 0x37, 3, ...cellOffset(reg)]);
            break;
          }
          case "copy": {
            // r009: a whole record (5 parts) or COUNT bytes (6 parts)
            invariant(s.length === 5 || s.length === 6, "parts of copy");
            const records = s.length === 5;
            const dst = wholeRegion(a, records, true), src = wholeRegion(c, records, false);
            if (records) invariant(sameFields(dst.fields, src.fields), "copy between records of different fields: " + a + " and " + c);
            invariant((yield b) === "u64", "copy index type");
            const di = temp(I64);
            emit(SET(di, []));
            invariant((yield d) === "u64", "copy index type");
            const si = temp(I64);
            emit(SET(si, []));
            if (records) {
              checkIf(N.geU(X(di), bound(dst)), 4);
              checkIf(N.geU(X(si), bound(src)), 4);
              if (dst.stride >> COPY_CHUNK_BITS) charge(K(dst.stride >> COPY_CHUNK_BITS));
              emit([...cellAddress(dst, X(di)), ...cellAddress(src, X(si)), 0x41, ...sleb(dst.stride), 0xfc, 0x0a, 0, 0]);
            } else {
              invariant((yield s[5]) === "u64", "copy count type");
              const n = temp(I64);
              emit(SET(n, []));
              for (const [reg, at] of [[dst, di], [src, si]]) {
                checkIf(N.gtU(X(n), bound(reg)), 4);
                checkIf(N.gtU(X(at), N.sub(bound(reg), X(n))), 4);
              }
              charge(N.shr(X(n), K(COPY_CHUNK_BITS)));
              emit([...cellAddress(dst, X(di)), ...cellAddress(src, X(si)), ...X(n), 0xa7, 0xfc, 0x0a, 0, 0]);
            }
            break;
          }
          case "putword": {
            const reg = region(a, b);
            invariant(!reg.data, "putword into data " + a);
            invariant(!reg.readonly, "putword through the (bytes read) parameter " + a);
            invariant(reg.name !== "input" && reg.type === "u8", "putword target");
            const at = yield* checkedIndexWalk(reg, c, true);
            if (reg.stream) {
              emit(cellAddress(reg, X(at)));
              invariant((yield d) === "u64", "putword value type");
              emit([0x37, 0, 0]);
            } else {
              const v = temp(I64);
              invariant((yield d) === "u64", "putword value type");
              emit(SET(v, []));
              for (let k = 0; k < 8; k++)
                emit([...cellAddress(reg, N.add(X(at), K(k))), ...N.and(N.shr(X(v), K(8 * k)), K(255)), 0x37, 3, ...cellOffset(reg)]);
            }
            break;
          }
          case "put32": {
            // r006: the four bytes of a u32, low byte first
            const reg = region(a, b);
            invariant(!reg.data, "put32 into data " + a);
            invariant(!reg.readonly, "put32 through the (bytes read) parameter " + a);
            invariant(reg.name !== "input" && reg.type === "u8", "put32 target");
            const at = yield* checkedIndexWalk(reg, c, 4);
            if (reg.stream) {
              emit(cellAddress(reg, X(at)));
              invariant((yield d) === "u32", "put32 value type");
              emit([0x3e, 0, 0]);
            } else {
              const v = temp(I64);
              invariant((yield d) === "u32", "put32 value type");
              emit(SET(v, []));
              for (let k = 0; k < 4; k++)
                emit([...cellAddress(reg, N.add(X(at), K(k))), ...N.and(N.shr(X(v), K(8 * k)), K(255)), 0x37, 3, ...cellOffset(reg)]);
            }
            break;
          }
          case "if":
            invariant((yield a) === "bool", "if condition type");
            emit([0xa7, 0x04, VOID]);
            yield walkStatements(b);
            emit([0x05]);
            yield walkStatements(c);
            emit([0x0b]);
            break;
          case "while": {
            const limit = BigInt(a);
            invariant(limit > 0n, "loop limit");
            const counter = temp(I64);
            emit(SET(counter, K(0)));
            emit([0x02, VOID, 0x03, VOID]);
            emit(TICK);
            invariant((yield b) === "bool", "while condition type");
            emit([0x50, 0x0d, 1]);
            checkIf(N.geU(X(counter), K(limit)), 9);
            emit(SET(counter, N.add(X(counter), K(1))));
            yield walkStatements(c);
            emit([0x0c, 0, 0x0b, 0x0b]);
            break;
          }
          case "return": invariant((yield a) === returnType, "return type in " + id); emit([0x0f]); break;
          case "host": yield* hostWalk(s, true); break;
          case "require": {
            invariant((yield a) === "bool", "require type");
            // r008: the code may be the name of a define that holds (u64 12..31)
            let codeText = b;
            if (typeof b === "string" && !/^[0-9]/.test(b)) {
              const held = defines.get(b);
              invariant(Array.isArray(held) && held[0] === "u64" && typeof held[1] === "string", "require code name " + b);
              codeText = held[1];
              invariant(Number(codeText) >= 12 && Number(codeText) <= 31, "require code " + b);
              (haltNames[Number(codeText)] ||= []).includes(b) || haltNames[Number(codeText)].push(b);
            }
            const code = b === undefined ? 10 : Number(codeText);
            invariant(Number.isInteger(code) && code >= 10 && code <= 255, "require code " + b);
            checkIf([0x50], code);
            break;
          }
          default: refuse("statement " + op);
        }
      }
      function* walkStatements(list) {
        invariant(Array.isArray(list) && list[0] === "block", "statement block");
        for (let k = 1; k < list.length; k++) {
          const s = list[k], from = code.length;
          yield walkStatement(s);
          if (SPANS.has(s)) marks.push([SPANS.get(s), from, code.length]);
        }
      }

      drive(walkStatements(block), walkExpr);
      return {locals: localTypes, code: [...code, 0x00], marks, fine, at: SPANS.get(arguments[0])};
    }

    const bodies = functions.map(bodyFor).concat(library);
    const types = functions.map(form => {
      const sig = signature.get(form[1]);
      return [0x60, ...vec(sig.params.flatMap(t => typeof t === "string" ? [[vt(t)]] : [[I64], [I32]])), 1, vt(sig.returns)];
    }).concat(library.map(fn => [0x60, ...vec(fn.params.map(t => [t])), 1, fn.result]));
    if (depthLimit) {
      // r009: the exported run: the count of active calls starts at 0, then the entry
      types.push([0x60, 0, 1, I64]);
      bodies.push({locals: [], code: [0x41, 0, ...GS(G_DEPTH), 0x10, ...uleb(nI + entry)]});
    }
    // r004: import types after the module's own, the data segments, the bindings section
    const bindList = [...binds.values()], dataList = [...arenas.values()].filter(arena => arena.data);
    const importTypes = bindList.map(b => [0x60,
      ...vec([...b.params.map(t => [vt(t)]), ...[...b.reads, ...b.writes].flatMap(() => [[I32], [I32]])]),
      ...(b.returns ? [1, vt(b.returns)] : [0])]);
    const arenaRef = arena => [...str(arena.name), ...uleb(arena.base), ...uleb(arena.bytes), ...uleb(arena.stride)];
    // r009: version 2 only when some bind has two or more regions in a list
    const listVersion = bindList.some(b => b.reads.length > 1 || b.writes.length > 1) ? 2 : 1;
    const bindingsPayload = [listVersion, platform ? 1 : 0,
      ...vec(bindList.map(b => [...str(b.name), b.class === "source" ? 1 : 0, ...vec(b.params.map(t => [vt(t)])),
        b.returns ? vt(b.returns) : VOID,
        ...(listVersion === 1 ? [b.reads.length | (b.writes.length << 1), ...b.reads.flatMap(arenaRef), ...b.writes.flatMap(arenaRef)]
                              : [...vec(b.reads.map(arenaRef)), ...vec(b.writes.map(arenaRef))])])),
      ...vec(dataList.map(d => [...str(d.name), ...uleb(d.base), ...uleb(d.size)]))];
    const encodeBody = ({locals, code}) => {
      const groups = [];
      for (const t of locals) {
        if (groups.length && groups.at(-1)[1] === t) groups.at(-1)[0]++;
        else groups.push([1, t]);
      }
      const content = [...vec(groups.map(([n, t]) => [...uleb(n), t])), ...code, 0x0b];
      return [...uleb(content.length), ...content];
    };
    const pages = Math.max(1, Math.ceil(cursor / 65536));
    const beforeCode = [
      ...MAGIC,
      ...section(1, vec(types.concat(importTypes))),
      ...(nI ? section(2, vec(bindList.map((b, j) =>
        [...str("mosaic_platform"), ...str(b.name), 0, ...uleb(bodies.length + j)]))) : []),
      ...section(3, vec(bodies.map((_, k) => uleb(k)))),
      ...section(5, [1, 1, ...uleb(pages), ...uleb(pages)]),
      ...section(6, [depthLimit ? 4 : 3, I64, 1, ...K(0), 0x0b, I64, 1, ...K(fuel), 0x0b, I32, 1, 0x41, 0, 0x0b,
                     ...(depthLimit ? [I32, 1, 0x41, 0, 0x0b] : [])]),
      ...section(7, vec([
        [...str("run"), 0, ...uleb(depthLimit ? nI + bodies.length - 1 : nI + entry)], [...str("memory"), 2, 0],
        [...str("inputLength"), 3, G_INPUT], [...str("fuel"), 3, G_FUEL], [...str("halt"), 3, G_HALT]])),
    ];
    // r007: the source map. One entry for each function and statement of the module: where its
    // form starts in the source text, and the bytes of the module that are its code.
    const encoded = bodies.map(encodeBody);
    const codeSection = section(10, vec(encoded));
    // r009: sourceMapFine is the same with one more entry for each expression (kind "expression")
    const sourceMap = [], sourceMapFine = [];
    let bodyAt = beforeCode.length + codeSection.length - encoded.reduce((n, e) => n + e.length, 0);
    bodies.forEach((body, k) => {
      if (body.marks) {
        const codeAt = bodyAt + encoded[k].length - 1 - body.code.length;
        sourceMap.push({kind: "fn", source: body.at, from: bodyAt, to: bodyAt + encoded[k].length});
        for (const [source, from, to] of body.marks) sourceMap.push({kind: "statement", source, from: codeAt + from, to: codeAt + to});
        for (const [source, from, to] of body.fine) sourceMapFine.push({kind: "expression", source, from: codeAt + from, to: codeAt + to});
      }
      bodyAt += encoded[k].length;
    });
    sourceMap.sort((x, y) => x.source - y.source);
    for (const entry of sourceMap) sourceMapFine.push({...entry});
    sourceMapFine.sort((x, y) => x.source - y.source);
    const bytes = new Uint8Array([
      ...beforeCode,
      ...codeSection,
      ...(dataList.length ? section(11, vec(dataList.map(d =>
        [0, 0x41, ...sleb(d.base), 0x0b, ...uleb(d.data.length), ...d.data]))) : []),
      ...(nI || dataList.length ? section(0, [...str("mosaic.bindings"), ...bindingsPayload]) : []),
    ]);
    const arenaInfo = arena => arena ? {name: arena.name, offset: arena.base, bytes: arena.bytes, stride: arena.stride} : null;
    return {bytes, sourceMap, sourceMapFine, haltNames, inputCap, outputCap, outputBase, arenaBase, fuel, depth: depthLimit, memoryBytes: cursor,
            functions: functions.length, library: Object.keys(libIndex), nan: nanMode,
            effects,
            bindings: bindList.map(b => ({name: b.name, class: b.class, params: b.params, returns: b.returns,
                                         reads: arenaInfo(b.reads[0]), writes: arenaInfo(b.writes[0]),
                                         // r009: every region of each list, in order (reads and writes are the first, or null)
                                         readsAll: b.reads.map(arenaInfo), writesAll: b.writes.map(arenaInfo)})),
            data: dataList.map(d => ({name: d.name, offset: d.base, length: d.size}))};
  }

  // One instance: memory (and arenas) persist from run to run, as the native cells do.
  // r004: a platform module needs its imports ({mosaic_platform: {...}}, see tools/make_bindings.mjs).
  function instantiate(compiled, imports) {
    const module = compiled.module || (compiled.module = new WebAssembly.Module(compiled.bytes));
    const x = new WebAssembly.Instance(module, imports).exports;
    const memory = () => new Uint8Array(x.memory.buffer);
    return {
      exports: x,
      memory,
      // input bytes already written by the caller at 0..length: returns {result, used}. result is
      // the entry's result (the output length) or, below zero, minus the halt code. r009: as a
      // native program exits, -11 when the entry returns more than (output N), and -2 with
      // nothing run when length is more than (input N).
      runLength(length) {
        invariant(Number.isInteger(length) && length >= 0, "input length");
        if (length > compiled.inputCap) return {result: -2n, used: 0n};
        x.inputLength.value = BigInt(length);
        x.fuel.value = compiled.fuel;
        x.halt.value = 0;
        let result;
        try {
          result = BigInt.asUintN(64, x.run());
          if (result > BigInt(compiled.outputCap)) result = -11n;
        } catch (error) {
          if (!x.halt.value) throw error;
          result = -BigInt(x.halt.value);
        }
        return {result, used: compiled.fuel - x.fuel.value};
      },
      run(input) {
        // r009: too long an input is not written: the instance's memory stays as it was
        if (input.length <= compiled.inputCap) memory().set(input, 0);
        const {result, used} = this.runLength(input.length);
        if (result < 0n) return {halt: Number(-result), output: new Uint8Array(0), used};
        const out = memory().slice(compiled.outputBase, compiled.outputBase + Number(result));
        return {halt: 0, output: out, used};
      },
    };
  }

  return {VERSION, compile, instantiate, decimalBits};
})();

if (typeof module !== "undefined") module.exports = Sh2WasmF64;
