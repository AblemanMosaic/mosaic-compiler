#!/usr/bin/env bash
# The floating-point records on both targets, in parts at the same time: the same bits.
#   bash float.sh X86_64_LINUX_COMPILER ARMV7_COMPILER DIR     (DIR made by make-float.mjs)
# TARGET_RUN names another target's emulator.
set -u; export RUN=${TARGET_RUN:-qemu-arm -cpu cortex-a15}
X=$(readlink -f "$1"); A=$(readlink -f "$2"); cd "$3" || exit 1
"$X" < float.hlir > float.x && "$A" < float.hlir > float.a || { echo "float.hlir is refused"; exit 1; }
chmod +x float.x float.a; rm -f part.*; split -b 1000000 -d -a 3 float.records part.
one() { ./float.x < "$1" > "$1.x"; a=$?; $RUN ./float.a < "$1" > "$1.a"; b=$?
  [ $a = 0 ] && [ $b = 0 ] && [ $(($(stat -c %s "$1.a") * 25)) = $(($(stat -c %s "$1") * 9)) ] && cmp "$1.x" "$1.a" && echo ok; }
export -f one
parts=$(ls part.??? | wc -l); ok=$(ls part.??? | xargs -P "$(nproc)" -I{} bash -c 'one {}' | tee float.log | grep -c '^ok$')
grep -v '^ok$' float.log
echo "floating point: $(($(stat -c %s float.records) / 25)) records, $ok of $parts parts equal"
[ "$ok" = "$parts" ]
