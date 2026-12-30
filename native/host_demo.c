/* A small C host for the two platform examples (r009): examples/14_platform.hlir and
   examples/23_multi_bind.hlir, compiled to a native program and run inside this process with
   mosaic-loader. Linux and Windows.

     host_demo <program> <message> [<input as hex>]

   Linux:    gcc -O2 -std=c11 host_demo.c mosaic-loader.c -o host_demo
   Windows:  gcc -O2 -std=c11 host_demo.c mosaic-loader.c -o host_demo.exe

   It prints what examples/NN.host.mjs records for the same module run as WebAssembly, so the two
   can be compared as text:
     one line "call ..." for each host call, in order;
     "halt N" (0: none), "fuel N" (the fuel spent), "output HEX".
   The functions below are the C form of the JavaScript ones in examples/14_platform.host.mjs and
   examples/23_multi_bind.host.mjs. Which pair is bound is decided by the module's binding list. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "mosaic-loader.h"

static const char *message;
static uint64_t tick;

static void hex(const void *bytes, uint64_t n) {
    for (const unsigned char *p = bytes; n--; ++p) printf("%02x", *p);
}
static uint64_t least(uint64_t a, uint64_t b) { return a < b ? a : b; }

/* ---- examples/14_platform.hlir ---- */
/* (bind fetch (class source) (params (limit u64)) (returns u64) (writes inbox)) */
static MOSAIC_HOST_ABI uint64_t fetch(uint64_t limit, void *inbox, uint64_t inbox_bytes) {
    uint64_t count = least(least(strlen(message), limit), inbox_bytes);
    memcpy(inbox, message, count);
    printf("call fetch %llu -> %llu\n", (unsigned long long)limit, (unsigned long long)count);
    return count;                                   /* one writes region: the count of bytes written */
}
/* (bind show (class sink) (params (count u64)) (reads outbox)) */
static MOSAIC_HOST_ABI void show(uint64_t count, const void *outbox, uint64_t outbox_bytes) {
    printf("call show %llu ", (unsigned long long)count);
    hex(outbox, least(count, outbox_bytes));
    printf("\n");
}
/* (bind ticks (class source) (params) (returns u64)) */
static MOSAIC_HOST_ABI uint64_t ticks(void) {
    printf("call ticks -> %llu\n", (unsigned long long)++tick);
    return tick;
}

/* ---- examples/23_multi_bind.hlir ---- */
/* (bind load (class source) (params (limit u64)) (returns u64) (writes keys vals)) */
static MOSAIC_HOST_ABI uint64_t load(uint64_t limit, void *keys, uint64_t keys_bytes, void *vals, uint64_t vals_bytes) {
    uint64_t count = least(least(strlen(message), limit), least(keys_bytes, vals_bytes / 8));
    for (uint64_t k = 0; k < count; ++k) {
        uint64_t value = k + 1;
        ((unsigned char *)keys)[k] = (unsigned char)message[k];
        memcpy((char *)vals + 8 * k, &value, 8);    /* a u64 record: 8 bytes, low byte first */
    }
    printf("call load %llu -> %llu\n", (unsigned long long)limit, (unsigned long long)count);
    return count;                                   /* two writes regions: a plain number, not checked */
}
/* (bind store (class sink) (params (count u64)) (reads title keys sums)) */
static MOSAIC_HOST_ABI void store(uint64_t count, const void *title, uint64_t title_bytes, const void *keys, uint64_t keys_bytes,
                                  const void *sums, uint64_t sums_bytes) {
    printf("call store %llu ", (unsigned long long)count);
    hex(title, title_bytes);
    printf(" ");
    hex(keys, least(count, keys_bytes));
    printf(" ");
    hex(sums, least(8 * count, sums_bytes));
    printf("\n");
}

int main(int argc, char **argv) {
    static const struct { const char *name; mosaic_host_function function; } known[] = {
        {"fetch", (mosaic_host_function)fetch}, {"show", (mosaic_host_function)show}, {"ticks", (mosaic_host_function)ticks},
        {"load", (mosaic_host_function)load}, {"store", (mosaic_host_function)store}};
    static mosaic_program p;
    mosaic_result r;
    unsigned char *input, *output;
    size_t digits;

    if (argc != 3 && argc != 4) { fprintf(stderr, "usage: host_demo <program> <message> [<input as hex>]\n"); return 2; }
    message = argv[2];
    if (mosaic_load(&p, argv[1])) { fprintf(stderr, "%s\n", p.error); return 2; }
    for (int k = 0; k < p.binding_count; ++k) {
        int found = 0;
        for (size_t j = 0; j < sizeof known / sizeof known[0]; ++j)
            if (!strcmp(known[j].name, p.binding_name[k])) { mosaic_bind(&p, known[j].name, known[j].function); found = 1; }
        if (!found) { fprintf(stderr, "host_demo: no function for binding %s\n", p.binding_name[k]); return 2; }
    }
    digits = argc == 4 ? strlen(argv[3]) : 0;
    input = malloc(digits / 2 + 1);
    output = malloc((size_t)p.output_cells + 1);
    if (!input || !output || digits % 2) { fprintf(stderr, "host_demo: input\n"); return 2; }
    for (size_t k = 0; k < digits / 2; ++k) {
        char two[3] = {argv[3][2 * k], argv[3][2 * k + 1], 0};
        input[k] = (unsigned char)strtoul(two, 0, 16);
    }
    if (mosaic_run(&p, input, digits / 2, output, &r)) { fprintf(stderr, "%s\n", p.error); return 2; }
    printf("halt %llu\nfuel %llu\noutput ", (unsigned long long)r.halt, (unsigned long long)(p.fuel - r.fuel_left));
    hex(output, r.length);
    printf("\n");
    mosaic_unload(&p);
    free(input); free(output);
    return 0;
}
