/* The test carrier's host table: 320 Win64 functions, one for each table index. Each hands the
   registers and the stack arguments it was called with to carrier_call (carrier.c), then returns the
   answer. On the way out it puts junk in every register Win64 lets a function change (and, for the
   test, in MXCSR), so a body that relied on one of them would give a different run. */
.text
.globl carrier_thunks
carrier_thunks:
.set k, 0
.rept 320
    .balign 16
    mov $k, %eax
    jmp common
    .set k, k + 1
.endr

.seh_proc common
common:
    sub $168, %rsp
    .seh_stackalloc 168
    .seh_endprologue
    mov %rcx, 48(%rsp)
    mov %rdx, 56(%rsp)
    mov %r8, 64(%rsp)
    mov %r9, 72(%rsp)
    movsd %xmm0, 80(%rsp)
    movsd %xmm1, 88(%rsp)
    movsd %xmm2, 96(%rsp)
    movsd %xmm3, 104(%rsp)
    mov %eax, %ecx              /* index */
    lea 48(%rsp), %rdx          /* 4 integer registers, 4 float registers, 2 result slots */
    lea 208(%rsp), %r8          /* the fifth argument: 168 + return address + 32 shadow bytes */
    call carrier_call
    mov 112(%rsp), %rax
    movsd 120(%rsp), %xmm0
    mov $0xA5A5A5A5A5A5A5A5, %rcx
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
    /* the caller's 32 shadow bytes belong to this function */
    mov %rcx, 176(%rsp)
    mov %rcx, 184(%rsp)
    mov %rcx, 192(%rsp)
    mov %rcx, 200(%rsp)
    movl $0xFFC0, 40(%rsp)      /* flush to zero, round toward zero, exceptions masked */
    ldmxcsr 40(%rsp)
    add $168, %rsp
    ret
.seh_endproc
