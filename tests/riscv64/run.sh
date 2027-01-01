#!/usr/bin/env bash
# The tests of the 64-bit RISC-V target (Linux x86-64, needs qemu-riscv64 and Node).
#   bash run.sh X86_64_LINUX_COMPILER OUT      OUT made by: node tests/armv7/prepare.mjs OUT
# 1. the x86-64 compiler builds the RISC-V compiler from its source, which compiles that source for
#    RISC-V; the result, run on the emulated processor, compiles the same source to the same bytes;
# 2. what the target does not write is refused with category 22;
# 3. the system programs (system.sh) and the host calls (hostcall.mjs);
# 4. every case program is compiled for both targets and run on the same inputs: the same output
#    bytes and exit code (tests/armv7/difftest.sh), a jump over more than 1 MiB included;
# 5. the arithmetic records and the floating-point records (tests/armv7/arith.sh, float.sh).
# The emulated processor has the base, multiply and floating-point instructions alone: no compressed,
# atomic or later ones, so a program that used any other would stop. Exit status 0: everything equal.
set -u
X86=$(readlink -f "$1"); OUT=$(readlink -f "$2"); bad=0; W="$OUT/work-riscv64"; SRC="$OUT/riscv64-growable-compiler-v1.hlir"
export TARGET_NAME="64-bit RISC-V"
export TARGET_RUN="qemu-riscv64 -cpu rv64,a=false,c=false,zawrs=false,zfa=false,zba=false,zbb=false,zbc=false,zbs=false"
mkdir -p "$W"; fail() { echo "FAIL $*"; bad=1; }
"$X86" < "$SRC" > "$W/cc" || { echo "the compiler refused the RISC-V compiler source: $?"; exit 1; }
chmod +x "$W/cc"; "$W/cc" < "$SRC" > "$W/native" || { echo "the cross compiler refused its source: $?"; exit 1; }
chmod +x "$W/native"; echo "RISC-V compiler $(sha256sum < "$W/native" | cut -d' ' -f1), $(wc -c < "$W/native") bytes"
$TARGET_RUN "$W/native" < "$SRC" | cmp - "$W/native" && echo "rebuilt itself on RISC-V: the same bytes" || fail "self-rebuild"
printf '(module x (oops' > "$W/wrong"; "$W/cc" < "$W/wrong" 2> "$W/wrong.x"; s=$?
$TARGET_RUN "$W/native" < "$W/wrong" 2> "$W/wrong.r"; [ $? -eq $s ] && [ $s -ne 0 ] && cmp "$W/wrong.x" "$W/wrong.r" || fail "a refusal on RISC-V"
for f in "$OUT"/arm64/refused/*.hlir; do
  "$X86" < "$f" > /dev/null || fail "$(basename "$f"): the x86-64 compiler refused it"
  "$W/cc" < "$f" > "$W/r" 2> /dev/null; s=$?
  { [ $s -eq 22 ] && [ ! -s "$W/r" ]; } || fail "$(basename "$f"): status $s, not 22"
done
mkdir -p "$OUT/sys-riscv64" "$W/long"; cp -r "$OUT/system" "$OUT/sys-riscv64/"; cp "$OUT/toofar.hlir" "$W/long/"
bash "$OUT/system.sh" "$X86" "$W/cc" "$OUT/sys-riscv64" || bad=1
node "$OUT/hostcall-riscv64.mjs" "$W/cc" "$W/host" || bad=1
bash "$OUT/difftest.sh" "$X86" "$W/cc" "$W/diff" "$OUT"/cases/* "$OUT/arm64/cases" "$W/long" || bad=1
cp -r "$OUT/arith" "$OUT/float" "$W/"
bash "$OUT/arith.sh" "$X86" "$W/cc" "$W/arith" || bad=1
bash "$OUT/float.sh" "$X86" "$W/cc" "$W/float" || bad=1
exit $bad
