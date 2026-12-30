/* tests/modules/platform_demo.hlir carried natively with typed host functions and the same
   byte-emitted bridge as mosaic-loader.c. The struct comes from
   host_header.py, so a function of the wrong signature is a compile error under -Werror.
   native/typed_demo.mjs prints the same text for the WebAssembly module.

     gcc ... -DCGPN_FUEL=20000 typed_demo.c      then: typed_demo <image file> */
#include <stdio.h>
#include <string.h>
#include <windows.h>
#include "mosaic-host.h"
#include "mosaic-bridge-bytes.h"
#include "platform_demo-host.h"

#ifndef CGPN_FUEL
#error CGPN_FUEL must match the module fuel envelope
#endif
typedef uint64_t (*bridge_function)(void *, uint64_t *, uint64_t, uint64_t *);

static uint64_t frame;

static unsigned long long fold(const void *bytes, uint64_t n) {            /* FNV-1a */
    unsigned long long h = 0xcbf29ce484222325ull;
    for (const unsigned char *p = bytes; n--; ++p) h = (h ^ *p) * 0x100000001b3ull;
    return h;
}
static unsigned long long bits(double x) { unsigned long long b; memcpy(&b, &x, 8); return b; }

static void gfx_upload(uint64_t slot, uint64_t count, const void *verts, uint64_t length) {
    printf("gfx_upload %llu %llu %016llx %llu\n", (unsigned long long)slot, (unsigned long long)count, fold(verts, length), (unsigned long long)length);
}
static void gfx_draw(uint64_t first, uint64_t count, double scale) {
    printf("gfx_draw %llu %llu %016llx\n", (unsigned long long)first, (unsigned long long)count, bits(scale));
}
static void text_draw(double x, double y, uint64_t n, const void *text, uint64_t length) {
    printf("text_draw %016llx %016llx %llu %016llx %llu\n", bits(x), bits(y), (unsigned long long)n, fold(text, length), (unsigned long long)length);
}
static double clock_ms(void) { return 16.5 * (double)frame + 0.25; }
static uint64_t input_poll(uint64_t limit, void *bytes, uint64_t length) {
    struct { uint64_t kind; double value; } event;
    uint64_t n = frame * 7 % (limit + 1);
    for (uint64_t k = 0; k < n && 16 * k + 16 <= length; ++k) {
        event.kind = frame + k; event.value = (double)(frame * 3 + k) / 8.0;
        memcpy((char *)bytes + 16 * k, &event, 16);
    }
    return 16 * n;
}
static uint64_t store_get(uint64_t key, const void *label, uint64_t label_length, void *saved, uint64_t length) {
    for (uint64_t k = 0; k < length; ++k) ((unsigned char *)saved)[k] = (unsigned char)(key * 5 + k);
    printf("store_get %llu %016llx\n", (unsigned long long)key, fold(label, label_length));
    return length;
}

int main(int argc, char **argv) {
    static const struct platform_demo_host table = {
        .gfx_upload_ = gfx_upload, .gfx_draw_ = gfx_draw, .text_draw_ = text_draw,
        .clock_ms_ = clock_ms, .input_poll_ = input_poll, .store_get_ = store_get};
    static uint64_t cells[PLATFORM_DEMO_CELLS];
    FILE *f = argc == 2 ? fopen(argv[1], "rb") : 0;
    if (!f) return 2;
    unsigned char *code = VirtualAlloc(0, 1 << 20, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
    DWORD was;
    if (!code || !fread(code, 1, 1 << 20, f) || !VirtualProtect(code, 1 << 20, PAGE_EXECUTE_READ, &was)) return 2;
    fclose(f);
    unsigned char *bridge = VirtualAlloc(0, sizeof MOSAIC_BRIDGE_BYTES, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
    if (!bridge) return 2;
    memcpy(bridge, MOSAIC_BRIDGE_BYTES, sizeof MOSAIC_BRIDGE_BYTES);
    if (!VirtualProtect(bridge, sizeof MOSAIC_BRIDGE_BYTES, PAGE_EXECUTE_READ, &was)) return 2;
    FlushInstructionCache(GetCurrentProcess(), bridge, sizeof MOSAIC_BRIDGE_BYTES);
    mosaic_host_attach(cells, PLATFORM_DEMO_HOST_CELL, (const mosaic_host_function *)&table);
    for (frame = 0; frame < 200; ++frame) {
        uint64_t left = CGPN_FUEL;
        for (int k = 0; k < 8; ++k) cells[k] = frame >> (8 * k) & 255;
        int64_t n = (int64_t)((bridge_function)(void *)bridge)(code, cells, 8, &left);
        printf("run %lld %llu ", (long long)n, (unsigned long long)left);
        for (int64_t k = 0; k < n; ++k) printf("%02x", (unsigned)cells[PLATFORM_DEMO_INPUT_CELLS + k]);
        printf("\n");
    }
    return 0;
}
