#!/usr/bin/env bash
# The ARMv7 cross-target tests (Linux x86-64, needs qemu-arm).
#   bash run.sh X86_64_LINUX_COMPILER OUT      OUT made by: node tests/armv7/prepare.mjs OUT
# 1. the x86-64 compiler builds the ARMv7 compiler from its source (twice: the same bytes);
# 2. every case program is compiled for both targets and run on the same inputs: the same
#    output bytes and exit code (difftest.sh);
# 3. the arithmetic records (arith.sh) and the floating-point records (float.sh);
# 4. the system programs (system.sh) and the host calls (hostcall.mjs).
# Exit status 0: everything equal.
set -u
X86=$(readlink -f "$1"); OUT=$(readlink -f "$2"); bad=0
"$X86" < "$OUT/armv7-growable-compiler-v1.hlir" > "$OUT/armcc" || { echo "the compiler refused the ARMv7 compiler source: $?"; exit 1; }
"$X86" < "$OUT/armv7-growable-compiler-v1.hlir" | cmp -s - "$OUT/armcc" || { echo "two builds of the ARMv7 compiler differ"; bad=1; }
chmod +x "$OUT/armcc"; echo "ARMv7 compiler (Linux x86-64 host) $(sha256sum < "$OUT/armcc" | cut -d' ' -f1)"
bash "$OUT/system.sh" "$X86" "$OUT/armcc" "$OUT" || bad=1
node "$OUT/hostcall.mjs" "$OUT/armcc" "$OUT/host" || bad=1
bash "$OUT/float.sh" "$X86" "$OUT/armcc" "$OUT/float" || bad=1
bash "$OUT/difftest.sh" "$X86" "$OUT/armcc" "$OUT/work" "$OUT"/cases/* || bad=1
bash "$OUT/arith.sh" "$X86" "$OUT/armcc" "$OUT/arith" || bad=1
exit $bad
