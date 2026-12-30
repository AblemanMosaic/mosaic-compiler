/* Linux native-execution effect core. No C runtime or external symbols.

   mosaic_native_exec_linux uses the Win64 host-binding ABI on both platforms:
     rcx: packed Tessera image bytes
     rdx: image byte length
     r8:  state u64 words
     r9:  state byte length

   State starts with [entry offset, fuel, input length, cell count], followed by
   the target body cells. On success, state[0] becomes the returned output length,
   state[1] the fuel left, and state[2] the projected exit's halt code. The caller
   must first validate the raw compiler output and project its image in Tessera.
   This shim only checks extents, maps RX code, calls, and unmaps it. The body
   validator does not prove computed memory addresses safe.

   mosaic_native_exec_linux_sysv is a test adapter for ordinary Linux callers.
   The compiler's system binding will call the Win64 entry directly. */

.text
.globl mosaic_native_exec_linux
.type mosaic_native_exec_linux, @function
mosaic_native_exec_linux:
.Lnative_main:
    push %rbx
    push %rbp
    push %rsi
    push %rdi
    push %r12
    push %r13
    push %r14
    push %r15
    sub $8, %rsp

    mov %rcx, %r12
    mov %rdx, %r13
    mov %r8, %r14
    mov %r9, %r15
    xor %ebx, %ebx
    test %r12, %r12
    jz .Lfail
    test %r14, %r14
    jz .Lfail
    cmp $32, %r13
    jb .Lfail
    cmp $1572864, %r13
    ja .Lfail
    cmp $32, %r15
    jb .Lfail
    mov 24(%r14), %rax
    cmp $134217727, %rax
    ja .Lfail
    lea 48(,%rax,8), %r10
    cmp %r10, %r15
    jb .Lfail
    mov 16(%r14), %r10
    cmp %rax, %r10
    ja .Lfail
    mov (%r14), %r10
    test $15, %r10
    jnz .Lfail
    mov %r13, %r11
    sub $32, %r11
    cmp %r11, %r10
    ja .Lfail

    /* mmap(NULL, size, RW, MAP_PRIVATE|MAP_ANONYMOUS, -1, 0). */
    mov $9, %eax
    xor %edi, %edi
    lea 10240(%r13), %rsi      /* image plus 320 generated 32-byte thunks */
    mov $3, %edx
    mov $0x22, %r10d
    mov $-1, %r8
    xor %r9d, %r9d
    syscall
    test %rax, %rax
    js .Lfail
    mov %rax, %rbx

    /* A packed Tessera byte arena is contiguous in native memory. */
    xor %r10d, %r10d
.Lcopy:
    cmp %r13, %r10
    jae .Lcopied
    mov (%r12,%r10), %al
    mov %al, (%rbx,%r10)
    inc %r10
    jmp .Lcopy
.Lcopied:
    /* Build absolute, fixed-stride callback thunks while the map is writable. */
    lea (%rbx,%r13), %rdi
    lea .Lcallback(%rip), %r11
    xor %r10d, %r10d
.Lmake_thunks:
    mov %r10, %rax
    shl $5, %rax
    lea (%rdi,%rax), %rax
    movw $0xba41, (%rax)        /* mov r10d, immediate index */
    mov %r10d, 2(%rax)
    movw $0xbb49, 6(%rax)      /* movabs r11, callback */
    mov %r11, 8(%rax)
    movw $0xff41, 16(%rax)     /* jmp r11 */
    movb $0xe3, 18(%rax)
    inc %r10
    cmp $320, %r10
    jb .Lmake_thunks
    /* mprotect(image, size, RX) before executing anything. */
    mov $10, %eax
    mov %rbx, %rdi
    lea 10240(%r13), %rsi
    mov $5, %edx
    syscall
    test %rax, %rax
    js .Lunmap_fail

    mov 24(%r14), %rax
    movq $0, 40(%r14,%rax,8)
    lea 88(,%rax,8), %r10       /* optional one-binding callback tail */
    cmp %r10, %r15
    jb .Lno_callback
    cmpq $3, 48(%r14,%rax,8)
    je .Lmulti_setup
    cmpq $5, 48(%r14,%rax,8)
    je .Lgeneric_setup
    cmpq $6, 48(%r14,%rax,8)
    je .Lstream_setup
    cmpq $4, 48(%r14,%rax,8)
    je .Lregion_setup
    cmpq $1, 48(%r14,%rax,8)
    je .Lcallback_setup
    cmpq $2, 48(%r14,%rax,8)
    jne .Lno_callback
    mov 64(%r14,%rax,8), %r10    /* response tape length */
    cmp $64, %r10
    ja .Lunmap_fail
    lea 88(,%rax,8), %r11
    shl $4, %r10                 /* response and argument log per call */
    add %r10, %r11
    cmp %r11, %r15
    jb .Lunmap_fail
