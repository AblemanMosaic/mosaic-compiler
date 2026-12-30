/* mosaic-loader: see mosaic-loader.h. C11, Linux (x86-64) and Windows (x64). */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifdef _WIN32
#include <windows.h>
#else
#include <sys/mman.h>
#endif
#include "mosaic-loader.h"
#include "mosaic-bridge-bytes.h"

typedef uint64_t (*mosaic_bridge_function)(void *, uint64_t *, uint64_t, uint64_t *);

static int fail(mosaic_program *p, const char *what) {
    snprintf(p->error, sizeof p->error, "mosaic-loader: %s", what);
    return 1;
}
static uint64_t u64_at(const unsigned char *b) { uint64_t v; memcpy(&v, b, 8); return v; }
static uint32_t u32_at(const unsigned char *b) { uint32_t v; memcpy(&v, b, 4); return v; }
static uint16_t u16_at(const unsigned char *b) { uint16_t v; memcpy(&v, b, 2); return v; }
static void put32(unsigned char *b, uint32_t v) { memcpy(b, &v, 4); }

/* ---- executable memory ---- */
static unsigned char *map_writable(size_t bytes) {
#ifdef _WIN32
    return VirtualAlloc(0, bytes, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
#else
    void *at = mmap(0, bytes, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
    return at == MAP_FAILED ? 0 : at;
#endif
}
static int make_executable(unsigned char *at, size_t bytes) {
#ifdef _WIN32
    DWORD was;
    if (!VirtualProtect(at, bytes, PAGE_EXECUTE_READ, &was)) return 1;
    FlushInstructionCache(GetCurrentProcess(), at, bytes);
    return 0;
#else
    return mprotect(at, bytes, PROT_READ | PROT_EXEC);
#endif
}
static void unmap(unsigned char *at, size_t bytes) {
#ifdef _WIN32
    (void)bytes;
    VirtualFree(at, 0, MEM_RELEASE);
#else
    munmap(at, bytes);
#endif
}

/* ---- the binding list (the layout of the wasm section mosaic.bindings, version 1 or 2) ---- */
typedef struct { const unsigned char *b; size_t at, end; int bad; } Reader;
static unsigned r_u8(Reader *r) { if (r->at >= r->end) { r->bad = 1; return 0; } return r->b[r->at++]; }
static uint64_t r_uleb(Reader *r) {
    uint64_t v = 0;
    for (int shift = 0; shift < 35; shift += 7) {
        unsigned c = r_u8(r);
        v |= (uint64_t)(c & 127) << shift;
        if (!(c & 128)) return v;
    }
    r->bad = 1;
    return 0;
}
static void r_skip_name(Reader *r) { uint64_t n = r_uleb(r); if (n > r->end - r->at) r->bad = 1; else r->at += (size_t)n; }
static void r_skip_arena(Reader *r) { r_skip_name(r); r_uleb(r); r_uleb(r); r_uleb(r); }

/* data, data_count: the offset of each data form's first byte from the first constant byte (r010) */
static int read_list(mosaic_program *p, const unsigned char *list, size_t size, uint64_t **data, size_t *data_count) {
    Reader r = {list, 0, size, 0};
    char *to;
    p->list_version = (int)r_u8(&r);
    if (p->list_version != 1 && p->list_version != 2) return fail(p, "unknown binding list version");
    r_u8(&r);
    uint64_t count = r_uleb(&r);
    if (r.bad || count > MOSAIC_MAX_BINDINGS) return fail(p, "too many bindings");
    to = p->names = malloc(size + count + 1);
    if (!to) return fail(p, "out of memory");
    for (uint64_t k = 0; k < count; ++k) {
        uint64_t n = r_uleb(&r);
        if (r.bad || n > r.end - r.at) return fail(p, "binding list is truncated");
        memcpy(to, list + r.at, (size_t)n);
        to[n] = 0;
        p->binding_name[k] = to;
        to += n + 1;
        r.at += (size_t)n;
        r_u8(&r);                                           /* class */
        for (uint64_t i = r_uleb(&r); i > 0 && !r.bad; --i) r_u8(&r);      /* parameter types */
        r_u8(&r);                                           /* result */
        if (p->list_version == 1) {
            unsigned flags = r_u8(&r);
            if (flags & 1) r_skip_arena(&r);
            if (flags & 2) r_skip_arena(&r);
        } else {
            for (int list_k = 0; list_k < 2; ++list_k)
                for (uint64_t i = r_uleb(&r); i > 0 && !r.bad; --i) r_skip_arena(&r);
        }
        if (r.bad) return fail(p, "binding list is truncated");
    }
    p->binding_count = (int)count;
    count = r_uleb(&r);                                     /* r010: the data forms */
    if (r.bad || count > size) return fail(p, "binding list is truncated");
    *data = malloc((size_t)count * 8 + 8);
    if (!*data) return fail(p, "out of memory");
    for (uint64_t k = 0; k < count; ++k) { r_skip_name(&r); (*data)[k] = r_uleb(&r); r_uleb(&r); }
    *data_count = (size_t)count;
    if (r.bad || r.at != r.end) return fail(p, "the binding list differs");
    return 0;
}

/* ---- the body, instruction by instruction (r010) ----
   Before any byte runs, the code from the first function to the end of the code (the start of the
   constant bytes, or of the file) is read as x86-64 instructions, one after another from its first
   byte, and refused unless every one is of the forms the compiler emits for a body (decode below:
   a table of opcodes, each with the operand forms and register fields it may have) and:
     - the instructions follow one another without a gap up to the end of the code, and the last
       one is a ret or a jmp, so nothing runs on into the constant bytes;
     - a jump (jmp, jcc) lands on the first byte of an instruction of the body, or on the first
       byte of a halt exit 1 to 31 (32 with (depth N)): exit 0 is the start-up code's own;
     - a direct call lands on the first byte of a function of the body: an instruction start that
       is the prologue push %rbp; mov %rsp,%rbp. The entry function is one;
     - the one indirect transfer is the host call, call *%r11, and only after the sequence the
       compiler writes for it: r11 loaded from the host table's cell, tested (je to halt exit 11),
       loaded from the table at 8 times a binding index below the number of bindings, tested again,
       then instructions that neither name r11 nor branch, then the call; no jump lands inside the
       sequence. No other instruction names r11;
     - a rip-relative operand is only a lea of the first byte of a data form's constant bytes.
   Outside the table are, among others: syscall, sysenter, int, int3, int1, hlt, ud2, in, out,
   iret, far calls and jumps, any other indirect call or jump, enter and leave, segment, lock and
   address-size prefixes, x87, and every privileged instruction.
   What it does not check: where a computed address points. A load or store through a register
   (the compiler's index checks come before them) or a stack slot is not followed to its value, so
   a body written by hand within these forms could still write outside its cells or over a return
   address. The check closes the code that is run against instructions and branches that are not
   the compiler's, as mosaic_body_projector.py does for a Windows body; it is not a proof that the
   code stays inside its memory. */
enum { K_PLAIN, K_JMP, K_JCC, K_CALL, K_RET, K_HOSTCALL };
typedef struct {
    size_t len;
    int kind;
    int r11;                        /* names r11 */
    int rip;                        /* has a rip-relative operand */
    int lea;                        /* is a lea */
    int64_t target;                 /* of a branch or of the rip-relative operand, as a text offset */
} Insn;

/* The ModRM byte and what follows it up to the immediate. Returns 0 when the form is refused. */
static int operand(const unsigned char *t, size_t *i, size_t end, unsigned rex, Insn *x, unsigned *mod, unsigned *reg) {
    unsigned m, rm;
    int32_t disp;
    if (*i >= end) return 0;
    m = t[(*i)++];
    *mod = m >> 6; *reg = (m >> 3) & 7; rm = m & 7;
    if ((*reg | (rex & 4 ? 8 : 0)) == 11) x->r11 = 1;
    if (*mod == 3) { if ((rm | (rex & 1 ? 8 : 0)) == 11) x->r11 = 1; return 1; }
    if (rm == 4) {                                              /* SIB */
        unsigned sib, base, index;
        if (*i >= end) return 0;
        sib = t[(*i)++]; base = sib & 7; index = ((sib >> 3) & 7) | (rex & 2 ? 8 : 0);
        if (index == 11) x->r11 = 1;
        if (*mod == 0 && base == 5) return 0;                   /* an absolute address */
        if ((base | (rex & 1 ? 8 : 0)) == 11) x->r11 = 1;
    } else if (*mod == 0 && rm == 5) {                          /* rip-relative */
        if (*i + 4 > end) return 0;
        memcpy(&disp, t + *i, 4);
        *i += 4;
        x->rip = 1;
        x->target = disp;                                       /* made absolute when the length is known */
        return 1;
    } else if ((rm | (rex & 1 ? 8 : 0)) == 11) x->r11 = 1;
    if (*mod == 1) { if (*i + 1 > end) return 0; *i += 1; }
    if (*mod == 2) { if (*i + 4 > end) return 0; *i += 4; }
    return 1;
}

/* One instruction at t[at]. Returns its length, 0 when it is not of the compiler's forms. */
static size_t decode(const unsigned char *t, size_t at, size_t end, Insn *x) {
    size_t i = at, imm = 0;
    unsigned prefix = 0, rex = 0, op, mod = 0, reg = 0;
    int rel = 0;                                                /* bytes of a relative branch target */
    memset(x, 0, sizeof *x);
    if (i >= end) return 0;
    if (t[i] == 0xC4) {                                         /* VEX: vfmadd231sd xmm, xmm, xmm only */
        if (i + 5 > end || t[i + 1] != 0xE2 || (t[i + 2] & 0x87) != 0x81 || t[i + 3] != 0xB9 || t[i + 4] < 0xC0) return 0;
        x->len = 5;
        return 5;
    }
    if (t[i] == 0x66 || t[i] == 0xF2 || t[i] == 0xF3) prefix = t[i++];
    if (i < end && (t[i] & 0xF0) == 0x40) rex = t[i++];
    if (i >= end) return 0;
    op = t[i++];
#define MODRM() do { if (!operand(t, &i, end, rex, x, &mod, &reg)) return 0; } while (0)
    if (op == 0x0F) {
        if (i >= end) return 0;
        op = 0x100 | t[i++];
        if (prefix == 0) {
            if (op >= 0x180 && op <= 0x18F) { x->kind = K_JCC; rel = 4; }
            else if (op >= 0x190 && op <= 0x19F) { MODRM(); if (reg) return 0; }        /* setcc */
            else if (op == 0x1AF || op == 0x1B6) MODRM();                               /* imul, movzx r, r/m8 */
            else if (op == 0x1BA) { MODRM(); if (reg < 6) return 0; imm = 1; }          /* btr, btc */
            else if (op == 0x1AE) { MODRM(); if (mod == 3 || (reg != 2 && reg != 3)) return 0; }   /* ldmxcsr, stmxcsr */
            else return 0;
        } else if (prefix == 0xF2) {                            /* movsd, sqrtsd, addsd, mulsd, subsd, divsd, cvtsi2sd, cvttsd2si */
            if (op != 0x110 && op != 0x151 && op != 0x158 && op != 0x159 && op != 0x15C && op != 0x15E && op != 0x12A && op != 0x12C) return 0;
            MODRM();
            if (mod != 3) return 0;
        } else if (prefix == 0x66) {                            /* movq, ucomisd, xorpd, roundsd */
            if (op == 0x13A) {
                if (i >= end || t[i++] != 0x0B) return 0;
                MODRM(); imm = 1;
            } else if (op == 0x16E || op == 0x17E || op == 0x12E || op == 0x157) MODRM();
            else return 0;
            if (mod != 3) return 0;
        } else return 0;
    } else if (prefix == 0xF3) {
        if (op != 0xA5 || rex != 0x48) return 0;                                         /* rep movsq */
    } else if (prefix) {
        return 0;
    } else switch (op) {
        case 0x01: case 0x03: case 0x09: case 0x0B: case 0x20: case 0x21: case 0x29: case 0x31:
        case 0x39: case 0x3B: case 0x63: case 0x85: case 0x88: case 0x89: case 0x8B:
            MODRM(); break;                                     /* add or and sub xor cmp movsxd test mov */
        case 0x8D: MODRM(); if (mod == 3) return 0; x->lea = 1; break;
        case 0x69: MODRM(); imm = 4; break;                     /* imul r, r/m, imm32 */
        case 0x2D: case 0x3D: imm = 4; break;                   /* sub, cmp rax, imm32 */
        case 0x50: case 0x55: case 0x58: case 0x59: case 0x5A: case 0x5D: case 0x5E: case 0x5F:
            if (((op & 7) | (rex & 1 ? 8 : 0)) == 11) x->r11 = 1;
            break;                                              /* push rax, rbp; pop rax, rcx, rdx, rbp, rsi, rdi (r8 ... with REX.B) */
        case 0x81: MODRM(); if (reg == 2 || reg == 3) return 0; imm = 4; break;
        case 0x83: MODRM(); if (reg == 2 || reg == 3) return 0; imm = 1; break;
        case 0x99: break;                                       /* cqo */
        case 0xA8: imm = 1; break;                              /* test al, imm8 */
        case 0xB8: case 0xB9: case 0xBA: case 0xBF:
            if (((op & 7) | (rex & 1 ? 8 : 0)) == 11) x->r11 = 1;
            imm = rex & 8 ? 8 : 4; break;                       /* mov r, imm */
        case 0xC1: MODRM(); if (reg != 4 && reg != 5 && reg != 7) return 0; imm = 1; break;
        case 0xD1: case 0xD3: MODRM(); if (reg != 4 && reg != 5 && reg != 7) return 0; break;
        case 0xC3: x->kind = K_RET; break;
        case 0xE8: x->kind = K_CALL; rel = 4; break;
        case 0xE9: x->kind = K_JMP; rel = 4; break;
        case 0xF6: MODRM(); if (reg != 0) return 0; imm = 1; break;    /* test r/m8, imm8 */
        case 0xF7: MODRM(); if (reg < 3) return 0; break;       /* neg mul imul div idiv */
        case 0xFF:
            if (rex == 0x41 && i < end && t[i] == 0xD3) { ++i; x->kind = K_HOSTCALL; x->r11 = 1; break; }
            MODRM(); if (reg > 1) return 0; break;              /* inc, dec */
        default:
            if (op >= 0x70 && op <= 0x7F) { x->kind = K_JCC; rel = 1; break; }
            return 0;
    }
#undef MODRM
    if (rel) {
        int32_t d;
        if (i + (size_t)rel > end) return 0;
        if (rel == 1) d = (int8_t)t[i]; else memcpy(&d, t + i, 4);
        i += (size_t)rel;
        x->target = (int64_t)i + d;
    }
    if (i + imm > end) return 0;
    i += imm;
    if (x->rip) x->target += (int64_t)i;
    x->len = i - at;
    return x->len;
}

size_t mosaic_decode_extent(const unsigned char *code, size_t from, size_t to) {
    Insn x;
    while (from < to && decode(code, from, to, &x)) from += x.len;
    return from;
}

static const unsigned char PROLOGUE[4] = {0x55, 0x48, 0x89, 0xE5};
static const unsigned char TEST_R11[3] = {0x4D, 0x85, 0xDB};

typedef struct {
    const unsigned char *text;
    size_t body, end;                                           /* the code checked: text[body, end) */
    size_t first, stub, stubs;                                  /* the halt exits */
    size_t entry;                                               /* the entry function */
    int64_t host_cell;                                          /* or MOSAIC_NO_CELL */
    int bindings;
    const uint64_t *data;                                       /* text offsets of the data forms' first bytes */
    size_t data_count;
} Body;

static int refuse(mosaic_program *p, size_t at, const char *what) {
    snprintf(p->error, sizeof p->error, "mosaic-loader: the body is refused at byte 0x%zx of the code: %s", at, what);
    return 1;
}
static int is_exit(const Body *b, int64_t target, uint64_t code) {
    return target == (int64_t)(b->first + code * b->stub);
}

static int verify_body(mosaic_program *p, const Body *b) {
    size_t n = b->end - b->body, at, last = 0, load = 0;
    unsigned char *mark = calloc(n + 1, 1);                     /* 1: an instruction starts here; 2: inside a host call sequence */
    int step = 0, result = 1;
    Insn x;
    if (!mark) return fail(p, "out of memory");
    /* pass 1: every instruction, in order; the host call sequences */
    for (at = b->body; at < b->end; at += x.len) {
        const unsigned char *s = b->text + at;
        if (!decode(b->text, at, b->end, &x)) { refuse(p, at, "an instruction the compiler does not emit"); goto out; }
        mark[at - b->body] |= 1;
        last = at;
        if (step == 0 && b->host_cell != MOSAIC_NO_CELL && x.len == 8 && !memcmp(s, "\x4d\x8b\x9c\x24", 4) && u32_at(s + 4) == (uint64_t)b->host_cell * 8) {
            step = 1; load = at; continue;                      /* mov host_cell*8(%r12),%r11 */
        }
        if (step == 1 || step == 4) {
            if (x.len != 3 || memcmp(s, TEST_R11, 3)) { refuse(p, at, "the host call sequence differs"); goto out; }
            ++step; continue;
        }
        if (step == 2 || step == 5) {
            if (x.kind != K_JCC || x.len != 6 || s[1] != 0x84 || !is_exit(b, x.target, 11)) { refuse(p, at, "the host call sequence differs"); goto out; }
            ++step; continue;
        }
        if (step == 3) {                                        /* mov 8*k(%r11),%r11 */
            if (x.len != 7 || memcmp(s, "\x4d\x8b\x9b", 3) || u32_at(s + 3) % 8 || u32_at(s + 3) / 8 >= (uint32_t)b->bindings) {
                refuse(p, at, "the host call sequence differs (binding index)"); goto out;
            }
            ++step; continue;
        }
        if (step == 6) {
            if (x.kind == K_HOSTCALL) { for (size_t k = load + 1; k <= at; ++k) mark[k - b->body] |= 2; step = 0; continue; }
            if (x.r11 || x.kind != K_PLAIN) { refuse(p, at, "r11 named, or a branch, inside a host call sequence"); goto out; }
            continue;
        }
        if (x.r11) { refuse(p, at, x.kind == K_HOSTCALL ? "a host call without its sequence" : "r11 named outside a host call sequence"); goto out; }
    }
    if (at != b->end || step != 0) { refuse(p, at, "the code does not end with a whole instruction"); goto out; }
    if (n == 0 || !(mark[b->entry - b->body] & 1) || memcmp(b->text + b->entry, PROLOGUE, 4)) { refuse(p, b->entry, "the entry function is not a function of the body"); goto out; }
    /* pass 2: where each branch lands, what each rip-relative operand reaches */
    for (at = b->body; at < b->end; at += x.len) {
        decode(b->text, at, b->end, &x);
        if (x.kind == K_JMP || x.kind == K_JCC || x.kind == K_CALL) {
            int64_t t = x.target;
            int inside = t >= (int64_t)b->body && t < (int64_t)b->end;
            if (inside && !(mark[t - (int64_t)b->body] & 1)) { refuse(p, at, "a branch lands inside an instruction"); goto out; }
            if (inside && (mark[t - (int64_t)b->body] & 2)) { refuse(p, at, "a branch lands inside a host call sequence"); goto out; }
            if (x.kind == K_CALL) {
                if (!inside || memcmp(b->text + t, PROLOGUE, 4)) { refuse(p, at, "a call that does not land on a function of the body"); goto out; }
            } else if (!inside) {
                int exit = 0;
                for (uint64_t code = 1; code < b->stubs && !exit; ++code) exit = is_exit(b, t, code);
                if (!exit) { refuse(p, at, "a jump that leaves the body"); goto out; }
            }
        }
        if (x.rip) {
            int found = 0;
            for (size_t k = 0; k < b->data_count && !found; ++k) found = x.target == (int64_t)b->data[k];
            if (!x.lea || !found) { refuse(p, at, "a rip-relative operand that is not a lea of constant bytes"); goto out; }
        }
    }
    decode(b->text, last, b->end, &x);
    if (x.kind != K_RET && x.kind != K_JMP) { refuse(p, last, "the code may run on past its end"); goto out; }
    result = 0;
out:
    free(mark);
    return result;
}

/* ---- the program file ---- */
static const unsigned char STUB_HEAD[2] = {0x48, 0xBF};     /* movabs $code,%rdi */
static const unsigned char STUB_EXIT[10] = {0x48, 0xB8, 60, 0, 0, 0, 0, 0, 0, 0};   /* movabs $60,%rax */

int mosaic_load(mosaic_program *p, const char *path) {
    unsigned char *raw = 0;
    const unsigned char *text;
    size_t size, text_bytes, start, stub, stubs, first, at, entry_call = 0, main_at;
    size_t call_at, startup, startup_at = 0, code_end;          /* r010: where the call of the entry function and the first function are, after the halt exits */
    uint64_t *data = 0;
    size_t data_count = 0;
    int result = 1;
    FILE *f;

    memset(p, 0, sizeof *p);
    p->host_cell = p->depth_cell = MOSAIC_NO_CELL;
    f = fopen(path, "rb");
    if (!f) return fail(p, "cannot open the program file");
    if (fseek(f, 0, SEEK_END) || ftell(f) < 0x1000) { fclose(f); return fail(p, "the program file is too short"); }
    size = (size_t)ftell(f);
    rewind(f);
    raw = malloc(size);
    if (!raw || fread(raw, 1, size, f) != size) { fclose(f); free(raw); return fail(p, "cannot read the program file"); }
    fclose(f);

    /* the code, and where the program starts in it */
#ifdef _WIN32
    {
        size_t pe = u32_at(raw + 0x3C), sections;
        if (memcmp(raw, "MZ", 2) || pe + 24 + 240 + 80 > size || memcmp(raw + pe, "PE\0\0\x64\x86\x02\0", 8)) {
            fail(p, "not a Windows program of the Mosaic compiler"); goto out;
        }
        sections = pe + 24 + u16_at(raw + pe + 20) + 40;        /* the second section: .text */
        if (sections + 40 > size || memcmp(raw + sections, ".text\0\0\0", 8)) { fail(p, "no .text section"); goto out; }
        text_bytes = u32_at(raw + sections + 8);
        at = u32_at(raw + sections + 20);
        start = u32_at(raw + pe + 24 + 16) - (size_t)u32_at(raw + sections + 12);
        if (at > size || text_bytes > size - at || start >= text_bytes) { fail(p, "the .text section differs"); goto out; }
        text = raw + at;
        stub = 27;                                              /* ... call the dispatcher; ud2 */
        call_at = 217; startup = 382;
    }
#else
    {
        uint64_t offset, address, file_bytes, entry;
        if (memcmp(raw, "\x7f" "ELF\x02\x01\x01", 7) || u16_at(raw + 18) != 62 || u64_at(raw + 32) != 64) {
            fail(p, "not a Linux program of the Mosaic compiler"); goto out;
        }
        offset = u64_at(raw + 72); address = u64_at(raw + 80); file_bytes = u64_at(raw + 96); entry = u64_at(raw + 24);
        if (offset != 0 || file_bytes != size || address > UINT64_MAX - 0x1000 ||
            entry < address + 0x1000 || entry - address >= size) {
            fail(p, "the program header differs"); goto out;
        }
        text = raw + 0x1000;
        text_bytes = size - 0x1000;
        start = (size_t)(entry - address) - 0x1000;
        stub = 24;                                              /* ... syscall; ud2 */
        call_at = 214; startup = 376;
    }
#endif

    /* jmp over the halt exits: 32 of them, 33 with (depth N), each ending the process with its code */
    if (text_bytes < start + 5 + 33 * stub + 64 || text[start] != 0xE9) { fail(p, "the start-up code differs"); goto out; }
    first = start + 5;
    at = first + u32_at(text + start + 1);
    stubs = (at - first) / stub;
    if (at >= text_bytes || (at - first) % stub || (stubs != 32 && stubs != 33)) { fail(p, "the halt exits differ"); goto out; }
    for (size_t k = 0; k < stubs; ++k) {
        const unsigned char *s = text + first + k * stub;
        if (memcmp(s, STUB_HEAD, 2) || u64_at(s + 2) != k || memcmp(s + 10, STUB_EXIT, 10) || memcmp(s + stub - 2, "\x0f\x0b", 2)) {
            fail(p, "a halt exit differs"); goto out;
        }
    }
    /* from there to the call of the entry function:
         movabs $cells,%rcx; cld; rep stos                      the cells, set to 0
         movabs $fuel,%r14; call entry; cmp $output,%rax        the run
         ... mov input*8(%rax),%rdx                             the output's first cell */
    for (size_t k = at; k + 62 < text_bytes && !entry_call; ++k) {
        if (!p->cell_count && text[k] == 0x48 && text[k + 1] == 0xB9 && !memcmp(text + k + 10, "\xfc\xf3\x48\xab", 4))
            p->cell_count = u64_at(text + k + 2);
        if (text[k] == 0x49 && text[k + 1] == 0xBE && text[k + 10] == 0xE8 && !memcmp(text + k + 15, "\x48\x81\xf8", 3))
            entry_call = k;
    }
    if (!entry_call || !p->cell_count || p->cell_count > 0x7FFFFFF) { fail(p, "the start-up code differs (no call of the entry function)"); goto out; }
    if (stub == 27 && entry_call == at + call_at + 19 && text_bytes >= at + 55 &&
        text[at + 45] == 0x48 && text[at + 46] == 0xB8 && u64_at(text + at + 47) == 9) {
        /* The compiler's large-arena allocation wrapper is 19 bytes longer. */
        call_at += 19;
        startup += 19;
    }
    if (stub == 24 && entry_call == at + call_at + 16 && text_bytes >= at + 57 &&
        text[at + 45] == 0x48 && text[at + 46] == 0xB8 && u64_at(text + at + 47) == 9 &&
        text[at + 55] == 0x0F && text[at + 56] == 0x05) {
        /* The Linux large-arena mmap wrapper is 16 bytes longer. */
        call_at += 16;
        startup += 16;
    }
    if (entry_call != at + call_at || text_bytes < at + startup + 4 || memcmp(text + at + startup, PROLOGUE, 4)) {
        fail(p, "the start-up code differs (its length)"); goto out;
    }
    startup_at = at;
    p->fuel = u64_at(text + entry_call + 2);
    {
        int32_t distance = (int32_t)u32_at(text + entry_call + 11);
        size_t base = entry_call + 15;
        if (distance <= 0 || base > text_bytes ||
            (size_t)distance > text_bytes - base ||
            text_bytes - base - (size_t)distance < 4) {
            fail(p, "the entry function is not where the start-up code says"); goto out;
        }
        main_at = base + (size_t)distance;
    }
    p->output_cells = u32_at(text + entry_call + 18);
    at = entry_call + 15 + 0x28;
    if (memcmp(text + at, "\x48\x8b\x90", 3) || u32_at(text + at + 3) % 8) { fail(p, "the start-up code differs (output)"); goto out; }
    p->input_cells = u32_at(text + at + 3) / 8;
    if (main_at <= entry_call || main_at + 4 > text_bytes || memcmp(text + main_at, "\x55\x48\x89\xe5", 4)) {
        fail(p, "the entry function is not where the start-up code says"); goto out;
    }
    if (p->input_cells + p->output_cells > p->cell_count) { fail(p, "the extents differ"); goto out; }

    /* the tail of a program with data or bind forms: six u64, the last the mark MOSAICN1 */
    code_end = text_bytes;
    if (!memcmp(text + text_bytes - 8, "MOSAICN1", 8)) {
        const unsigned char *tail = text + text_bytes - 48;
        uint64_t data_at = u64_at(tail), list_at = u64_at(tail + 8), list_bytes = u64_at(tail + 16);
        uint64_t host = u64_at(tail + 24), cells = u64_at(tail + 32);
        size_t payload_end = text_bytes - 48;
        if (data_at > payload_end || list_at > payload_end || data_at > list_at ||
            list_bytes != payload_end - (size_t)list_at || data_at <= main_at ||
            cells != p->cell_count) {
            fail(p, "the program's tail differs"); goto out;
        }
        if (read_list(p, text + (size_t)list_at, (size_t)list_bytes, &data, &data_count)) goto out;
        for (size_t k = 0; k < data_count; ++k) {
            if (data[k] >= list_at - data_at) { fail(p, "the binding list differs (a data form)"); goto out; }
            data[k] += data_at;
        }
        code_end = (size_t)data_at;
        if ((host == UINT64_MAX) != (p->binding_count == 0) || (p->binding_count && host >= cells)) {
            fail(p, "the host table's cell differs"); goto out;
        }
        if (p->binding_count) p->host_cell = (int64_t)host;
    }
    /* (depth N): one more cell, the last, and one more halt exit */
    if (stubs == 33) p->depth_cell = (int64_t)p->cell_count - 1;

    /* r010: the body, before any of it runs */
    {
        Body b = {text, startup_at + startup, code_end, first, stub, stubs, main_at, p->host_cell, p->binding_count, data, data_count};
        if (b.body >= b.end || verify_body(p, &b)) goto out;
    }

    /* the image: the code with its halt exits changed, then the entry sequence */
    if (text_bytes > SIZE_MAX - 4095 - 32 - sizeof MOSAIC_BRIDGE_BYTES) {
        fail(p, "the code is too large"); goto out;
    }
    p->entry = (text_bytes + 15) & ~(size_t)15;
    p->image_bytes = (p->entry + 32 + sizeof MOSAIC_BRIDGE_BYTES + 4095) & ~(size_t)4095;
    p->image = map_writable(p->image_bytes);
    if (!p->image) { fail(p, "no memory for the code"); goto out; }
    memcpy(p->image, text, text_bytes);
    /* r010: the start-up code is not run here; int3 in its place (the halt exits are changed below) */
    memset(p->image, 0xCC, first);
    memset(p->image + startup_at, 0xCC, startup);
    {
        uint32_t slot = (uint32_t)(p->cell_count * 8);          /* cell_count: stack pointer; + 1: halt code */
        unsigned char *e = p->image + p->entry;
        for (size_t k = 0; k < stubs; ++k) {
            unsigned char *s = p->image + first + k * stub;
            memcpy(s, "\x49\xc7\x84\x24", 4); put32(s + 4, slot + 8); put32(s + 8, (uint32_t)k);    /* movq $k,slot+8(%r12) */
            memcpy(s + 12, "\x49\x8b\xa4\x24", 4); put32(s + 16, slot);                             /* mov slot(%r12),%rsp */
            s[20] = 0xC3;                                                                           /* ret: into the entry sequence */
        }
        memcpy(p->image + first, "\x0f\x0b", 2);                /* exit 0 is the start-up code's own: never reached */
        memcpy(e, "\x55\x48\x8d\x44\x24\xf8\x49\x89\x84\x24", 10);   /* push %rbp; lea -8(%rsp),%rax; mov %rax,slot(%r12) */
        put32(e + 10, slot);
        e[14] = 0xE8; put32(e + 15, (uint32_t)(main_at - (p->entry + 19)));     /* call entry */
        e[19] = 0x5D; e[20] = 0xC3;                              /* pop %rbp; ret */
    }
    memcpy(p->image + p->entry + 32, MOSAIC_BRIDGE_BYTES, sizeof MOSAIC_BRIDGE_BYTES);
    if (make_executable(p->image, p->image_bytes)) { fail(p, "the code could not be made executable"); goto out; }
    p->cells = calloc((size_t)p->cell_count + 2, 8);
    if (!p->cells) { fail(p, "no memory for the cells"); goto out; }
    result = 0;
out:
    free(raw);
    free(data);
    if (result) { char keep[sizeof p->error]; memcpy(keep, p->error, sizeof keep); mosaic_unload(p); memcpy(p->error, keep, sizeof keep); }
    return result;
}

int mosaic_bind(mosaic_program *p, const char *name, mosaic_host_function function) {
    for (int k = 0; k < p->binding_count; ++k)
        if (!strcmp(p->binding_name[k], name)) { p->table[k] = function; return k; }
    snprintf(p->error, sizeof p->error, "mosaic-loader: the module has no binding %.100s", name);
    return -1;
}

int mosaic_run(mosaic_program *p, const unsigned char *input, uint64_t input_length,
               unsigned char *output, mosaic_result *result) {
    uint64_t fuel = p->fuel, length;
    if (!p->image || !p->cells) return fail(p, "no program is loaded");
    result->halt = 0; result->length = 0; result->fuel_left = fuel;
    if (input_length > p->input_cells) { result->halt = 2; return 0; }
    for (uint64_t k = 0; k < input_length; ++k) p->cells[k] = input[k];
    if (p->host_cell != MOSAIC_NO_CELL) mosaic_host_attach(p->cells, (uint64_t)p->host_cell, p->table);
    if (p->depth_cell != MOSAIC_NO_CELL) p->cells[p->depth_cell] = 0;
    p->cells[p->cell_count + 1] = 0;
    length = ((mosaic_bridge_function)(void *)(p->image + p->entry + 32))(
        p->image + p->entry, p->cells, input_length, &fuel);
    result->fuel_left = fuel;
    result->halt = p->cells[p->cell_count + 1];
    if (result->halt) return 0;
    if (length > p->output_cells) { result->halt = 11; return 0; }      /* as the program run by itself */
    for (uint64_t k = 0; k < length; ++k) output[k] = (unsigned char)p->cells[p->input_cells + k];
    result->length = length;
    return 0;
}

void mosaic_unload(mosaic_program *p) {
    if (p->image) unmap(p->image, p->image_bytes);
    free(p->cells);
    free(p->names);
    memset(p, 0, sizeof *p);
}
