#!/usr/bin/env bash
# The Xtensa LX6 cross-target tests (Linux x86-64, needs qemu-xtensa).
#   bash run.sh X86_64_LINUX_COMPILER OUT      OUT made by: node tests/armv7/prepare.mjs OUT
# 1. the x86-64 compiler builds the Xtensa compiler from its source (twice: the same bytes);
# 2. a jump too long for the target is refused; every case program is compiled for both targets and
#    run on the same inputs: the same output bytes and exit code (tests/armv7/difftest.sh), then
#    run again in strict.hlir, an interpreter in Tessera that stops on a misaligned access, an
#    address outside the program's memory or an instruction the target does not use;
# 3. the arithmetic records (tests/armv7/arith.sh), and a sample of them in the interpreter, which
#    must also stop on nine wrong programs; the floating-point records (tests/armv7/float.sh).
# The emulated processor is a de212: qemu has no LX6, and the target writes only instructions that
# both have. Exit status 0: everything equal.
set -u
X86=$(readlink -f "$1"); OUT=$(readlink -f "$2"); bad=0; CC="$OUT/xtcc"; W="$OUT/work-xtensa"; mkdir -p "$W"
export TARGET_NAME=Xtensa TARGET_RUN="qemu-xtensa -cpu de212"
"$X86" < "$OUT/xtensa-growable-compiler-v1.hlir" > "$CC" || { echo "the compiler refused the Xtensa compiler source: $?"; exit 1; }
"$X86" < "$OUT/xtensa-growable-compiler-v1.hlir" | cmp -s - "$CC" || { echo "two builds of the Xtensa compiler differ"; bad=1; }
"$X86" < "$OUT/strict.hlir" > "$OUT/strict-xtensa" || { echo "the compiler refused strict.hlir: $?"; exit 1; }
chmod +x "$CC" "$OUT/strict-xtensa"; echo "Xtensa compiler (Linux x86-64 host) $(sha256sum < "$CC" | cut -d' ' -f1)"
"$X86" < "$OUT/toofar.hlir" > "$OUT/toofar.out" || { echo "FAIL toofar.hlir: the x86-64 compiler refused it"; bad=1; }
"$CC" < "$OUT/toofar.hlir" > "$OUT/toofar.out" 2>/dev/null; s=$?
if [ $s -eq 18 ] && [ ! -s "$OUT/toofar.out" ]; then echo "a jump over more than 128 KiB is refused"; else echo "FAIL toofar.hlir: status $s, not 18"; bad=1; fi
export TARGET_RESULTS="$OUT/results-xtensa"; : > "$TARGET_RESULTS"
bash "$OUT/difftest.sh" "$X86" "$CC" "$W" "$OUT"/cases/* || bad=1
bash "$OUT/strict-xtensa.sh" "$OUT/strict-xtensa" "$TARGET_RESULTS" || bad=1
bash "$OUT/arith.sh" "$X86" "$CC" "$OUT/arith" || bad=1
# the interpreter itself: programs that begin with a wrong instruction must stop it with this status
stops() { # STATUS NAME BYTES: the bytes replace the first ones of the code of the arithmetic program
  local n; cp "$OUT/arith/arith.arm" "$W/broken"
  printf "$3" | dd of="$W/broken" bs=1 seek=4096 conv=notrunc status=none
  n=$(stat -c %s "$W/broken")
  { printf "$(printf '\\x%02x\\x%02x\\x%02x\\0\\0\\0\\0\\0' $((n & 255)) $((n >> 8 & 255)) $((n >> 16 & 255)))\\0\\0\\0\\0\\0\\0\\0\\0"; cat "$W/broken"; } > "$W/frame"
  "$OUT/strict-xtensa" < "$W/frame" > /dev/null 2>&1; n=$?
  [ $n -eq "$1" ] || { echo "FAIL the interpreter on $2: status $n, not $1"; bad=1; }
}
stops 12 "muluh" '\x00\x00\xa2'
stops 12 "a 16-bit instruction" '\x2d\x00\x00'
stops 12 "l32r" '\x21\x00\x00'
stops 12 "entry" '\x36\x41\x00'
stops 13 "a misaligned load" '\x12\xc1\x01\x22\x21\x00'
stops 14 "a load at address 0" '\x32\xa0\x00\x22\x23\x00'
stops 14 "a store to the program's file" '\x32\xa0\x01\x00\x33\x11\x22\x63\x00'
stops 15 "an unused system call" '\x22\xa0\x01\x00\x50\x00'
stops 16 "a division by zero" '\x32\xa0\x00\x30\x22\xc2'
echo "the interpreter was given 9 wrong programs"
# every 64th record again in the interpreter
i=0; : > "$OUT/results-arith"
for f in "$OUT"/arith/rec/r*; do
  i=$((i + 1)); [ $((i % 64)) -eq 0 ] || continue
  "$OUT/arith/arith.x86" < "$f" > "$W/o"; echo "$OUT/arith/arith.arm $f $? $(od -An -v -tx1 "$W/o" | tr -d ' \n')" >> "$OUT/results-arith"
done
bash "$OUT/strict-xtensa.sh" "$OUT/strict-xtensa" "$OUT/results-arith" || bad=1
# the floating-point records of tests/armv7: the library gives the bits of an x86-64 processor
cp -r "$OUT/float" "$OUT/work-xtensa/"; bash "$OUT/float.sh" "$X86" "$CC" "$OUT/work-xtensa/float" || bad=1
exit $bad