.Lcallback_setup:
    mov 56(%r14,%rax,8), %r10    /* host-cell index */
    cmp %rax, %r10
    jae .Lunmap_fail
    movq $0, 72(%r14,%rax,8)
    lea .Lcallback(%rip), %r11
    mov %r11, 80(%r14,%rax,8)  /* one function table slot */
    lea 80(%r14,%rax,8), %r11
    mov %r11, 32(%r14,%r10,8)
    jmp .Lno_callback

.Lregion_setup:
    mov 64(%r14,%rax,8), %r10
    cmp $64, %r10
    ja .Lunmap_fail
    imul $80, %r10, %r10
    lea 112(%r10,%rax,8), %r11
    cmp %r11, %r15
    jb .Lunmap_fail
    mov 88(%r14,%rax,8), %r10   /* writable region byte offset */
    mov 96(%r14,%rax,8), %r11   /* writable region byte capacity */
    cmp $64, %r11
    ja .Lunmap_fail
    add %r11, %r10
    jc .Lunmap_fail
    lea (,%rax,8), %r11
    cmp %r10, %r11
    jb .Lunmap_fail
    movq $0, 104(%r14,%rax,8)  /* callback problem count */
    jmp .Lcallback_setup

.Lgeneric_setup:
    mov 64(%r14,%rax,8), %r10
    cmp $64, %r10
    ja .Lunmap_fail
    imul $744, %r10, %r10    /* 93 words per callback record */
    lea 2816(%r10,%rax,8), %r11
    cmp %r11, %r15
    jb .Lunmap_fail
    movq $0, 2640(%r14,%rax,8)  /* state[total + 330] */
    mov %rbx, 2648(%r14,%rax,8) /* state[total + 331] */
    lea 2816(%r14,%rax,8), %r9  /* first 93-word record */
    mov 64(%r14,%rax,8), %r10
.Lgeneric_store_lengths:
    test %r10, %r10
    jz .Lmulti_install
    mov %r13, 200(%r9)         /* reserved record word 25 */
    add $744, %r9
    dec %r10
    jmp .Lgeneric_store_lengths
.Lstream_setup:
    mov 64(%r14,%rax,8), %r10    /* record count */
    cmp $1024, %r10
    ja .Lunmap_fail
    shl $9, %r10                 /* 64 words per record */
    lea 2936(%r10,%rax,8), %r11
    mov 2920(%r14,%rax,8), %r9  /* payload byte length */
    cmp $1000000, %r9
    ja .Lunmap_fail
    add $7, %r9
    and $-8, %r9
    add %r9, %r11
    jc .Lunmap_fail
    cmp %r11, %r15
    jb .Lunmap_fail
    movq $0, 2640(%r14,%rax,8)  /* problem count */
    mov %rbx, 2648(%r14,%rax,8) /* mapped image base */
    mov %r13, 2912(%r14,%rax,8) /* projected image length */
    lea 2936(%r14,%rax,8), %r11
    add %r10, %r11
    mov %r11, 2928(%r14,%rax,8) /* packed payload base */
    jmp .Lmulti_install
