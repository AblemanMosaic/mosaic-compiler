/* A console test carrier for projected Mosaic bodies with constant bytes and platform bindings
   (compiler r005). It runs each body natively against a scripted platform and writes what happened
   as one line of JSON for each job, in the form tests/native_reference.mjs gives for the same
   module run as WebAssembly, so the two can be compared as text.

     carrier <jobs file> <output file>

   The jobs file is written by tests/native_kit.py (words separated by white space):
     job ID IMAGE FUEL INPUT OUTPUT CELLS HOST_CELL|-1 DATA_OFFSET SEED MAXLOG TABLE
       TABLE: full, none (no table) or an index whose entry is NULL
     arenas N   { byte offset, byte length, field types "ufbwc..." or "*" for packed }
     binds N    { NAME 0|1 parameter types or "-", result n|u|f,
                  reads -1 | 0 (cells) | 1 (constant bytes), offset, length, writes arena index or -1 }
     frames N   { input as hex or "-" }                                                          */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <windows.h>
#include "mosaic-host.h"
#include "mosaic-bridge-bytes.h"
#include "carrier-thunk-bytes.h"

enum { THUNKS = 320, THUNK_BYTES = 16 };
typedef uint64_t (*bridge_function)(void *, uint64_t *, uint64_t, uint64_t *);
static unsigned char *carrier_thunks;
static bridge_function carrier_bridge;

typedef struct { uint64_t offset, bytes; char *types; } Arena;
typedef struct { char name[256]; int source; char *params; char result; int reads; uint64_t offset, bytes; int writes; } Bind;

static uint64_t *cells;
static unsigned char *image;
static uint64_t data_offset, state;
static Arena *arenas;
static Bind *binds;
static int arena_count, bind_count;
static uint64_t calls, max_log, problems;
static unsigned entry_mxcsr;
static FILE *out;

/* ---- SHA-256 ---- */
typedef struct { uint32_t h[8]; uint64_t n; unsigned char b[64]; } Sha;
static const uint32_t K[64] = {
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2};
static uint32_t ror(uint32_t x, int n) { return x >> n | x << (32 - n); }
static void block(Sha *s) {
    uint32_t w[64], v[8];
    for (int i = 0; i < 16; ++i) w[i] = (uint32_t)s->b[4*i] << 24 | s->b[4*i+1] << 16 | s->b[4*i+2] << 8 | s->b[4*i+3];
    for (int i = 16; i < 64; ++i) {
        uint32_t a = w[i-15], b = w[i-2];
        w[i] = w[i-16] + (ror(a,7) ^ ror(a,18) ^ a >> 3) + w[i-7] + (ror(b,17) ^ ror(b,19) ^ b >> 10);
    }
    memcpy(v, s->h, 32);
    for (int i = 0; i < 64; ++i) {
        uint32_t t1 = v[7] + (ror(v[4],6) ^ ror(v[4],11) ^ ror(v[4],25)) + ((v[4] & v[5]) ^ (~v[4] & v[6])) + K[i] + w[i];
        uint32_t t2 = (ror(v[0],2) ^ ror(v[0],13) ^ ror(v[0],22)) + ((v[0] & v[1]) ^ (v[0] & v[2]) ^ (v[1] & v[2]));
        memmove(v + 1, v, 28); v[4] += t1; v[0] = t1 + t2;
    }
    for (int i = 0; i < 8; ++i) s->h[i] += v[i];
}
static void sha_begin(Sha *s) {
    static const uint32_t h[8] = {0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19};
    memcpy(s->h, h, 32); s->n = 0;
}
static void sha_add(Sha *s, const void *p, uint64_t n) {
    const unsigned char *c = p;
    while (n--) { s->b[s->n++ & 63] = *c++; if (!(s->n & 63)) block(s); }
}
static void sha_end(Sha *s, char *hex) {
    uint64_t bits = s->n * 8;
    unsigned char one = 0x80, zero = 0, len[8];
    sha_add(s, &one, 1);
    while ((s->n & 63) != 56) sha_add(s, &zero, 1);
    for (int i = 0; i < 8; ++i) len[i] = (unsigned char)(bits >> (56 - 8 * i));
    sha_add(s, len, 8);
    for (int i = 0; i < 8; ++i) sprintf(hex + 8 * i, "%08x", s->h[i]);
}
static void sha_hex(const void *p, uint64_t n, char *hex) { Sha s; sha_begin(&s); sha_add(&s, p, n); sha_end(&s, hex); }

