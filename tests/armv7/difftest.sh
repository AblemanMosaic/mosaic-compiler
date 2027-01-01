#!/usr/bin/env bash
# Cross-target check (Linux, needs qemu-arm): every program is compiled for x86-64 Linux and for
# ARMv7; both are run on the same inputs and must give the same stdout bytes and exit code.
#   difftest.sh X86_COMPILER ARM_COMPILER WORK CASE_DIR...
# A case is NAME.hlir with inputs NAME.*.in beside it (none: one run on empty input).
# A program the x86 compiler refuses must be refused by the ARM compiler with the same status;
# one the ARM compiler refuses with category 22 (f64, platform: not in this target) is counted
# apart, and so is a module with (target wasm), which neither compiler writes machine code for.
# TARGET_NAME and TARGET_RUN name another target and its emulator (tests/riscv32/run.sh);
# TARGET_RESULTS a file that gets a line for each run: program, input, x86-64 exit code, output.
set -u
NAME=${TARGET_NAME:-ARM}; RUN=${TARGET_RUN:-qemu-arm -cpu cortex-a15}
X86=$1; ARM=$2; WORK=$3; shift 3
mkdir -p "$WORK"
progs=0; runs=0; bad=0; unsupported=0; refused=0; other=0
for dir in "$@"; do
  for src in "$dir"/*.hlir; do
    [ -e "$src" ] || continue
    name=$(basename "$src" .hlir); progs=$((progs + 1))
    "$X86" < "$src" > "$WORK/$name.x86" 2>/dev/null; sx=$?
    "$ARM" < "$src" > "$WORK/$name.arm" 2>/dev/null; sa=$?
    if [ $((sa % 256)) -eq 22 ]; then unsupported=$((unsupported + 1)); continue; fi
    if [ "$(head -c 4 "$WORK/$name.x86" | od -An -tx1 | tr -d ' ')" = "0061736d" ]; then other=$((other + 1)); continue; fi
    if [ $sx -ne 0 ]; then
      if [ $sa -eq $sx ]; then refused=$((refused + 1)); else echo "FAIL $name: x86 compiler status $sx, $NAME compiler status $sa"; bad=$((bad + 1)); fi
      continue
    fi
    if [ $sa -ne 0 ]; then
      if false; then :; else echo "FAIL $name: $NAME compiler status $sa (category $((sa % 256)))"; bad=$((bad + 1)); fi
      continue
    fi
    chmod +x "$WORK/$name.x86" "$WORK/$name.arm"
    inputs=("$dir/$name".*.in)
    [ -e "${inputs[0]}" ] || inputs=(/dev/null)
    for in in "${inputs[@]}"; do
      runs=$((runs + 1))
      timeout 60 "$WORK/$name.x86" < "$in" > "$WORK/out.x86" 2>"$WORK/err.x86"; rx=$?
      timeout 120 $RUN "$WORK/$name.arm" < "$in" > "$WORK/out.arm" 2>"$WORK/err.arm"; ra=$?
      [ -n "${TARGET_RESULTS:-}" ] && echo "$WORK/$name.arm $in $rx $(od -An -v -tx1 "$WORK/out.x86" | tr -d ' \n')" >> "$TARGET_RESULTS"
      if [ $rx -ne $ra ] || ! cmp -s "$WORK/out.x86" "$WORK/out.arm" || [ -s "$WORK/err.arm" ]; then
        bad=$((bad + 1)); [ $bad -le 25 ] && echo "FAIL $name $(basename "$in"): x86 exit $rx ($(wc -c < "$WORK/out.x86") bytes), $NAME exit $ra ($(wc -c < "$WORK/out.arm") bytes)"
      fi
    done
  done
done
echo "programs $progs, refused by both $refused, not in the $NAME target $unsupported, WebAssembly $other, runs $runs, failures $bad"
[ $bad -eq 0 ]
