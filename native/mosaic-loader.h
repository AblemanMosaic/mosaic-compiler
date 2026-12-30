/* mosaic-loader: run a program written by the Mosaic compiler inside a C host (r009).

   The compiler writes a complete program: an ELF file for Linux, a PE file for Windows. Run by
   itself such a program has no host table, so a module that is (effects platform) halts 11 at its
   first host call. This loader takes the program file as it is, maps its code into the calling
   process and runs its entry function there, with a host table. It is the same C on Linux and on
   Windows; a program is loaded on the system it was compiled for.

     mosaic_program p;
     if (mosaic_load(&p, "module.elf")) { puts(p.error); return 1; }
     mosaic_bind(&p, "fetch", (mosaic_host_function)fetch);      one call for each (bind ...)
     mosaic_run(&p, input, input_length, output, &result);
     mosaic_unload(&p);

   Link with mosaic-loader.c alone: it writes the small ABI bridge into its executable image.
   A C host still needs a C compiler, but no bridge assembly or external linker for the body.
   The compiler itself emits complete programs for modules run by themselves.

   What a host function is: see mosaic-host.h. On Linux too the body calls it with the Windows
   x64 convention, because the compiler lowers a module to the same code for both systems, so a
   host function is declared with MOSAIC_HOST_ABI (GCC and Clang: __attribute__((ms_abi))):

     static MOSAIC_HOST_ABI uint64_t fetch(uint64_t limit, void *bytes, uint64_t length) { ... }

   What the loader checks, and what it does not. It checks the shape of the program's start-up
   code (the part that reads the input, calls the entry function and writes the output), takes
   the fuel, the input and output extents and the number of cells from it, and the binding list
   from the program's tail. r010: before any of it runs, it reads the body (from the first
   function to the end of the code) instruction by instruction and refuses it unless every
   instruction is of the forms the compiler emits, every jump lands on an instruction of the body
   or on a halt exit, every direct call on a function of the body, the one indirect call is the
   host call after its sequence, and a rip-relative operand only takes the address of constant
   bytes (mosaic-loader.c, "the body, instruction by instruction", lists the rules). It does not
   follow computed addresses: a body written by hand within those forms could still store outside
   its cells or over a return address, so the check closes the instructions and branches, as
   mosaic_body_projector.py does for a Windows body, and is not a proof of memory safety.
   It changes three things in its private copy of the code: each halt exit stores its code and
   returns to mosaic_run in place of ending the process, a short entry sequence is added, and the
   start-up code, which is not run here, is overwritten with int3. The compiler's own program
   (a module named native_compiler) has another start-up code and is refused.

   Cells are kept from run to run, as a WebAssembly instance keeps its memory; the count of
   active calls of a (depth N) module is set to 0 before each run. */
#ifndef MOSAIC_LOADER_H
#define MOSAIC_LOADER_H

#include <stddef.h>
#include <stdint.h>
#include "mosaic-host.h"

#ifdef __cplusplus
extern "C" {
#endif

enum { MOSAIC_MAX_BINDINGS = 256, MOSAIC_NO_CELL = -1 };

typedef struct {
    unsigned char *image;           /* the mapped code: read and execute */
    size_t image_bytes;
    size_t entry;                   /* offset in the image of the entry sequence */
    uint64_t fuel;                  /* (fuel N) */
    uint64_t input_cells;           /* (input N) */
    uint64_t output_cells;          /* (output N) */
    uint64_t cell_count;            /* the module's cells; two more are allocated for the loader */
    int64_t host_cell;              /* the cell of the host table, or MOSAIC_NO_CELL */
    int64_t depth_cell;             /* the cell that counts active calls, or MOSAIC_NO_CELL */
    uint64_t *cells;
    int list_version;               /* 0: no binding list (a sealed module without data) */
    int binding_count;
    const char *binding_name[MOSAIC_MAX_BINDINGS];   /* in declaration order: the table's order */
    mosaic_host_function table[MOSAIC_MAX_BINDINGS];
    char *names;                    /* storage of the names */
    char error[160];                /* why mosaic_load, mosaic_bind or mosaic_run returned non-zero */
} mosaic_program;

typedef struct {
    uint64_t halt;                  /* 0, or the halt code */
    uint64_t length;                /* bytes of output, when halt is 0 */
    uint64_t fuel_left;
} mosaic_result;

/* 0, or non-zero with p->error set. */
int mosaic_load(mosaic_program *p, const char *path);

/* Gives binding NAME its function. Returns the table index, or -1 when the module has no such
   binding. An entry left empty halts the body with 11 when it is called. */
int mosaic_bind(mosaic_program *p, const char *name, mosaic_host_function function);

/* One run. input_length may not exceed p->input_cells (then nothing runs: halt 2, as the program
   run by itself). output must hold p->output_cells bytes. Returns 0 when the run was made, also
   when it halted. */
int mosaic_run(mosaic_program *p, const unsigned char *input, uint64_t input_length,
               unsigned char *output, mosaic_result *result);

void mosaic_unload(mosaic_program *p);

/* r010: how far code[from, to) reads as instructions of the forms the compiler emits for a body
   (the table mosaic_load checks a body against): the offset of the first byte that does not start
   such an instruction, or to. Nothing else is checked here (branches, the host call sequence). */
size_t mosaic_decode_extent(const unsigned char *code, size_t from, size_t to);

#ifdef __cplusplus
}
#endif
#endif
