#!/bin/sh
# Repeats on this device what the same programs did on x86-64, and writes result.txt.
#   sh check.sh
# Made by tools/device-kit.mjs of the Mosaic Compiler; DEVICE-CHECK.md there explains it. It needs a
# POSIX shell and sha256sum, writes only in its own folder, uses no network and no root access.
# MOSAIC_RUN names an emulator to run the programs with; the result then says so.
# Exit status 0: every run gave the same exit code and the same bytes.
set -u -f
cd "$(dirname "$0")" || exit 2
K=$(pwd) RUN=${MOSAIC_RUN:-} W=$K/work bad=0 n=0
say() { echo "$*"; echo "$*" >> "$K/result.txt"; }
sha() { s=$(sha256sum < "$1") || s=none; s=${s%% *}; }
command -v sha256sum > /dev/null || { echo "this check needs sha256sum"; exit 2; }
# the kit itself: a damaged or incomplete copy is no result
rm -f result.txt
if ! copied=$(sha256sum -c SHA256SUMS 2>&1); then
  echo "$copied" | grep -v ': OK$' | head -n 5; echo "the kit is not complete here: copy it again"; exit 2
fi
rm -rf work failed; mkdir work work/tests failed; chmod -R u+x programs || exit 2
cp inputs/system-file-data.txt work/tests/
sha SHA256SUMS
say "MOSAIC DEVICE CHECK 1"
say "kit $s"
while read -r l; do say "$l"; done < KIT
say "system $(uname -s) $(uname -r) $(uname -m)"
model=$(getprop ro.product.model 2> /dev/null) && [ -n "$model" ] && say "device $model, Android $(getprop ro.build.version.release)"
[ -r /proc/device-tree/model ] && say "device $(tr -d '\000' < /proc/device-tree/model)"
cpu=$(sed -n 's/^\(model name\|Model\|Hardware\|CPU part\|uarch\)[[:space:]]*: */\1 /p' /proc/cpuinfo 2> /dev/null | sort -u | head -n 4 | tr '\n' ';')
say "processor ${cpu:-unknown}"
say "emulator ${RUN:-none named}"
cd work || exit 2
last="" some=0
part() { [ -z "$last" ] || say "$last: $some runs"; last=$1 some=0; }
# a line: the part, how, the program, its input, the exit code, the SHA-256 of the output, arguments
while read -r group how program input want sum args; do
  [ "$group" = "$last" ] || part "$group"
  n=$((n + 1)) some=$((some + 1)); : > err
  case $how in
    # refuse: a compiler that says on its error output, in 16 bytes, where the source is wrong
    run|refuse) $RUN "$K/programs/$program" $args < "$K/inputs/$input" > out 2> err; x=$? ;;
    # a library: the device's own loader loads it for programs/loader, which calls it
    load) LD_LIBRARY_PATH=$K/programs/$program $RUN "$K/programs/loader" < "$K/inputs/$input" > out 2> err; x=$? ;;
    file) cp "$program" out; x=$? ;;
    *) x="unknown: $how" ;;
  esac
  sha out
  [ "$how" = refuse ] && { [ "$(wc -c < err)" -eq 16 ] && [ "$(head -c 8 err)" = MCDIAG01 ] && : > err || echo "no MCDIAG01" > err; }
  if [ "$x" != "$want" ] || [ "$s" != "$sum" ] || [ -s err ]; then
    bad=$((bad + 1))
    if [ $bad -le 20 ]; then
      cp out "$K/failed/$n.out"; cp err "$K/failed/$n.err"
      say "FAIL $n $group $how $program $input $args: exit $x, not $want; $([ "$s" = "$sum" ] && echo the same || echo other) bytes; $(head -n 1 err | cut -c1-160)"
    fi
  fi
done < "$K/RUNS"
part end
cd "$K" && rm -rf work
read -r runs < COUNT
[ "$n" = "$runs" ] || { say "FAIL $n runs, not $runs"; bad=$((bad + 1)); }
if [ $bad -eq 0 ]; then say "RESULT PASS $n runs"; rm -rf failed; else say "RESULT FAIL $bad of $n runs"; fi
echo "The record is in $K/result.txt"
[ $bad -eq 0 ]
