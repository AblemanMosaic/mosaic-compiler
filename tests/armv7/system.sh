#!/usr/bin/env bash
# System programs on both targets: the same output, exit code and files.
#   bash system.sh X86_64_LINUX_COMPILER ARMV7_COMPILER OUT     (OUT/system made by prepare.mjs)
# TARGET_RUN names another target's emulator; TARGET_SYSTEM a file that gets a line for each run, for
# tests/arm64/replay.mjs: program, input, exit code, output and arguments in hex (- is empty), at the end
# the files: "file", name in hex, SHA-256.
set -u; export RUN=${TARGET_RUN:-qemu-arm -cpu cortex-a15}
X=$(readlink -f "$1"); A=$(readlink -f "$2"); S=$(readlink -f "$3")/system; W=$S/work; bad=0; n=0
rm -rf "$W"; mkdir -p "$W/x/tests" "$W/a/tests"
for d in x a; do cp "$S/system-file-data.txt" "$W/$d/tests/"; mkdir "$W/$d/dir"; printf 'short' > "$W/$d/short"; head -c 5000 /dev/zero | tr '\0' 'z' > "$W/$d/long"; : > "$W/$d/empty"; printf 'x' > "$W/$d/closed"; chmod 0 "$W/$d/closed"; done
for p in "$S"/*.hlir; do b=$(basename "$p" .hlir)
  "$X" < "$p" > "$W/$b.x" && "$A" < "$p" > "$W/$b.a" || { echo "$b: not compiled"; bad=1; }
  chmod +x "$W/$b.x" "$W/$b.a"; done
hex() { local h; h=$(od -An -v -tx1 | tr -d ' \n'); echo "${h:--}"; }
both() { # PROGRAM INPUT ARGS...
  local p=$1 i=$2; shift 2
  (cd "$W/x" && "../$p.x" "$@" < "$i" > ../x.out 2> ../x.err); local x=$?
  (cd "$W/a" && $RUN "../$p.a" "$@" < "$i" > ../a.out 2> ../a.err); local a=$?
  n=$((n + 1))
  [ -n "${TARGET_SYSTEM:-}" ] && { printf '%s %s %s %s' "$p" "$(hex < "$i")" $x "$(hex < "$W/x.out")"; for i in "$@"; do printf ' %s' "$(printf '%s' "$i" | hex)"; done; echo; } >> "$TARGET_SYSTEM"
  if [ $x != $a ] || ! cmp -s "$W/x.out" "$W/a.out"; then echo "$p $*: exit $x and $a"; bad=1; fi; }
printf J > "$W/j"; head -c 2501 "$S/probe.hlir" > "$W/in"
both system_console "$W/j"; both system_console /dev/null
both system_file /dev/null; both system_args /dev/null one; both system_args /dev/null; both system_args /dev/null ""
both system_save /dev/null saved; both system_save /dev/null dir; both system_save /dev/null; both system_sparse /dev/null sparse
both probe "$W/in" echo; both probe /dev/null echo; both probe /dev/null open; both probe /dev/null
both probe /dev/null args "" b "$(printf 'c%.0s' $(seq 39))" "$(printf 'd%.0s' $(seq 40))"
both probe /dev/null args "$(printf 'd%.0s' $(seq 300))" "é"
for f in short long empty closed dir absent dir/absent "" tests/system-file-data.txt; do both probe /dev/null read "$f"; done
for f in new short long dir absent/new "" closed; do both probe /dev/null write "$f"; done
chmod 600 "$W"/?/closed; diff -r "$W/x" "$W/a" > "$W/diff" || { echo "the files differ:"; cat "$W/diff"; bad=1; }
[ -s "$W/a/saved" ] && [ "$(stat -c %s "$W/a/new")" = 3000 ] || { echo "no file was written"; bad=1; }
[ -n "${TARGET_SYSTEM:-}" ] && (cd "$W/x" && find . -type f | sed 's#^\./##' | while read -r f; do echo "file $(printf '%s' "$f" | hex) $(sha256sum < "$f" | cut -d' ' -f1)"; done) >> "$TARGET_SYSTEM"
# the clock: between two readings of the same clock
python3 - "$W/system_clock.a" <<'P' || bad=1
import os, subprocess, sys, time
a = time.monotonic_ns() // 1000000
out = subprocess.run(os.environ["RUN"].split() + [sys.argv[1]], capture_output=True, check=True).stdout
b = time.monotonic_ns() // 1000000
v = int.from_bytes(out[5:13], "little")
if not (out[:5] == b"clock" and a <= v <= b): sys.exit(f"clock_ms gave {v}, not between {a} and {b}")
P
echo "system programs: $n runs on each target and the clock, $([ $bad = 0 ] && echo equal || echo DIFFERENT)"
exit $bad
