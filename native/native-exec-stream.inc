/* Mode 6: indexed records, up to 256 scalars and four regions each way.
   r12 points at body cells (state word 4); r11 is the body cell count. */
.Lstream_callback:
    mov %rcx, 2624(%r12,%r11,8)     /* scalar slots 0..3 */
    mov %rdx, 2632(%r12,%r11,8)
    mov %r8, 2640(%r12,%r11,8)
    mov %r9, 2648(%r12,%r11,8)
    movq %xmm0, 2848(%r12,%r11,8)
    movq %xmm1, 2856(%r12,%r11,8)
    movq %xmm2, 2864(%r12,%r11,8)
    movq %xmm3, 2872(%r12,%r11,8)
    lea 40(%rsp), %r8
    lea 2656(%r12,%r11,8), %r9
    mov $24, %ecx                   /* stack slots 4..27 */
.Lstream_save_stack:
    mov (%r8), %rax
    mov %rax, (%r9)
    add $8, %r8
    add $8, %r9
    dec %ecx
    jnz .Lstream_save_stack
    mov 40(%r12,%r11,8), %rax       /* observed call count */
    incq 40(%r12,%r11,8)
    cmp 32(%r12,%r11,8), %rax       /* supplied record count */
    jae .Lstream_problem
    shl $9, %rax                    /* 64 words = 512 bytes per record */
    lea 2904(%r12,%r11,8), %r9
    add %rax, %r9
    cmp (%r9), %r10                 /* expected binding index */
    jne .Lstream_problem
    cmpq $256, 24(%r9)              /* scalar count */
    ja .Lstream_problem
    mov 32(%r9), %rax               /* first-four f64 mask, optional NaN mask */
    btr $63, %rax
    cmp $15, %rax
    ja .Lstream_problem
    btq $63, 32(%r9)
    jnc .Lstream_mask_done
    mov 56(%r9), %rax
    mov 2888(%r12,%r11,8), %r10
    cmp %rax, %r10
    jb .Lstream_problem
    sub %rax, %r10
    cmp $32, %r10
    jb .Lstream_problem
.Lstream_mask_done:
    cmpq $4, 40(%r9)                /* read region count */
    ja .Lstream_problem
    cmpq $4, 48(%r9)                /* write region count */
    ja .Lstream_problem
    cmpq $1, 16(%r9)                /* f64 result flag */
    ja .Lstream_problem
    xor %r8d, %r8d
.Lstream_args:
    cmp 24(%r9), %r8
    jae .Lstream_reads_begin
    cmp $28, %r8
    jae .Lstream_arg_stack
    lea 2624(%r12,%r11,8), %rax
    mov (%rax,%r8,8), %rdx
    jmp .Lstream_arg_got
.Lstream_arg_stack:
    mov 8(%rsp,%r8,8), %rdx          /* Win64-style stack slot 4 onward */
.Lstream_arg_got:
    cmp $4, %r8
    jae .Lstream_arg_check
    bt %r8, 32(%r9)
    jnc .Lstream_arg_check
    lea 2848(%r12,%r11,8), %rax
    mov (%rax,%r8,8), %rdx
.Lstream_arg_check:
    btq $63, 32(%r9)
    jnc .Lstream_arg_exact
    mov 56(%r9), %rax
    mov %r8, %r10
    shr $3, %r10
    add %r10, %rax
    add 2896(%r12,%r11,8), %rax
    movzbl (%rax), %eax
    mov %r8d, %ecx
    and $7, %ecx
    bt %rcx, %rax
    jc .Lstream_arg_nan
.Lstream_arg_exact:
    cmp $12, %r8
    jae .Lstream_arg_spill
    cmp 64(%r9,%r8,8), %rdx
    jne .Lstream_problem
    inc %r8
    jmp .Lstream_args
.Lstream_arg_nan:
    mov %rdx, %rax
    shl $1, %rax
    shr $53, %rax
    cmp $2047, %rax
    jne .Lstream_problem
    mov %rdx, %rax
    shl $12, %rax
    test %rax, %rax
    jz .Lstream_problem
    inc %r8
    jmp .Lstream_args
.Lstream_arg_spill:
    mov 56(%r9), %rax               /* offset of scalar tail in packed payload */
    btq $63, 32(%r9)
    jnc .Lstream_spill_offset_done
    add $32, %rax
    jc .Lstream_problem
.Lstream_spill_offset_done:
    mov %r8, %r10
    sub $12, %r10
    shl $3, %r10
    add %r10, %rax
    jc .Lstream_problem
    mov 2888(%r12,%r11,8), %r10     /* packed payload length */
    cmp %rax, %r10
    jb .Lstream_problem
    sub %rax, %r10
    cmp $8, %r10
    jb .Lstream_problem
    add 2896(%r12,%r11,8), %rax     /* packed payload base */
    cmp (%rax), %rdx
    jne .Lstream_problem
    inc %r8
    jmp .Lstream_args