.Lmulti_setup:
    mov 64(%r14,%rax,8), %r10    /* response tape length */
    cmp $64, %r10
    ja .Lunmap_fail
    lea 2640(,%rax,8), %r11     /* total + 330 words */
    lea (%r10,%r10,2), %r10     /* three words per call */
    shl $3, %r10
    add %r10, %r11
    cmp %r11, %r15
    jb .Lunmap_fail
.Lmulti_install:
    mov 56(%r14,%rax,8), %r10
    cmpq $6, 48(%r14,%rax,8)
    jne .Lmulti_host_index
    mov %r10d, %r10d             /* mode-six high word is missing table slot + 1 */
.Lmulti_host_index:
    cmp %rax, %r10
    jae .Lunmap_fail
    movq $0, 72(%r14,%rax,8)
    lea (%rbx,%r13), %r11
    lea 80(%r14,%rax,8), %rdi
    mov $320, %ecx
.Lfill_table:
    mov %r11, (%rdi)
    add $32, %r11
    add $8, %rdi
    dec %ecx
    jnz .Lfill_table
    cmpq $6, 48(%r14,%rax,8)
    jne .Lmulti_host_pointer
    mov 56(%r14,%rax,8), %r8
    shr $32, %r8
    test %r8, %r8
    jz .Lmulti_host_pointer
    cmp $321, %r8
    je .Lmulti_host_null
    ja .Lunmap_fail
    dec %r8
    lea 80(%r14,%rax,8), %r11
    movq $0, (%r11,%r8,8)
.Lmulti_host_pointer:
    lea 80(%r14,%rax,8), %r11
    mov %r11, 32(%r14,%r10,8)
    jmp .Lno_callback
.Lmulti_host_null:
    movq $0, 32(%r14,%r10,8)
.Lno_callback:
    mov (%r14), %rdi
    add %rbx, %rdi
    lea 32(%r14), %rsi
    mov 16(%r14), %rdx
    lea 8(%r14), %rcx
    call .Lbridge
    mov %rax, (%r14)
    mov 24(%r14), %r10
    mov 40(%r14,%r10,8), %r11
    mov %r11, 16(%r14)

    mov $11, %eax
    mov %rbx, %rdi
    lea 10240(%r13), %rsi
    syscall
    test %rax, %rax
    js .Lfail
    mov $1, %eax
    jmp .Ldone
.Lunmap_fail:
    mov $11, %eax
    mov %rbx, %rdi
    lea 10240(%r13), %rsi
    syscall
.Lfail:
    xor %eax, %eax
.Ldone:
    add $8, %rsp
    pop %r15
    pop %r14
    pop %r13
    pop %r12
    pop %rdi
    pop %rsi
    pop %rbp
    pop %rbx
    ret
.size mosaic_native_exec_linux, .-mosaic_native_exec_linux

/* Constant, scalar-tape and indexed multi-binding replay callbacks.
   r12 is the body-cell base; the body uses the Win64 callback ABI on Linux. */
.Lcallback:
    mov -8(%r12), %r11
    cmpq $6, 16(%r12,%r11,8)
    je .Lstream_callback
    cmpq $5, 16(%r12,%r11,8)
    je .Lgeneric_callback
    cmpq $4, 16(%r12,%r11,8)
    je .Lregion_callback
    cmpq $3, 16(%r12,%r11,8)
    je .Lmulti_callback
    mov 40(%r12,%r11,8), %r10
    incq 40(%r12,%r11,8)
    cmpq $2, 16(%r12,%r11,8)
    jne .Lconstant_callback
    cmp 32(%r12,%r11,8), %r10
    jae .Lcallback_overflow
    add %r10, %r11
    mov 56(%r12,%r11,8), %rax
    mov -8(%r12), %r11
    add 32(%r12,%r11,8), %r11
    add %r10, %r11
    mov %rcx, 56(%r12,%r11,8)
    ret
.Lcallback_overflow:
    movq $22, 8(%r12,%r11,8)
    xor %eax, %eax
    ret
