/* The host table of a native Mosaic body (compiler r005, "Native platform contract" in
   DESIGN-NOTES.md). C and C++.

   A module that is (effects platform) reaches its platform through one table: one function
   pointer for each (bind ...) form, in declaration order. Whoever carries the body puts the
   table's address in the body's host cell (`host_cell` in the projector's evidence: the last of
   the body's cells) before a run. With no table (0), or an entry that is NULL, the host call
   halts the body with code 11. A program run by itself has no table.

   Each entry is an ordinary Win64 function. Its parameters, in this order:
     - the binding's declared parameters: uint64_t for u64, double for f64;
     - for each region of (reads A ...), in the order written:  const void *bytes, uint64_t byte_length;
     - for each region of (writes A ...), in the order written: void *bytes, uint64_t byte_length.
   A list has 1 to 4 regions (r009; one before). It returns nothing (sink), uint64_t or double. A
   binding with exactly one `writes` region returns how many bytes it wrote, from the start of the
   arena; more than byte_length halts the body with code 11. With two or more `writes` regions the
   result is a plain uint64_t that nothing checks, and the function may write any byte of each.

   On Linux (r009) the body is the same code, so it calls its host functions with the same
   convention: declare each with MOSAIC_HOST_ABI (below), which is __attribute__((ms_abi)) there and
   nothing on Windows. mosaic-loader.h runs a compiled program with such a table on both systems;
   mosaic-loader.c embeds a bridge for either system. The .S bridge remains for the older
   projected carrier path.
   mosaic_body_projector's evidence, or the header made by host_header.py, gives each signature.

   What the function sees and must keep to:
     - an ordinary arena is 8 bytes a field, record after record, little-endian: the same bytes the
       WebAssembly module hands out. A u8, u32 or bool field written by the host must be
       zero-extended to its 8 bytes and in range (bool: 0 or 1);
     - constant bytes are packed and stand in read-only memory; no alignment is promised for them;
     - the pointers are good only during the call, and it must not call back into the same body;
     - it must return. The body has no unwind information: no C++ exception, no longjmp and no
       structured exception may pass through it;
     - rbx, rbp, rsi, rdi, rsp, r12 to r15 and xmm6 to xmm15 are kept, as Win64 asks of every function.
       MXCSR is put back by the body itself.
   An f64 result that is a NaN reaches the body as the default NaN 0xFFF8000000000000. */
#ifndef MOSAIC_HOST_H
#define MOSAIC_HOST_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* The calling convention of a host function: Windows x64 on both systems. */
#if defined(_WIN32)
#define MOSAIC_HOST_ABI
#else
#define MOSAIC_HOST_ABI __attribute__((ms_abi))
#endif

/* One table entry, before it is cast to the binding's own signature. */
typedef void (*mosaic_host_function)(void);

/* The table goes in the body's host cell. The table itself may be shared and constant. */
static inline void mosaic_host_attach(uint64_t *cells, uint64_t host_cell,
                                      const mosaic_host_function *table) {
    cells[host_cell] = (uint64_t)(uintptr_t)table;
}

/* The assembly bridge remains as a readable ABI reference. The loader, carrier and typed demo
   emit its bytes directly. *fuel is the budget, then what is left of it. */
uint64_t mosaic_host_bridge(void *code, uint64_t *cells, uint64_t input_length, uint64_t *fuel);

#ifdef __cplusplus
}
#endif
#endif