/* ---- the log: the text of each call, hashed; the first max_log entries are kept ---- */
static Sha log_sha;
static char *entry_text;
static size_t entry_at, entry_size;
static void put_text(const char *text) {
    size_t n = strlen(text);
    if (entry_at + n + 1 > entry_size) { entry_size = 2 * (entry_at + n + 1); entry_text = realloc(entry_text, entry_size); }
    memcpy(entry_text + entry_at, text, n + 1); entry_at += n;
}
static void put_hex(const unsigned char *p, uint64_t n) { char two[3]; while (n--) { sprintf(two, "%02x", *p++); put_text(two); } }
static void put_f64(uint64_t bits) {
    char text[32];
    if ((bits & 0x7FFFFFFFFFFFFFFFull) > 0x7FF0000000000000ull) strcpy(text, "\"nan\"");
    else sprintf(text, "\"%016llx\"", (unsigned long long)bits);
    put_text(text);
}
static void put_u64(uint64_t v) { char text[32]; sprintf(text, "\"%llu\"", (unsigned long long)v); put_text(text); }

/* ---- the scripted platform (the same rules as native_reference.mjs) ---- */
static uint64_t next(void) { state = state * 6364136223846793005ull + 1442695040888963407ull; return state >> 33; }
static uint64_t bits_of(double x) { uint64_t b; memcpy(&b, &x, 8); return b; }
static uint64_t some_f64(void) { uint64_t r = next(); return bits_of(((double)r - 1073741824.0) / 1024.0); }

static void fill(const Arena *a, unsigned char *to, uint64_t n) {
    if (a->types[0] == '*') { for (uint64_t k = 0; k < n; ++k) to[k] = (unsigned char)next(); return; }
    size_t fields = strlen(a->types);
    for (uint64_t c = 0; 8 * c < n; ++c) {
        uint64_t v;
        switch (a->types[c % fields]) {
        case 'c': v = next() & 255; break;                  /* u8 */
        case 'w': v = next(); break;                        /* u32 */
        case 'b': v = next() & 1; break;                    /* bool */
        case 'f': v = some_f64(); break;
        default: v = next(); v = v << 33 ^ next(); break;   /* u64 */
        }
        memcpy(to + 8 * c, &v, n - 8 * c < 8 ? n - 8 * c : 8);
    }
}

void carrier_call(uint32_t index, uint64_t *regs, const uint64_t *stack);
void carrier_call(uint32_t index, uint64_t *regs, const uint64_t *stack) {
    const Bind *b = &binds[index];
    char hex[80];
    uint64_t at = 0, result = 0;
    if ((int)index >= bind_count) { ++problems; return; }
    if (((uintptr_t)stack & 15) != 0) ++problems;           /* rsp was 16-aligned at the call */
    if (_mm_getcsr() != entry_mxcsr) ++problems;            /* the body restored MXCSR (sticky flags apart) */
    entry_at = 0;
    put_text(b->source ? "[\"source\",\"" : "[\"sink\",\""); put_text(b->name); put_text("\",[");
    for (const char *p = b->params; *p; ++p, ++at) {
        uint64_t v = at < 4 ? (*p == 'f' ? regs[4 + at] : regs[at]) : stack[at - 4];
        if (at) put_text(",");
        if (*p == 'f') put_f64(v); else put_u64(v);
    }
    put_text("],");
#define SLOT(k) ((k) < 4 ? regs[k] : stack[(k) - 4])
    if (b->reads >= 0) {
        const unsigned char *want = (b->reads ? image + data_offset : (unsigned char *)cells) + b->offset;
        const unsigned char *p = (const unsigned char *)(uintptr_t)SLOT(at);
        uint64_t n = SLOT(at + 1);
        at += 2;
        if (p != want || n != b->bytes) { ++problems; put_text("\"BAD POINTER\""); }
        else { sha_hex(p, n, hex); put_text("\""); put_text(hex); put_text("\""); }
    } else put_text("null");
    if (b->source) {
        put_text(",");
        if (b->writes >= 0) {
            const Arena *a = &arenas[b->writes];
            unsigned char *p = (unsigned char *)(uintptr_t)SLOT(at);
            uint64_t n = SLOT(at + 1);
            if (p != (unsigned char *)cells + a->offset || n != a->bytes) { ++problems; p = 0; }
            if (next() % 24 == 0) result = a->bytes + 1 + next() % 9;
            else {
                result = next() % (a->bytes + 1);
                if (p) fill(a, p, result);
            }
            put_u64(result); put_text(",");
            if (p && result <= a->bytes) { put_text("\""); put_hex(p, result); put_text("\""); }
            else put_text("null");
        } else if (b->result == 'f') {
            uint64_t r = next() & 7;
            result = r == 0 ? 0x7FF8000000000123ull : r == 1 ? 1ull << 63 : r == 2 ? bits_of(1e300) : some_f64();
            put_f64(result); put_text(",null");
        } else {
            uint64_t r = next() & 7;
            result = r == 0 ? 0 : r == 1 ? next() : r == 2 ? ~0ull : next() & 63;
            put_u64(result); put_text(",null");
        }
    }
    put_text("]");
    sha_add(&log_sha, entry_text, entry_at); sha_add(&log_sha, "\n", 1);
    if (calls < max_log) { if (calls) fputc(',', out); fwrite(entry_text, 1, entry_at, out); }
    ++calls;
    regs[8] = b->result == 'u' ? result : 0x5A5A5A5A5A5A5A5Aull;
    regs[9] = b->result == 'f' ? result : 0x5A5A5A5A5A5A5A5Aull;
}

