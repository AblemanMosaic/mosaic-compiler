/* A Linux carrier table for the same Win64 body host-call ABI. The Mosaic body passes
   parameters as Win64. Each thunk saves Win64 nonvolatile registers that a System V
   callback may change, transfers the register snapshot to a System V callback, and
   restores the host-call result. This file documents carrier-thunk-sysv-bytes.h; the
   Python carrier copies the tracked bytes and patches the one call to carrier_call. */
.text
.globl carrier_thunks_sysv
carrier_thunks_sysv:
.set k, 0
.rept 320
    .balign 16
    mov $k, %eax
    jmp common_sysv
    .set k, k + 1
.endr

.balign 16
common_sysv:
    push %rdi
    push %rsi
    sub $328, %rsp
    mov %rcx, 48(%rsp)
    mov %rdx, 56(%rsp)
    mov %r8, 64(%rsp)
    mov %r9, 72(%rsp)
    movsd %xmm0, 80(%rsp)
    movsd %xmm1, 88(%rsp)
    movsd %xmm2, 96(%rsp)
    movsd %xmm3, 104(%rsp)
    movdqu %xmm6, 160(%rsp)
    movdqu %xmm7, 176(%rsp)
    movdqu %xmm8, 192(%rsp)
    movdqu %xmm9, 208(%rsp)
    movdqu %xmm10, 224(%rsp)
    movdqu %xmm11, 240(%rsp)
    movdqu %xmm12, 256(%rsp)
    movdqu %xmm13, 272(%rsp)
    movdqu %xmm14, 288(%rsp)
    movdqu %xmm15, 304(%rsp)
    mov %eax, %edi
    lea 48(%rsp), %rsi
    lea 384(%rsp), %rdx
    call carrier_call
    mov 112(%rsp), %rax
    movsd 120(%rsp), %xmm0
    movdqu 160(%rsp), %xmm6
    movdqu 176(%rsp), %xmm7
    movdqu 192(%rsp), %xmm8
    movdqu 208(%rsp), %xmm9
    movdqu 224(%rsp), %xmm10
    movdqu 240(%rsp), %xmm11
    movdqu 256(%rsp), %xmm12
    movdqu 272(%rsp), %xmm13
    movdqu 288(%rsp), %xmm14
    movdqu 304(%rsp), %xmm15
    mov $0xa5a5a5a5a5a5a5a5, %rcx
    mov %rcx, %rdx
    mov %rcx, %r8
    mov %rcx, %r9
    mov %rcx, %r10
    mov %rcx, %r11
    movq %rcx, %xmm1
    movq %rcx, %xmm2
    movq %rcx, %xmm3
    movq %rcx, %xmm4
    movq %rcx, %xmm5
    mov %rcx, 352(%rsp)
    mov %rcx, 360(%rsp)
    mov %rcx, 368(%rsp)
    mov %rcx, 376(%rsp)
    movl $0xffc0, 40(%rsp)
    ldmxcsr 40(%rsp)
    add $328, %rsp
    pop %rsi
    pop %rdi
    ret
.section .note.GNU-stack, "", @progbits