.Lconstant_callback:
    mov 32(%r12,%r11,8), %rax
    ret
.Lregion_callback:
    mov 40(%r12,%r11,8), %r10
    incq 40(%r12,%r11,8)
    cmp 32(%r12,%r11,8), %r10
    jae .Lregion_problem
    mov 56(%r12,%r11,8), %r8
    add %r12, %r8
    cmp %r8, %rcx
    jne .Lregion_problem
    cmp 64(%r12,%r11,8), %rdx
    jne .Lregion_problem
    imul $80, %r10, %r10
    lea 80(%r12,%r11,8), %r9
    add %r10, %r9
    mov 8(%r9), %r10
    cmp %rdx, %r10
    ja .Lregion_problem
    mov (%r9), %rax
    xor %r8d, %r8d
.Lregion_copy:
    cmp %r10, %r8
    jae .Lregion_done
    movb 16(%r9,%r8), %r11b
    mov %r11b, (%rcx,%r8)
    inc %r8
    jmp .Lregion_copy
.Lregion_done:
    ret
.Lregion_problem:
    incq 72(%r12,%r11,8)
    xor %eax, %eax
    ret
.Lgeneric_callback:
    /* Snapshot the Win64 argument slots before using their volatile registers. */
    mov %rcx, 2624(%r12,%r11,8)
    mov %rdx, 2632(%r12,%r11,8)
    mov %r8, 2640(%r12,%r11,8)
    mov %r9, 2648(%r12,%r11,8)
    movq %xmm0, 2752(%r12,%r11,8)
    movq %xmm1, 2760(%r12,%r11,8)
    movq %xmm2, 2768(%r12,%r11,8)
    movq %xmm3, 2776(%r12,%r11,8)
    lea 40(%rsp), %r8
    lea 2656(%r12,%r11,8), %r9
    mov $12, %ecx
.Lgeneric_save_stack:
    mov (%r8), %rax
    mov %rax, (%r9)
    add $8, %r8
    add $8, %r9
    dec %ecx
    jnz .Lgeneric_save_stack
    mov 40(%r12,%r11,8), %rax
    incq 40(%r12,%r11,8)
    cmp 32(%r12,%r11,8), %rax
    jae .Lgeneric_problem
    imul $744, %rax, %rax
    lea 2784(%r12,%r11,8), %r9
    add %rax, %r9
    cmp (%r9), %r10
    jne .Lgeneric_problem
    cmpq $12, 24(%r9)
    ja .Lgeneric_problem
    cmpq $15, 32(%r9)
    ja .Lgeneric_problem
    cmpq $1, 16(%r9)
    ja .Lgeneric_problem
    xor %r8d, %r8d
.Lgeneric_args:
    cmp 24(%r9), %r8
    jae .Lgeneric_read
    lea 2624(%r12,%r11,8), %rax
    mov (%rax,%r8,8), %rdx
    cmp $4, %r8
    jae .Lgeneric_arg_check
    bt %r8, 32(%r9)
    jnc .Lgeneric_arg_check
    lea 2752(%r12,%r11,8), %rax
    mov (%rax,%r8,8), %rdx
.Lgeneric_arg_check:
    cmp 104(%r9,%r8,8), %rdx
    jne .Lgeneric_problem
    inc %r8
    jmp .Lgeneric_args
.Lgeneric_read:
    mov 40(%r9), %r8          /* read-region pointer slot, or 16 */
    cmp $16, %r8
    je .Lgeneric_write
    cmp $14, %r8
    ja .Lgeneric_problem
    lea 2624(%r12,%r11,8), %rax
    mov (%rax,%r8,8), %rcx
    mov 8(%rax,%r8,8), %rdx
    cmp 56(%r9), %rdx
    jne .Lgeneric_problem
    cmp $256, %rdx
    ja .Lgeneric_problem
    mov 48(%r9), %rax        /* expected byte offset */
    cmpq $0, 96(%r9)
    je .Lgeneric_read_state
    cmpq $1, 96(%r9)
    jne .Lgeneric_problem
    mov 200(%r9), %r8
    cmp %rax, %r8
    jb .Lgeneric_problem
    sub %rax, %r8
    cmp %rdx, %r8
    jb .Lgeneric_problem
    add 2616(%r12,%r11,8), %rax
    jmp .Lgeneric_read_ptr
