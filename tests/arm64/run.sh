#!/usr/bin/env bash
# The tests of the ARM64 targets, Linux, Android, macOS, Windows and object files (object.sh) (Linux x86-64, needs qemu-aarch64 and Node).
#   bash run.sh X86_64_LINUX_COMPILER OUT [linux|android|macos|windows|object ...]     all without a name
# OUT is made by: node tests/armv7/prepare.mjs OUT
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
# libraries are run through their process entry; Android itself is not involved. macOS and Windows: each
# program is checked and run as a Linux program with a stand-in for the system's libraries (macho.mjs,
# winpe.mjs), system programs included; macOS and Windows themselves are not involved, see replay.mjs.
# OUT/results-TARGET gets every run for that test.
# Linux and Android are tested at the same time, then macOS and Windows. Exit status 0: everything equal.
set -u
X86=$(readlink -f "$1"); OUT=$(readlink -f "$2"); shift 2; export TARGET_RUN=qemu-aarch64 OUT; T=" ${*:-linux android macos windows object} "
group() { # linux|android|macos|windows
  local T=$1 bad=0 W="$OUT/work-arm64-$1" SRC="$OUT/arm64-$1-growable-compiler-v1.hlir" f s
  export TARGET_NAME="ARM64 $T"; mkdir -p "$W"; fail() { echo "FAIL $T: $*"; bad=1; }
  "$X86" < "$SRC" > "$W/cc" || { echo "the compiler refused the ARM64 compiler source: $?"; return 1; }
  chmod +x "$W/cc"; CC="$W/cc"; RUNS="$W/native"; export STAND=""
  case $T in macos) STAND=macho.mjs; export MAGIC=cffaedfe ;; windows) STAND=winpe.mjs; export MAGIC=4d5a0000 ;; esac
  if [ -n "$STAND" ]; then
    # a compiler whose programs are the Linux versions of the macOS or Windows ones; WebAssembly stays as it is
    export THECC="$W/cc" TARGET_RESULTS="$OUT/results-$T" TARGET_SYSTEM="$OUT/system-$T"; : > "$TARGET_RESULTS"; : > "$TARGET_SYSTEM"; CC="$W/elfcc"; RUNS="$W/native.elf"
    cat > "$CC" <<'EOS'
#!/usr/bin/env bash
t=$(mktemp); trap 'rm -f "$t" "$t.elf"' EXIT
"$THECC" > "$t" || exit $?
if [ "$(head -c 4 "$t" | od -An -tx1 | tr -d ' ')" = $MAGIC ]; then node "$OUT/$STAND" "$t" "$t.elf" && cat "$t.elf"; else cat "$t"; fi
EOS
    chmod +x "$CC"
  fi
  "$W/cc" < "$SRC" > "$W/native" || { echo "the cross compiler refused its source: $?"; return 1; }
  [ -n "$STAND" ] && { node "$OUT/$STAND" "$W/native" "$RUNS" || return 1; }
  chmod +x "$W/native"; echo "ARM64 $T compiler $(sha256sum < "$W/native" | cut -d' ' -f1), $(wc -c < "$W/native") bytes"
  qemu-aarch64 "$RUNS" < "$SRC" | cmp - "$W/native" && echo "$T: rebuilt itself on ARM64: the same bytes" || fail "self-rebuild"
  printf '(module x (oops' > "$W/wrong"; "$W/cc" < "$W/wrong" 2> /dev/null; s=$?
  qemu-aarch64 "$RUNS" < "$W/wrong" 2> /dev/null; [ $? -eq $s ] && [ $s -ne 0 ] || fail "a refusal on ARM64"
  for f in "$OUT"/arm64/refused/*.hlir "$OUT/refused-$T"/*.hlir; do
    [ -e "$f" ] || continue
    "$X86" < "$f" > /dev/null || fail "$(basename "$f"): the x86-64 compiler refused it"
    "$W/cc" < "$f" > "$W/r" 2> /dev/null; s=$?
    { [ $s -eq 22 ] && [ ! -s "$W/r" ]; } || fail "$(basename "$f"): status $s, not 22"
  done
  if [ "$T" != android ]; then bash "$OUT/system.sh" "$X86" "$CC" "$OUT/sys-$T" || bad=1; fi
  if [ "$T" = linux ]; then
    node "$OUT/hostcall-arm64.mjs" "$W/cc" "$W/host" || bad=1
  elif [ "$T" = android ]; then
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
  bash "$OUT/difftest.sh" "$X86" "$CC" "$W/diff" "$OUT"/cases/* "$OUT/arm64/cases" || bad=1
  cp -r "$OUT/arith" "$OUT/float" "$W/"
  bash "$OUT/arith.sh" "$X86" "$CC" "$W/arith" || bad=1
  bash "$OUT/float.sh" "$X86" "$CC" "$W/float" || bad=1
  return $bad
}
mkdir -p "$OUT/refused-android"; cp "$OUT"/system/*.hlir "$OUT/refused-android/"
for t in linux macos windows; do mkdir -p "$OUT/sys-$t"; cp -r "$OUT/system" "$OUT/sys-$t/"; done
for t in $T; do case "$t" in linux|android|macos|windows|object) ;; *) echo "no target $t"; exit 2 ;; esac; done
all=0
start() { case "$T" in *" $1 "*) group "$1" > "$OUT/arm64-$1.log" 2>&1 ;; esac; }
start linux & l=$!; start android & a=$!; wait $l || all=1; wait $a || all=1; start macos & l=$!; start windows & a=$!; wait $l || all=1; wait $a || all=1
case "$T" in *" object "*) bash "$OUT/object.sh" "$X86" "$OUT" || all=1 ;; esac
for t in linux android macos windows; do case "$T" in *" $t "*) cat "$OUT/arm64-$t.log" ;; esac; done
exit $all
