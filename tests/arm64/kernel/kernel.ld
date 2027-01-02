ENTRY(_start)
SECTIONS {
  . = 0x40080000;
  .text : { *(.text.start) *(.text .text.*) }
  .rodata : { *(.rodata .rodata.*) }
  .data : { *(.data .data.*) }
  .bss (NOLOAD) : { *(.bss .bss.*) *(COMMON) . = ALIGN(16); stack_low = .; . += 16384; stack_top = .; }
  /DISCARD/ : { *(.comment) *(.note.*) *(.eh_frame) }
}
