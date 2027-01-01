#!/usr/bin/env bash
# The tests of the ARM64 targets, Linux and Android (Linux x86-64, needs qemu-aarch64 and Node).
#   bash run.sh X86_64_LINUX_COMPILER OUT      OUT made by: node tests/armv7/prepare.mjs OUT
# For each target:
# 1. the x86-64 compiler builds the compiler for the target from its source, which compiles that source
#    for ARM64; the result, run on the emulated processor, compiles the same source to the same bytes;
# 2. what the target does not write is refused with category 22;
# 3. every case program is compiled for x86-64 and for the target and run on the same inputs: the same
#    output bytes and exit code (tests/armv7/difftest.sh);
# 4. the arithmetic records (arith.sh) and the floating-point records (float.sh) of tests/armv7.
# Linux alone: the system programs (system.sh) and the host calls (hostcall.mjs). Android alone: the
# JNI entry, with simulated direct buffers, the registers a caller keeps and mosaic_run with a host
# table (jni-probe.mjs). The
# libraries are run through their process entry; Android itself is not involved.
# The two targets are tested at the same time. Exit status 0: everything equal.
set -u
X86=$(readlink -f "$1"); OUT=$(readlink -f "$2"); export TARGET_RUN=qemu-aarch64
group() { # linux|android
  local T=$1 bad=0 W="$OUT/work-arm64-$1" SRC="$OUT/arm64-$1-growable-compiler-v1.hlir" f s
  export TARGET_NAME="ARM64 $T"; mkdir -p "$W"; fail() { echo "FAIL $T: $*"; bad=1; }
  "$X86" < "$SRC" > "$W/cc" || { echo "the compiler refused the ARM64 compiler source: $?"; return 1; }
  chmod +x "$W/cc"
  "$W/cc" < "$SRC" > "$W/native" || { echo "the cross compiler refused its source: $?"; return 1; }
  chmod +x "$W/native"; echo "ARM64 $T compiler $(sha256sum < "$W/native" | cut -d' ' -f1), $(wc -c < "$W/native") bytes"
  qemu-aarch64 "$W/native" < "$SRC" | cmp - "$W/native" && echo "$T: rebuilt itself on ARM64: the same bytes" || fail "self-rebuild"
  printf '(module x (oops' > "$W/wrong"; "$W/cc" < "$W/wrong" 2> /dev/null; s=$?
  qemu-aarch64 "$W/native" < "$W/wrong" 2> /dev/null; [ $? -eq $s ] && [ $s -ne 0 ] || fail "a refusal on ARM64"
  for f in "$OUT"/arm64/refused/*.hlir "$OUT/refused-$T"/*.hlir; do
    [ -e "$f" ] || continue
    "$X86" < "$f" > /dev/null || fail "$(basename "$f"): the x86-64 compiler refused it"
    "$W/cc" < "$f" > "$W/r" 2> /dev/null; s=$?
    { [ $s -eq 22 ] && [ ! -s "$W/r" ]; } || fail "$(basename "$f"): status $s, not 22"
  done
  if [ "$T" = linux ]; then
    bash "$OUT/system.sh" "$X86" "$W/cc" "$OUT/sys-arm64" || bad=1
    node "$OUT/hostcall-arm64.mjs" "$W/cc" "$W/host" || bad=1
  else
    for f in normal:0 state:0 short:2 tiny:3 null:2; do
      node "$OUT/jni-probe.mjs" "$W/native" "$W/jni" "${f%:*}" || fail "jni $f: probe"
      qemu-aarch64 "$W/jni" < "$SRC" > "$W/jni.out"; s=$?
      [ $s -eq "${f#*:}" ] || fail "jni ${f%:*}: exit $s"
      if [ $s -eq 0 ]; then cmp "$W/jni.out" "$W/native" || fail "jni $f: other bytes"; else [ ! -s "$W/jni.out" ] || fail "jni $f: output"; fi
    done
    printf '%s' '(module hosted (profile sh2) (entry main) (fuel 100) (effects platform) (input 8) (output 8) (bind twice (class source) (params (x u64)) (returns u64)) (fn main (params) (locals) (returns u64) (block (putword output byte (u64 0) (host twice (getword input byte (u64 0)))) (return (u64 8)))))' > "$W/host.hlir"
    "$W/cc" < "$W/host.hlir" > "$W/host.so" && chmod +x "$W/host.so" && node "$OUT/jni-probe.mjs" "$W/host.so" "$W/jni" host || fail "the hosted library"
    printf '\x15\0\0\0\0\0\0\0' > "$W/21"; qemu-aarch64 "$W/host.so" < "$W/21" > "$W/r"; [ $? -eq 11 ] || fail "a host call without a table"
    [ "$(qemu-aarch64 "$W/jni" < "$W/21" | od -An -tu8 | tr -d ' ')" = 42 ] || fail "mosaic_run with a host table"
    echo "JNI entry: the same bytes, the caller's registers kept; short, empty and other buffers refused"
  fi
  bash "$OUT/difftest.sh" "$X86" "$W/cc" "$W/diff" "$OUT"/cases/* "$OUT/arm64/cases" || bad=1
  cp -r "$OUT/arith" "$OUT/float" "$W/"
  bash "$OUT/arith.sh" "$X86" "$W/cc" "$W/arith" || bad=1
  bash "$OUT/float.sh" "$X86" "$W/cc" "$W/float" || bad=1
  return $bad
}
mkdir -p "$OUT/refused-android" "$OUT/sys-arm64"; cp "$OUT"/system/*.hlir "$OUT/refused-android/"; cp -r "$OUT/system" "$OUT/sys-arm64/"
group linux > "$OUT/arm64-linux.log" 2>&1 & l=$!
group android > "$OUT/arm64-android.log" 2>&1 & a=$!
wait $l; s=$?; wait $a; t=$?
cat "$OUT/arm64-linux.log" "$OUT/arm64-android.log"; [ $s -eq 0 ] && [ $t -eq 0 ]
