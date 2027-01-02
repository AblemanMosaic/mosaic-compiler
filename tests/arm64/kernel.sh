#!/usr/bin/env bash
# Two objects of the arm64-object target in a kernel written in C, without an operating system.
#   bash tests/arm64/kernel.sh OUT          from the repository root. It needs Node,
# a C compiler and linker for ARM64 and qemu-system-aarch64. CC and LD name others, with their options.
# The kernel (tests/arm64/kernel) is compiled, linked with the objects by an ordinary linker and run on
# an emulated computer: a Cortex-A72, the processor of the Raspberry Pi 4. Status 0: all its checks hold.
set -eu
OUT=$1; HERE=$(dirname "$0")/kernel; mkdir -p "$OUT"
CC=${CC:-aarch64-linux-gnu-gcc} LD=${LD:-aarch64-linux-gnu-ld} QEMU=${QEMU:-qemu-system-aarch64}
node tools/mosaic.mjs build examples/pi/pi_display.hlir --target arm64-object -o "$OUT/display.o" --header "$OUT/display.h"
node tools/mosaic.mjs build tests/arm64/object/host.hlir --target arm64-object -o "$OUT/hosted.o" --header "$OUT/hosted.h"
C="-std=c11 -Wall -Wextra -Werror -O1 -ffreestanding -fno-builtin -fno-stack-protector -fno-pic -mgeneral-regs-only -mstrict-align -I $OUT"
$CC $C -c "$HERE/kernel.c" -o "$OUT/kernel.o"
$CC -c "$HERE/start.S" -o "$OUT/start.o"
$LD -T "$HERE/kernel.ld" "$OUT/start.o" "$OUT/kernel.o" "$OUT/display.o" "$OUT/hosted.o" -o "$OUT/kernel.elf"
status=0
timeout 60 "$QEMU" -M virt -cpu cortex-a72 -m 128 -nodefaults -display none -semihosting -kernel "$OUT/kernel.elf" || status=$?
[ $status -eq 0 ] && echo "kernel: two objects linked into a C kernel, every check holds" || echo "FAIL kernel: status $status"
exit $status
