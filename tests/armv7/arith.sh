#!/usr/bin/env bash
# The arithmetic cross-target test (Linux, needs qemu-arm).
#   arith.sh X86_COMPILER ARM_COMPILER DIR     DIR holds arith.hlir and arith.records (make-arith.mjs)
# Every 17-byte record is given to the x86-64 program and to the ARMv7 program: the exit code
# (0, or the halt: 5 not representable, 6 division by zero, 7 shift too wide) and the 8 output
# bytes must be equal. One worker for each processor.
# TARGET_NAME and TARGET_RUN name another target and its emulator (tests/riscv32/run.sh).
set -u
NAME=${TARGET_NAME:-ARM}; RUN=${TARGET_RUN:-qemu-arm -cpu cortex-a15}
X86=$1; ARM=$2; D=$3; N=$(nproc)
"$X86" < "$D/arith.hlir" > "$D/arith.x86" || { echo "x86 compiler refused arith.hlir: $?"; exit 1; }
"$ARM" < "$D/arith.hlir" > "$D/arith.arm" || { echo "$NAME compiler refused arith.hlir: $?"; exit 1; }
chmod +x "$D/arith.x86" "$D/arith.arm"
want=$(($(wc -c < "$D/arith.records") / 17))
rm -rf "$D/rec"; mkdir "$D/rec"; split -b 17 -a 6 "$D/arith.records" "$D/rec/r"
worker() { # the worker's number: it takes every N-th record
  local k=$1 i=0 runs=0 bad=0 halts=0 f rx ra
  for f in "$D"/rec/r*; do
    i=$((i + 1)); [ $((i % N)) -eq "$k" ] || continue
    runs=$((runs + 1))
    "$D/arith.x86" < "$f" > "$D/ox$k"; rx=$?
    $RUN "$D/arith.arm" < "$f" > "$D/oa$k"; ra=$?
    [ $rx -ne 0 ] && halts=$((halts + 1))
    if [ $rx -ne $ra ] || ! cmp -s "$D/ox$k" "$D/oa$k"; then
      bad=$((bad + 1)); [ $bad -le 5 ] && echo "DIFFERS $(od -An -tu1 -N1 "$f") a=$(od -An -tx8 -j1 -N8 "$f") b=$(od -An -tx8 -j9 -N8 "$f"): x86 $rx $(od -An -tx8 "$D/ox$k"), $NAME $ra $(od -An -tx8 "$D/oa$k")" >&2
    fi
  done
  echo "$runs $halts $bad" > "$D/sum$k"
}
rm -f "$D"/sum*
for ((k = 0; k < N; k++)); do worker $k & done
wait
runs=0; halts=0; bad=0
for ((k = 0; k < N; k++)); do read -r r h b < "$D/sum$k" && runs=$((runs + r)) halts=$((halts + h)) bad=$((bad + b)); done
echo "arithmetic: $runs of $want records, $halts halted on x86-64, $bad differences"
[ $bad -eq 0 ] && [ $runs -eq $want ]