static char *word(FILE *in) {
    static char *buffer; static size_t size;
    size_t n = 0; int c;
    while ((c = fgetc(in)) == ' ' || c == '\n' || c == '\r') {}
    for (; c != EOF && c != ' ' && c != '\n' && c != '\r'; c = fgetc(in)) {
        if (n + 2 > size) { size = 2 * size + 64; buffer = realloc(buffer, size); }
        buffer[n++] = (char)c;
    }
    if (!n) return 0;
    buffer[n] = 0;
    return buffer;
}
static void die(const char *what) { fprintf(stderr, "carrier: %s\n", what); exit(2); }
static void make_carrier_code(void) {
    const size_t common_at = THUNKS * THUNK_BYTES;
    const size_t common_bytes = sizeof CARRIER_COMMON_BYTES + 7; /* call rel32 -> movabs/call */
    const size_t bridge_at = common_at + common_bytes;
    const size_t size = bridge_at + sizeof MOSAIC_BRIDGE_BYTES;
    unsigned char *code = VirtualAlloc(0, size, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
    if (!code) die("carrier code allocation");
    for (int k = 0; k < THUNKS; ++k) {
        unsigned char *entry = code + k * THUNK_BYTES;
        int32_t jump = (int32_t)(common_at - (k * THUNK_BYTES + 10));
        memset(entry, 0x90, THUNK_BYTES);
        entry[0] = 0xB8; memcpy(entry + 1, &k, 4); /* mov eax,k */
        entry[5] = 0xE9; memcpy(entry + 6, &jump, 4);
    }
    unsigned char *common = code + common_at;
    memcpy(common, CARRIER_COMMON_BYTES, 66);
    common[66] = 0x48; common[67] = 0xB8; /* movabs rax,carrier_call */
    uint64_t callback = (uint64_t)(uintptr_t)&carrier_call;
    memcpy(common + 68, &callback, 8);
    common[76] = 0xFF; common[77] = 0xD0; /* call rax */
    memcpy(common + 78, CARRIER_COMMON_BYTES + 71, sizeof CARRIER_COMMON_BYTES - 71);
    memcpy(code + bridge_at, MOSAIC_BRIDGE_BYTES, sizeof MOSAIC_BRIDGE_BYTES);
    DWORD was;
    if (!VirtualProtect(code, size, PAGE_EXECUTE_READ, &was)) die("carrier code protect");
    FlushInstructionCache(GetCurrentProcess(), code, size);
    carrier_thunks = code;
    carrier_bridge = (bridge_function)(void *)(code + bridge_at);
}
static char *need(FILE *in) { char *w = word(in); if (!w) die("jobs file ends early"); return w; }
static int64_t number(FILE *in) { return strtoll(need(in), 0, 10); }

int main(int argc, char **argv) {
    static mosaic_host_function table[THUNKS];
    if (argc != 3) die("usage: carrier <jobs> <output>");
    make_carrier_code();
    FILE *in = fopen(argv[1], "rb");
    out = fopen(argv[2], "wb");
    if (!in || !out) die("cannot open a file");
    for (char *w; (w = word(in));) {
        if (strcmp(w, "job")) die("expected job");
        char id[256], path[1024];
        snprintf(id, sizeof id, "%s", need(in)); snprintf(path, sizeof path, "%s", need(in));
        uint64_t fuel = number(in), input = number(in), output = number(in), total = number(in);
        int64_t host_cell = number(in);
        data_offset = number(in); state = number(in); max_log = number(in);
        w = need(in);
        for (int k = 0; k < THUNKS; ++k)
            table[k] = (mosaic_host_function)(void *)(carrier_thunks + (size_t)k * THUNK_BYTES);
        int none = !strcmp(w, "none");
        if (!none && strcmp(w, "full")) table[atoi(w)] = 0;
        need(in); arena_count = (int)number(in); arenas = calloc(arena_count + 1, sizeof *arenas);
        for (int k = 0; k < arena_count; ++k) {
            arenas[k].offset = number(in); arenas[k].bytes = number(in); arenas[k].types = strdup(need(in));
        }
        need(in); bind_count = (int)number(in); binds = calloc(bind_count + 1, sizeof *binds);
        if (bind_count > THUNKS) die("too many bindings");
        for (int k = 0; k < bind_count; ++k) {
            Bind *b = &binds[k];
            snprintf(b->name, sizeof b->name, "%s", need(in)); b->source = (int)number(in);
            b->params = strdup(need(in)); if (b->params[0] == '-') b->params[0] = 0;
            b->result = need(in)[0]; b->reads = (int)number(in); b->offset = number(in);
            b->bytes = number(in); b->writes = (int)number(in);
        }
        /* the image, executable and not writable, as chads-body.h loads one */
        FILE *f = fopen(path, "rb");
        if (!f) die(path);
        fseek(f, 0, SEEK_END); size_t size = (size_t)ftell(f); rewind(f);
        image = VirtualAlloc(0, size, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
        if (!image || fread(image, 1, size, f) != size) die("image");
        fclose(f);
        DWORD was;
        if (!VirtualProtect(image, size, PAGE_EXECUTE_READ, &was)) die("protect");
        FlushInstructionCache(GetCurrentProcess(), image, size);
        cells = VirtualAlloc(0, total * 8 + 8, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
        if (!cells) die("cells");
        cells[total] = 0x1122334455667788ull;       /* a guard word: nothing may write past the cells */
        if (host_cell >= 0 && !none) mosaic_host_attach(cells, (uint64_t)host_cell, table);
        calls = problems = 0; sha_begin(&log_sha);
        fprintf(out, "{\"id\":\"%s\",\"log\":[", id);
        need(in); int frames = (int)number(in);
        char *ends = malloc((size_t)frames * (2 * output + 96) + 1), *e = ends;
        *e = 0;
        for (int k = 0; k < frames; ++k) {
            const char *hex = need(in);
            uint64_t length = hex[0] == '-' ? 0 : strlen(hex) / 2, left = fuel;
            if (length > input) die("input too long");
            for (uint64_t i = 0; i < length; ++i) {
                char two[3] = {hex[2 * i], hex[2 * i + 1], 0};
                cells[i] = strtoul(two, 0, 16);
            }
            unsigned saved = _mm_getcsr();
            _mm_setcsr(entry_mxcsr = 0x1FBF);       /* default, every sticky flag set: they cannot change */
            int64_t n = (int64_t)carrier_bridge(image, cells, length, &left);
            if (_mm_getcsr() != entry_mxcsr) ++problems;
            _mm_setcsr(saved);
            int64_t halt = n < 0 && n >= -31 ? -n : 0;      /* the guard codes; any other value is a length */
            e += sprintf(e, "%s[%lld,\"%llu\",\"", k ? "," : "", (long long)halt, (unsigned long long)left);
            if (halt) {}
            else if ((uint64_t)n > output) e += sprintf(e, "over");
            else for (int64_t i = 0; i < n; ++i) e += sprintf(e, "%02x", (unsigned)(cells[input + i] & 255));
            e += sprintf(e, "\"]");
        }
        char hex[80];
        sha_end(&log_sha, hex);
        fprintf(out, "],\"frames\":[%s],\"calls\":%llu,\"log_sha256\":\"%s\",\"arenas\":[", ends, (unsigned long long)calls, hex);
        for (int k = 0; k < arena_count; ++k) {
            sha_hex((unsigned char *)cells + arenas[k].offset, arenas[k].bytes, hex);
            fprintf(out, "%s\"%s\"", k ? "," : "", hex);
        }
        if (cells[total] != 0x1122334455667788ull) ++problems;
        if (host_cell >= 0 && cells[host_cell] != (none ? 0 : (uint64_t)(uintptr_t)table)) ++problems;
        fprintf(out, "],\"problems\":%llu}\n", (unsigned long long)problems);
        VirtualFree(image, 0, MEM_RELEASE); VirtualFree(cells, 0, MEM_RELEASE);
        for (int k = 0; k < arena_count; ++k) free(arenas[k].types);
        for (int k = 0; k < bind_count; ++k) free(binds[k].params);
        free(arenas); free(binds); free(ends);
    }
    fclose(out); fclose(in);
    return 0;
}
