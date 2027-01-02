#!/usr/bin/env bash
# The tests of the arm64-object target (Linux x86-64, needs qemu-aarch64 and Node).
#   bash object.sh X86_64_LINUX_COMPILER OUT      OUT is made by: node tests/armv7/prepare.mjs OUT
# Every object is checked and linked with a caller by objlink.mjs, and run under qemu-aarch64 as a
# program: see there what the caller looks for in every run. The same cases, arithmetic records and
# floating-point records as for the other targets, compared with x86-64; what the target refuses; the
# arguments a routine must refuse; a host table; and that a program without f64 has no instruction on
# floating-point registers and no access to FPCR. Exit status 0: everything as it should be.
set -u
X86=$(readlink -f "$1"); export OUT=$(readlink -f "$2"); W="$OUT/work-arm64-object"; bad=0
export TARGET_NAME="ARM64 object" TARGET_RUN=qemu-aarch64 THECC="$W/cc"; mkdir -p "$W"
fail() { echo "FAIL object: $*"; bad=1; }
"$X86" < "$OUT/arm64-object-growable-compiler-v1.hlir" > "$W/cc" || { echo "the compiler refused the source of the object compiler"; exit 1; }
cat > "$W/linkcc" <<'EOS'
#!/usr/bin/env bash
t=$(mktemp); trap 'rm -f "$t" "$t.elf"' EXIT
"$THECC" > "$t" || exit $?
if [ "$(head -c 4 "$t" | od -An -tx1 | tr -d ' ')" = 7f454c46 ]; then node "$OUT/objlink.mjs" "$t" "$t.elf" && cat "$t.elf"; else cat "$t"; fi
EOS
chmod +x "$W/cc" "$W/linkcc"
# refused with category 22: windows, native_exec, the system programs, and the compiler itself
n=0
for f in "$OUT"/arm64/refused/*.hlir "$OUT"/system/*.hlir "$OUT/arm64-linux-growable-compiler-v1.hlir"; do
  "$W/cc" < "$f" > "$W/r" 2> /dev/null; s=$?; n=$((n + 1))
  { [ $s -eq 22 ] && [ ! -s "$W/r" ]; } || fail "$(basename "$f"): status $s, not 22"
done
echo "object: $n programs for a system refused"
# examples/pi/pi_display.hlir: every fourth of 1280 BGRX pixels, as RGB565
"$W/cc" < "$OUT/object/display.hlir" > "$W/display.o" || fail "display"
n=0
while read -r code args; do
  node "$OUT/objlink.mjs" "$W/display.o" "$W/display" $args || fail "display: $args"
  qemu-aarch64 "$W/display" < "$OUT/object/display.in" > "$W/r"; s=$?; n=$((n + 1))
  [ $s -eq $code ] || fail "display ${args:-as it is}: exit $s, not $code"
  if [ $code -eq 0 ]; then cmp "$W/r" "$OUT/object/display.out" || fail "display ${args:-as it is}: bytes"; elif [ $code -lt 32 ]; then [ ! -s "$W/r" ] || fail "display $args: output"; fi
done < "$OUT/object/arguments.txt"
echo "object: $n calls with arguments to accept or refuse"
"$W/cc" < "$OUT/object/host.hlir" > "$W/host.o" && node "$OUT/objlink.mjs" "$W/host.o" "$W/host" host && node "$OUT/objlink.mjs" "$W/host.o" "$W/nohost" || fail "the host program"
printf '\x15\0\0\0\0\0\0\0' > "$W/21"
[ "$(qemu-aarch64 "$W/host" < "$W/21" | od -An -tu8 | tr -d ' ')" = 42 ] || fail "a host call"
qemu-aarch64 "$W/nohost" < "$W/21" > /dev/null; [ $? -eq 11 ] || fail "a host call without a table"
# the long parts at the same time, each with a log of its own
cp -r "$OUT/arith" "$OUT/float" "$W/"; jobs=()
part() { local name=$1; shift; while [ "$(jobs -rp | wc -l)" -ge 4 ]; do sleep 0.2; done; { "$@" > "$W/$name.log" 2>&1; echo $? > "$W/$name.status"; } & jobs+=("$name"); }
part registers node "$OUT/object/float.mjs" "$W/cc" "$OUT"
for d in "$OUT"/cases/* "$OUT/arm64/cases"; do part "diff-$(basename "$d")" bash "$OUT/difftest.sh" "$X86" "$W/linkcc" "$W/diff-$(basename "$d")" "$d"; done
part arith bash "$OUT/arith.sh" "$X86" "$W/linkcc" "$W/arith"
part float bash "$OUT/float.sh" "$X86" "$W/linkcc" "$W/float"
wait
for name in "${jobs[@]}"; do sed "s/^/$name: /" "$W/$name.log"; [ "$(cat "$W/$name.status")" = 0 ] || bad=1; done
exit $bad
