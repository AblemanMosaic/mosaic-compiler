/* The Linux counterpart of host-bridge.S (r009): the same function for the System V x86-64
   convention. It carries a C call into the Mosaic compiler's private register convention: r12 the
   cells, r13 the input length, r14 the fuel. The fuel is read from *fuel (the fourth argument)
   and what is left is written back to it.

   uint64_t mosaic_host_bridge(void *code, uint64_t *cells, uint64_t input_length, uint64_t *fuel)

   What differs from the Windows bridge:
     - the arguments arrive in rdi, rsi, rdx, rcx (Windows: rcx, rdx, r8, r9);
     - System V keeps rbx, rbp and r12 to r15 for the caller and no xmm register, so there is
       nothing to save of xmm6 to xmm15; rsi and rdi are free for the body to change;
     - no shadow space and no unwind tables: the body returns here by an ordinary ret, also when
       it halts (the loader's halt exits put the stack pointer back first).
   The body itself calls its host functions with the Windows x64 convention on Linux too (it is
   the same code), so those are declared __attribute__((ms_abi)): see mosaic-host.h. */

.text
.globl mosaic_host_bridge
.type mosaic_host_bridge, @function
mosaic_host_bridge:
    push %rbx
    push %rbp
    push %r12
    push %r13
    push %r14
    push %r15
    push %rcx                   /* fuel: the seventh push leaves rsp 16-aligned for the call */
    mov %rsi, %r12
    mov %rdx, %r13
    mov (%rcx), %r14
    call *%rdi
    pop %rcx
    mov %r14, (%rcx)
    pop %r15
    pop %r14
    pop %r13
    pop %r12
    pop %rbp
    pop %rbx
    ret
.size mosaic_host_bridge, .-mosaic_host_bridge
.section .note.GNU-stack, "", @progbits