.Lstream_reads_begin:
    movq $0, 56(%r9)                /* region loop index */
.Lstream_read_next:
    mov 56(%r9), %r8
    cmp 40(%r9), %r8
    jae .Lstream_writes_begin
    lea (%r8,%r8,4), %r10
    shl $3, %r10
    lea 160(%r9,%r10), %r10         /* read descriptor, five words */
    mov (%r10), %r8                 /* pointer argument slot */
    cmp $26, %r8
    ja .Lstream_problem
    lea 2624(%r12,%r11,8), %rax
    mov (%rax,%r8,8), %rcx
    mov 8(%rax,%r8,8), %rdx
    cmp 24(%r10), %rdx
    jne .Lstream_problem
    mov 16(%r10), %rax              /* expected region byte offset */
    cmpq $0, 8(%r10)
    je .Lstream_read_body
    cmpq $1, 8(%r10)
    jne .Lstream_problem
    mov 2880(%r12,%r11,8), %r8      /* projected image length */
    cmp %rax, %r8
    jb .Lstream_problem
    sub %rax, %r8
    cmp %rdx, %r8
    jb .Lstream_problem
    add 2616(%r12,%r11,8), %rax    /* mapped image base */
    jmp .Lstream_read_pointer
.Lstream_read_body:
    lea (,%r11,8), %r8
    cmp %rax, %r8
    jb .Lstream_problem
    sub %rax, %r8
    cmp %rdx, %r8
    jb .Lstream_problem
    add %r12, %rax
.Lstream_read_pointer:
    cmp %rax, %rcx
    jne .Lstream_problem
    mov 32(%r10), %rax              /* expected bytes in packed payload */
    mov 2888(%r12,%r11,8), %r8
    cmp %rax, %r8
    jb .Lstream_problem
    sub %rax, %r8
    cmp %rdx, %r8
    jb .Lstream_problem
    add 2896(%r12,%r11,8), %rax
    mov %rax, %r10
    xor %r8d, %r8d
.Lstream_read_bytes:
    cmp %rdx, %r8
    jae .Lstream_read_done
    movb (%rcx,%r8), %al
    cmpb (%r10,%r8), %al
    jne .Lstream_problem
    inc %r8
    jmp .Lstream_read_bytes
.Lstream_read_done:
    incq 56(%r9)
    jmp .Lstream_read_next
.Lstream_writes_begin:
    movq $0, 56(%r9)
.Lstream_write_next:
    mov 56(%r9), %r8
    cmp 48(%r9), %r8
    jae .Lstream_return
    lea (%r8,%r8,2), %r10
    shl $4, %r10
    lea 320(%r9,%r10), %r10         /* write descriptor, six words */
    mov (%r10), %r8
    cmp $26, %r8
    ja .Lstream_problem
    lea 2624(%r12,%r11,8), %rax
    mov (%rax,%r8,8), %rcx
    mov 8(%rax,%r8,8), %rdx
    cmp 16(%r10), %rdx             /* writable capacity */
    jne .Lstream_problem
    mov 8(%r10), %rax              /* expected body byte offset */
    lea (,%r11,8), %r8
    cmp %rax, %r8
    jb .Lstream_problem
    sub %rax, %r8
    cmp %rdx, %r8
    jb .Lstream_problem
    add %r12, %rax
    cmp %rax, %rcx
    jne .Lstream_problem
    mov 24(%r10), %rdx             /* fill length */
    cmp 16(%r10), %rdx
    ja .Lstream_problem
    mov 32(%r10), %rax             /* fill bytes in packed payload */
    mov 2888(%r12,%r11,8), %r8
    cmp %rax, %r8
    jb .Lstream_problem
    sub %rax, %r8
    cmp %rdx, %r8
    jb .Lstream_problem
    add 2896(%r12,%r11,8), %rax
    mov %rax, %r10
    xor %r8d, %r8d
.Lstream_write_bytes:
    cmp %rdx, %r8
    jae .Lstream_write_done
    movb (%r10,%r8), %al
    movb %al, (%rcx,%r8)
    inc %r8
    jmp .Lstream_write_bytes
.Lstream_write_done:
    incq 56(%r9)
    jmp .Lstream_write_next
.Lstream_return:
    cmpq $1, 16(%r9)
    je .Lstream_return_float
    mov 8(%r9), %rax
    ret
.Lstream_return_float:
    movq 8(%r9), %xmm0
    xor %eax, %eax
    ret
.Lstream_problem:
    incq 2608(%r12,%r11,8)        /* state[total + 330] */
    xor %eax, %eax
    pxor %xmm0, %xmm0
    ret
