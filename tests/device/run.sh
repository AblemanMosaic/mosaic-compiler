#!/usr/bin/env bash
# The tests of the device kits without a device (Linux x86-64, needs qemu-user, Node and Python):
#   bash tests/device/run.sh COMPILER OUT [TARGET ...]          from the repository root; all without a name
# COMPILER: the x86-64 Linux compiler. Each kit is made and must pass: check.sh under qemu, board.mjs with the
# model of the chip behind a pseudo-terminal. Then the ways it must not pass: a changed file, a program
# that gives something else, a run that is missing, an image that gives something else. Exit status 0: all as it should be.
set -u
CC=$(readlink -f "$1"); mkdir -p "$2"; OUT=$(readlink -f "$2"); shift 2; HERE=$(dirname "$(readlink -f "$0")"); SH=${DEVICE_SH:-sh}
sums() { (cd "$1" && find . -type f ! -name SHA256SUMS ! -name result.txt ! -path './failed/*' | sed 's#^\./##' | LC_ALL=C sort | xargs -d '\n' sha256sum > SHA256SUMS); }
expect() { # WHAT EXIT LINE COMMAND...
  local what=$1 want=$2 line=$3 x; shift 3; "$@" > "$K.log" 2>&1 < "${IN:-/dev/null}"; x=$?
  if [ $x -eq "$want" ] && grep -q "$line" "$K.log"; then echo "$T: $what: $(tail -n 2 "$K.log" | head -n 1)"; else echo "FAIL $T: $what: exit $x"; tail -n 6 "$K.log"; return 1; fi; }
linux() {
  case $T in arm64-android) R="bash $HERE/android-run.sh" ;; arm64-*) R=qemu-aarch64 ;; armv7-linux) R="qemu-arm -cpu cortex-a15" ;; *) R=qemu-${T%-linux} ;; esac; export MOSAIC_RUN=$R
  expect "every run" 0 "RESULT PASS" $SH "$K/check.sh" || return 1
  [ "$T" = arm64-linux ] || return 0
  cp "$K/RUNS" "$K.runs"; echo >> "$K/inputs/3.in"; expect "a changed file" 2 "copy it again" $SH "$K/check.sh" || return 1
  cp "$K/programs/arithmetic" "$K/programs/float"; sums "$K"; expect "another program" 1 "RESULT FAIL" $SH "$K/check.sh" || return 1
  sed '$d' "$K.runs" > "$K/RUNS"; sums "$K"; expect "a missing run" 1 "FAIL 791 runs, not 792" $SH "$K/check.sh"
}
board() {
  local bad=0 chip="$K.chip" first n
  "$CC" < "tests/$T/chip.hlir" > "$chip" && chmod +x "$chip" || return 1
  rm -f "$K.port"; : > "$K.image"; python3 "$HERE/fakeboard.py" "$chip" "$K.image" "$K.port" & local fake=$!
  for n in $(seq 50); do [ -e "$K.port" ] && break; sleep 0.1; done; local port; port=$(readlink "$K.port")
  if [ "$T" = esp32 ]; then
    printf '#!/bin/sh\nfor f; do :; done; cp "$f" "%s"\n' "$K.image" > "$K.esptool"; chmod +x "$K.esptool"
    expect "every image" 0 "RESULT PASS" node "$K/board.mjs" --port "$port" --esptool "$K.esptool" || bad=1
    printf '#!/bin/sh\ncp "%s/images/arith.bin" "%s"\n' "$K" "$K.image" > "$K.esptool"
    expect "another image" 1 "RESULT FAIL" node "$K/board.mjs" --port "$port" --esptool "$K.esptool" --only float || bad=1
  else
    for n in "$K"/images/*.uf2; do cp "$n" "$K.image"; echo > "$K.enter"; IN="$K.enter" expect "$(basename "$n")" 0 "RESULT PARTIAL" node "$K/board.mjs" --port "$port" --only "$(basename "$n" .uf2)" || bad=1; done
  fi
  kill $fake; return $bad
}
one() { T=$1 K="$OUT/$1"; rm -rf "$K"; node tools/device-kit.mjs --target "$T" -o "$K" --engine native --compiler "$CC" || return 1; case $T in esp32|pico2) board ;; *) linux ;; esac; }
pids=(); for t in ${*:-arm64-linux arm64-object arm64-android armv7-linux riscv64-linux riscv32-linux xtensa-linux esp32 pico2}; do
  while [ "$(jobs -rp | wc -l)" -ge "${DEVICE_JOBS:-3}" ]; do sleep 0.3; done; one "$t" > "$OUT/$t.out" 2>&1 & pids+=($!); done
bad=0; for p in "${pids[@]}"; do wait "$p" || bad=1; done
cat "$OUT"/*.out; [ $bad -eq 0 ] && echo "RESULT PASS device kits" || echo "RESULT FAIL device kits"; exit $bad
