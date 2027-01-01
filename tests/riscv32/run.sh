#!/usr/bin/env bash
# The RISC-V RV32IM cross-target tests (Linux x86-64, needs qemu-riscv32).
#   bash run.sh X86_64_LINUX_COMPILER OUT      OUT made by: node tests/armv7/prepare.mjs OUT
# 1. the x86-64 compiler builds the RISC-V compiler from its source (twice: the same bytes);
# 2. a jump too long for the target is refused; every case program is compiled for both targets
#    and run on the same inputs: the same output bytes and exit code (tests/armv7/difftest.sh), then
#    run again in strict.mjs, which stops on a misaligned access or an instruction outside RV32IM;
# 3. the arithmetic records and the floating-point records (tests/armv7/arith.sh, float.sh).
# The emulated processor has the integer and multiply instructions alone: no compressed, atomic or
# floating-point ones, so a program that used any other would stop.
# Exit status 0: everything equal.
set -u
X86=$(readlink -f "$1"); OUT=$(readlink -f "$2"); bad=0; CC="$OUT/rvcc"
export TARGET_NAME=RISC-V
export TARGET_RUN="qemu-riscv32 -cpu rv32,a=false,f=false,d=false,c=false,zawrs=false,zfa=false,zba=false,zbb=false,zbc=false,zbs=false"
"$X86" < "$OUT/riscv32-growable-compiler-v1.hlir" > "$CC" || { echo "the compiler refused the RISC-V compiler source: $?"; exit 1; }
"$X86" < "$OUT/riscv32-growable-compiler-v1.hlir" | cmp -s - "$CC" || { echo "two builds of the RISC-V compiler differ"; bad=1; }
chmod +x "$CC"; echo "RISC-V compiler (Linux x86-64 host) $(sha256sum < "$CC" | cut -d' ' -f1)"
"$X86" < "$OUT/toofar.hlir" > "$OUT/toofar.out" || { echo "FAIL toofar.hlir: the x86-64 compiler refused it"; bad=1; }
"$CC" < "$OUT/toofar.hlir" > "$OUT/toofar.out" 2>/dev/null; s=$?
if [ $s -eq 18 ] && [ ! -s "$OUT/toofar.out" ]; then echo "a jump over more than 1 MiB is refused"; else echo "FAIL toofar.hlir: status $s, not 18"; bad=1; fi
export TARGET_RESULTS="$OUT/results-riscv32"; : > "$TARGET_RESULTS"
bash "$OUT/difftest.sh" "$X86" "$CC" "$OUT/work-riscv32" "$OUT"/cases/* || bad=1
node "$OUT/strict.mjs" / "$TARGET_RESULTS" || bad=1
bash "$OUT/arith.sh" "$X86" "$CC" "$OUT/arith" || bad=1
# the floating-point records of tests/armv7: the library gives the bits of an x86-64 processor
cp -r "$OUT/float" "$OUT/work-riscv32/"; bash "$OUT/float.sh" "$X86" "$CC" "$OUT/work-riscv32/float" || bad=1
exit $bad
