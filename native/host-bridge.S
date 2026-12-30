/* The game's windows/bridge.S for a carrier that holds many bodies: the fuel is not fixed when
   this file is assembled but read from *fuel (the fourth argument) and written back to it. Nothing
   else differs. A carrier of one body can use the game's bridge.S unchanged, with bindings too:
   the body finds its host table in a cell.

   uint64_t mosaic_host_bridge(void *code, uint64_t *cells, uint64_t input_length, uint64_t *fuel) */

.text
.globl mosaic_host_bridge
.def mosaic_host_bridge; .scl 2; .type 32; .endef
.seh_proc mosaic_host_bridge
mosaic_host_bridge:
    push %rbx
    .seh_pushreg %rbx
    push %rdi
    .seh_pushreg %rdi
    push %rsi
    .seh_pushreg %rsi
    push %r12
    .seh_pushreg %r12
    push %r13
    .seh_pushreg %r13
    push %r14
    .seh_pushreg %r14
    push %r15
    .seh_pushreg %r15
    /* Win64 also makes xmm6-xmm15 callee-saved. A body may use them (the r002 compiler's
       sin/cos library uses xmm6 and xmm7), so keep them for the C++ caller: 32 bytes of
       shadow space, then ten 16-byte slots (rsp is 16-aligned after the seven pushes). */
    sub $192,%rsp
    .seh_stackalloc 192
    movaps %xmm6,32(%rsp)
    .seh_savexmm %xmm6, 32
    movaps %xmm7,48(%rsp)
    .seh_savexmm %xmm7, 48
    movaps %xmm8,64(%rsp)
    .seh_savexmm %xmm8, 64
    movaps %xmm9,80(%rsp)
    .seh_savexmm %xmm9, 80
    movaps %xmm10,96(%rsp)
    .seh_savexmm %xmm10, 96
    movaps %xmm11,112(%rsp)
    .seh_savexmm %xmm11, 112
    movaps %xmm12,128(%rsp)
    .seh_savexmm %xmm12, 128
    movaps %xmm13,144(%rsp)
    .seh_savexmm %xmm13, 144
    movaps %xmm14,160(%rsp)
    .seh_savexmm %xmm14, 160
    movaps %xmm15,176(%rsp)
    .seh_savexmm %xmm15, 176
    .seh_endprologue

    /* Win64 call into the Mosaic compiler's private SH2 register convention. */
    mov %rdx,%r12
    mov %r8,%r13
    mov (%r9),%r14
    mov %r9,%rbx
    call *%rcx
    mov %r14,(%rbx)

    movaps 32(%rsp),%xmm6
    movaps 48(%rsp),%xmm7
    movaps 64(%rsp),%xmm8
    movaps 80(%rsp),%xmm9
    movaps 96(%rsp),%xmm10
    movaps 112(%rsp),%xmm11
    movaps 128(%rsp),%xmm12
    movaps 144(%rsp),%xmm13
    movaps 160(%rsp),%xmm14
    movaps 176(%rsp),%xmm15
    add $192,%rsp
    pop %r15
    pop %r14
    pop %r13
    pop %r12
    pop %rsi
    pop %rdi
    pop %rbx
    ret
.seh_endproc
