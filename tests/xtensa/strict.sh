#!/usr/bin/env bash
# Runs programs of the Xtensa target again in the strict interpreter (Linux x86-64):
#   strict.sh STRICT RESULTS [NAME]     STRICT: strict.hlir compiled for x86-64 Linux
# RESULTS has a line for each run, from tests/armv7/difftest.sh: the program, its input, the exit
# status and the output bytes (hexadecimal) of the x86-64 program, which the interpreter must give.
set -u; [ -s "$1" ] && [ -s "$2" ] || { echo "no interpreter or no results"; exit 1; }
STRICT=$1; RESULTS=$2; runs=0; bad=0; steps=0; T=$(mktemp -d)
le64() { local n=$1 s= i; for ((i = 0; i < 8; i++)); do printf -v h '\\x%02x' $((n & 255)); s+=$h; n=$((n >> 8)); done; printf '%b' "$s"; }
while read -r prog in code want; do
  runs=$((runs + 1)); cp "$in" "$T/in" 2>/dev/null || : > "$T/in"
  { le64 "$(stat -c %s "$prog")"; le64 "$(stat -c %s "$T/in")"; cat "$prog" "$T/in"; } > "$T/frame"
  "$STRICT" < "$T/frame" > "$T/out"; s=$?
  got=$(od -An -v -tx1 "$T/out" | tr -d ' \n')
  if [ $s -ne 0 ] || [ ${#got} -lt 32 ]; then bad=$((bad + 1)); [ $bad -le 20 ] && echo "FAIL $(basename "$prog") $(basename "$in"): the interpreter stopped with $s"; continue; fi
  if [ $((16#${got:0:2})) -ne "$code" ] || [ "${got:32}" != "${want:-}" ]; then
    bad=$((bad + 1)); [ $bad -le 20 ] && echo "FAIL $(basename "$prog") $(basename "$in"): exit $((16#${got:0:2})), not $code, or other output"
  fi
  steps=$((steps + $(od -An -tu8 -j8 -N8 "$T/out")))
done < "$RESULTS"
rm -rf "$T"
echo "strict LX6 interpreter: $runs runs, $steps instructions, $bad failures"
[ $bad -eq 0 ] && [ $runs -gt 0 ]