.Lgeneric_read_state:
    lea (,%r11,8), %r8
    cmp %rax, %r8
    jb .Lgeneric_problem
    sub %rax, %r8
    cmp %rdx, %r8
    jb .Lgeneric_problem
    add %r12, %rax
.Lgeneric_read_ptr:
    cmp %rax, %rcx
    jne .Lgeneric_problem
    xor %r8d, %r8d
.Lgeneric_read_bytes:
    cmp %rdx, %r8
    jae .Lgeneric_write
    movb (%rcx,%r8), %al
    cmpb 488(%r9,%r8), %al
    jne .Lgeneric_problem
    inc %r8
    jmp .Lgeneric_read_bytes
.Lgeneric_write:
    mov 64(%r9), %r8          /* write-region pointer slot, or 16 */
    cmp $16, %r8
    je .Lgeneric_return
    cmp $14, %r8
    ja .Lgeneric_problem
    lea 2624(%r12,%r11,8), %rax
    mov (%rax,%r8,8), %rcx
    mov 8(%rax,%r8,8), %rdx
    cmp 80(%r9), %rdx
    jne .Lgeneric_problem
    cmp $256, %rdx
    ja .Lgeneric_problem
    mov 88(%r9), %r8
    cmp %rdx, %r8
    ja .Lgeneric_problem
    mov 72(%r9), %rax
    lea (,%r11,8), %r8
    cmp %rax, %r8
    jb .Lgeneric_problem
    sub %rax, %r8
    cmp %rdx, %r8
    jb .Lgeneric_problem
    add %r12, %rax
    cmp %rax, %rcx
    jne .Lgeneric_problem
    xor %r8d, %r8d
.Lgeneric_write_bytes:
    cmp 88(%r9), %r8
    jae .Lgeneric_return
    movb 232(%r9,%r8), %al
    movb %al, (%rcx,%r8)
    inc %r8
    jmp .Lgeneric_write_bytes
.Lgeneric_return:
    cmpq $1, 16(%r9)
    je .Lgeneric_return_float
    mov 8(%r9), %rax
    ret
.Lgeneric_return_float:
    movq 8(%r9), %xmm0
    xor %eax, %eax
    ret
.Lgeneric_problem:
    incq 2608(%r12,%r11,8)
    xor %eax, %eax
    pxor %xmm0, %xmm0
    ret
.include "native/native-exec-stream.inc"
.Lmulti_callback:
    mov 40(%r12,%r11,8), %rax
    incq 40(%r12,%r11,8)
    cmp 32(%r12,%r11,8), %rax
    jae .Lcallback_overflow
    mov %r11, %r9
    add 32(%r12,%r11,8), %r9
    add %rax, %r9
    mov %r10, 2608(%r12,%r9,8)  /* observed binding index */
    mov %r11, %r9
    add %rax, %r9
    mov 2608(%r12,%r9,8), %rax /* supplied response */
    ret

/* Existing System V to Mosaic private-register bridge, kept local to the blob. */
.Lbridge:
    push %rbx
    push %rbp
    push %r12
    push %r13
    push %r14
    push %r15
    push %rcx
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

.globl mosaic_native_exec_linux_sysv
.type mosaic_native_exec_linux_sysv, @function
mosaic_native_exec_linux_sysv:
    sub $40, %rsp
    mov %rcx, %r9
    mov %rdx, %r8
    mov %rsi, %rdx
    mov %rdi, %rcx
    call .Lnative_main
    add $40, %rsp
    ret
.size mosaic_native_exec_linux_sysv, .-mosaic_native_exec_linux_sysv
.section .note.GNU-stack, "", @progbits
