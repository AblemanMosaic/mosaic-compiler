// The start of the test kernel, at EL1 on one processor of the QEMU "virt" machine. The MMU is off,
// every load and store must be aligned (SCTLR_EL1.A), and an instruction on floating-point registers
// is an exception (CPACR_EL1.FPEN = 0). Any exception ends the test with status 70.
    .section .text.start, "ax"
    .global _start
_start:
    msr cpacr_el1, xzr
    mrs x0, sctlr_el1
    orr x0, x0, #2
    msr sctlr_el1, x0
    adr x0, vectors
    msr vbar_el1, x0
    isb
    adrp x0, stack_top
    add x0, x0, :lo12:stack_top
    mov sp, x0
    bl kernel
    b stop
    .balign 2048
vectors:
    .rept 16
    .balign 128
    mov x0, #70
    b stop
    .endr
// stop(status): semihosting SYS_EXIT_EXTENDED ends the emulator with the status
    .global stop
stop:
    adrp x1, block
    add x1, x1, :lo12:block
    movz x2, #0x26
    movk x2, #2, lsl #16
    str x2, [x1]
    str x0, [x1, #8]
    mov w0, #0x20
    hlt #0xf000
    b .
    .section .bss
    .balign 16
block: .skip 16
    .section .note.GNU-stack, "", %progbits
