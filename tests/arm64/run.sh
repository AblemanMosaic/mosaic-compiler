#!/usr/bin/env bash
# The ARM64 Android target's tests (Linux x86-64, needs qemu-aarch64 and Node).
#   bash run.sh X86_64_LINUX_COMPILER OUT      OUT made by: node tests/armv7/prepare.mjs OUT
# 1. the x86-64 compiler builds the ARM64 cross compiler, which compiles its own source into a library
#    for ARM64; that library, run on the emulated processor, compiles the same source to the same
#    bytes, and so does its JNI entry, called with two simulated direct buffers;
# 2. valid programs outside the target are refused with their category;
# 3. every case program of the target is compiled for x86-64 and ARM64 and run on the same inputs:
#    the same output bytes and exit code (tests/armv7/difftest.sh);
# 4. the arithmetic records (tests/armv7/arith.sh).
# The libraries are run through their process entry. Android itself is not involved.
# Exit status 0: everything equal.
set -u
X86=$(readlink -f "$1"); OUT=$(readlink -f "$2"); bad=0; W="$OUT/work-arm64"; SRC="$OUT/arm64-growable-compiler-v1.hlir"
mkdir -p "$W"; fail() { echo "FAIL $*"; bad=1; }
"$X86" < "$SRC" > "$W/cross" || { echo "the compiler refused the ARM64 compiler source: $?"; exit 1; }
chmod +x "$W/cross"
"$W/cross" < "$SRC" > "$W/lib.so" || { echo "the cross compiler refused its source: $?"; exit 1; }
chmod +x "$W/lib.so"; echo "ARM64 compiler library $(sha256sum < "$W/lib.so" | cut -d' ' -f1), $(wc -c < "$W/lib.so") bytes"
qemu-aarch64 "$W/lib.so" < "$SRC" | cmp - "$W/lib.so" && echo "rebuilt itself on ARM64: the same bytes" || fail "self-rebuild"
jni() { # case, wanted exit
  node "$OUT/jni-probe.mjs" "$W/lib.so" "$W/jni-$1" "$1" || fail "jni $1: probe"
  qemu-aarch64 "$W/jni-$1" < "$SRC" > "$W/jni.out"; local s=$?
  [ $s -eq "$2" ] || fail "jni $1: exit $s, not $2"
  if [ "$2" -eq 0 ]; then cmp "$W/jni.out" "$W/lib.so" || fail "jni $1: other bytes"; else [ ! -s "$W/jni.out" ] || fail "jni $1: output"; fi
}
jni normal 0; jni short 2; jni tiny 3; echo "JNI entry: the same bytes; short input and small output buffers refused"
# the compilers of this target are given the line that selects it
printf '#!/usr/bin/env bash\n{ echo ";arm64"; cat; } | "%s"\nexit "${PIPESTATUS[1]}"\n' "$W/cross" > "$W/cc"; chmod +x "$W/cc"
n=0
for f in "$OUT"/arm64/refused/*.hlir; do
  want=${f%.hlir}; want=${want##*.}; n=$((n + 1))
  "$X86" < "$f" > "$W/r.x86" || fail "$(basename "$f"): the x86-64 compiler refused it"
  "$W/cc" < "$f" > "$W/r.arm" 2>/dev/null; s=$?
  { [ $s -eq "$want" ] && [ ! -s "$W/r.arm" ]; } || fail "$(basename "$f"): status $s, not $want"
done
echo "programs outside the target refused: $n"
export TARGET_NAME=ARM64 TARGET_RUN=qemu-aarch64
bash "$OUT/difftest.sh" "$X86" "$W/cc" "$W/diff" "$OUT/arm64/cases" "$OUT/cases/examples" "$OUT/cases/own" "$OUT/cases/router" | tee "$W/diff.txt"
[ "${PIPESTATUS[0]}" -eq 0 ] || bad=1
bash "$OUT/arith.sh" "$X86" "$W/cc" "$OUT/arith" || bad=1
exit $bad
