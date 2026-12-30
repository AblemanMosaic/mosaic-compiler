#!/bin/bash
# The Linux compiler, checked on Linux (x86-64; WSL will do).
#
#   bash linux-check.sh <folder made by make-linux.mjs> [work folder]
#
# 1. every prepared file has the hash in SHA256SUMS;
# 2. fixed point: the Linux compiler, given its own source, writes itself;
# 3. the way to Windows: the Linux compiler compiles the Windows compiler's source to a Linux
#    program; that program, given the same source, writes the Windows compiler (WINDOWS-COMPILER.sha256);
# 4. every case of CASES.txt (ID COMPILE_STATUS run|norun RUN_STATUS): the compiler's exit status;
#    its output, equal to cases/ID.expect, or empty if it refuses; and for a run, the program's exit
#    status and its output, equal to cases/ID.out, given cases/ID.in.
# 5. the host path (r009), if the folder has HOSTS.txt (ID MESSAGE INPUT ...): each platform
#    program is compiled by the Linux compiler (equal to host/ID.expect) and run by itself (it has
#    no host: exit status 11, no output); then gcc builds its C host from host/ID.c,
#    host/mosaic-loader.c with its byte-emitted bridge, and for each input the host runs the
#    program inside itself and must print host/ID.K.out: the host calls, the halt code, the fuel
#    spent and the output of the same module run as WebAssembly. Without gcc this step is
#    reported as not run and the others decide.
# 6. the loader's check of a body (r010), if the folder has LOADS.txt and REFUSALS.txt and gcc is
#    there: host/load-check.c loads every program of LOADS.txt (the loader reads each body before
#    it would run it) and each must load; then each changed body of REFUSALS.txt (HOST_ID CHANGE)
#    is given to the host of step 5, which must exit 2 with no output and write on stderr exactly
#    host/refuse/HOST_ID.CHANGE.err: the byte where the loader refused it, and why. And the Linux
#    compiler's own code, from its first function to its end (COMPILER-EXTENT.txt), must read
#    entirely as instructions of the loader's table.
# Nothing is written into the prepared folder: programs are built and run in the work folder
# (default: a new folder under ${TMPDIR:-/tmp}), which must allow execution.
# Exit status: 0 all equal, 1 something differs, 2 could not start.
set -u
if [ $# -lt 1 ] || [ ! -f "$1/CASES.txt" ]; then
  echo "usage: bash linux-check.sh <folder made by make-linux.mjs> [work folder]" >&2
  exit 2
fi
kit=$(cd "$1" && pwd) || exit 2
if [ $# -ge 2 ]; then mkdir -p "$2" || exit 2; work=$(cd "$2" && pwd)
else work=$(mktemp -d "${TMPDIR:-/tmp}/mosaic-linux-check.XXXXXX") || exit 2; fi
mkdir -p "$work/work" || exit 2
bad=0
fail() { echo "DIFFERS: $*"; bad=$((bad + 1)); }

echo "kit $kit"; echo "work $work"; uname -srm
(cd "$kit" && sha256sum --quiet -c SHA256SUMS) || { echo "SHA256SUMS does not hold" >&2; exit 2; }
echo "1. prepared files: $(wc -l < "$kit/SHA256SUMS") hashes hold"

cc="$work/mosaic-compiler-linux"
cp "$kit/mosaic-compiler-linux" "$cc" && chmod +x "$cc" || exit 2
cd "$work" || exit 2

"$cc" < "$kit/growable-compiler-v1.hlir" > work/self; status=$?
if [ $status -eq 0 ] && cmp -s work/self "$cc"; then echo "2. fixed point: the Linux compiler rebuilt itself, sha256 $(sha256sum < work/self | cut -d' ' -f1)"
else fail "2. fixed point (exit status $status)"; fi

"$cc" < "$kit/win64-growable-compiler-v1.hlir" > work/windows-writer; status=$?
chmod +x work/windows-writer
./work/windows-writer < "$kit/win64-growable-compiler-v1.hlir" > work/windows-compiler.exe; status2=$?
if [ $status -eq 0 ] && [ $status2 -eq 0 ] && sha256sum --quiet -c "$kit/WINDOWS-COMPILER.sha256"; then
  echo "3. the way to Windows: sha256 $(sha256sum < work/windows-compiler.exe | cut -d' ' -f1)"
else fail "3. the Windows compiler (exit statuses $status, $status2)"; fi

cases=0; compiled=0; refused=0; ran=0
while read -r id want run runwant; do
  [ -n "$id" ] || continue
  cases=$((cases + 1))
  "$cc" < "$kit/cases/$id.hlir" > "work/$id.bin" 2> "work/$id.err"; status=$?
  if [ $status -ne "$want" ]; then fail "$id: compiler exit status $status, expected $want"; continue; fi
  if [ "$want" -ne 0 ]; then
    if ! cmp -s "work/$id.err" "$kit/cases/$id.diag"; then fail "$id: refusal source offset frame"; continue; fi
    if [ -s "work/$id.bin" ]; then fail "$id: output with a refusal"; else refused=$((refused + 1)); fi
    continue
  fi
  if [ -s "work/$id.err" ]; then fail "$id: the compiler wrote to stderr on success"; continue; fi
  if ! cmp -s "work/$id.bin" "$kit/cases/$id.expect"; then fail "$id: compiled bytes"; continue; fi
  compiled=$((compiled + 1))
  [ "$run" = run ] || continue
  chmod +x "work/$id.bin"
  "./work/$id.bin" < "$kit/cases/$id.in" > "work/$id.out" 2> "work/$id.err"; status=$?
  if [ $status -ne "$runwant" ]; then fail "$id: program exit status $status, expected $runwant"
  elif ! cmp -s "work/$id.out" "$kit/cases/$id.out"; then fail "$id: program output"
  else ran=$((ran + 1)); fi
done < "$kit/CASES.txt"
echo "4. $cases cases: $compiled compiled to the expected bytes, $refused refused with the expected status, $ran of the compiled programs run with the expected status and output"

note=""
if [ -f "$kit/HOSTS.txt" ]; then
  if [ "${MOSAIC_NO_GCC:-0}" != 1 ] && command -v gcc > /dev/null 2>&1; then
    hosts=0; hostsok=0; hostruns=0
    while read -r id message inputs; do
      [ -n "$id" ] || continue
      hosts=$((hosts + 1))
      "$cc" < "$kit/host/$id.hlir" > "work/$id.elf" 2> "work/$id.err"; status=$?
      if [ $status -ne 0 ] || ! cmp -s "work/$id.elf" "$kit/host/$id.expect"; then fail "host $id: compiled bytes (compiler exit status $status)"; continue; fi
      chmod +x "work/$id.elf"
      "./work/$id.elf" < /dev/null > "work/$id.alone" 2>&1; status=$?
      if [ $status -ne 11 ] || [ -s "work/$id.alone" ]; then fail "host $id: run by itself, exit status $status, expected 11 and no output"; continue; fi
      if ! gcc -O2 -Wall -Wextra -Werror -std=c11 -I"$kit/host" "$kit/host/$id.c" "$kit/host/mosaic-loader.c" -o "work/$id-host" 2> "work/$id.gcc"; then
        fail "host $id: gcc did not build the host (work/$id.gcc)"; continue
      fi
      k=0; good=1
      for input in $inputs; do
        if [ "$input" = - ]; then "./work/$id-host" "work/$id.elf" "$message" > "work/$id.$k.got" 2>&1; status=$?
        else "./work/$id-host" "work/$id.elf" "$message" "$input" > "work/$id.$k.got" 2>&1; status=$?; fi
        if [ $status -ne 0 ] || ! cmp -s "work/$id.$k.got" "$kit/host/$id.$k.out"; then fail "host $id: input $input (host exit status $status)"; good=0
        else hostruns=$((hostruns + 1)); fi
        k=$((k + 1))
      done
      [ $good -eq 1 ] && hostsok=$((hostsok + 1))
    done < "$kit/HOSTS.txt"
    echo "5. host path: $hosts platform programs compiled to the expected bytes, each exits 11 by itself; inside a C host built by $(gcc --version | head -1): $hostsok programs, $hostruns runs print the expected calls, halt, fuel and output"
    if [ -f "$kit/LOADS.txt" ] && [ -f "$kit/REFUSALS.txt" ]; then
      if gcc -O2 -Wall -Wextra -Werror -std=c11 -I"$kit/host" "$kit/host/load-check.c" "$kit/host/mosaic-loader.c" -o work/load-check 2> work/load-check.gcc; then
        loads=0
        while read -r file; do
          [ -n "$file" ] || continue
          if ./work/load-check "$kit/$file" > work/load.out 2>&1; then loads=$((loads + 1)); else fail "6. the loader refuses $file: $(head -c 300 work/load.out)"; fi
        done < "$kit/LOADS.txt"
        refused=0; changes=0
        while read -r id change; do
          [ -n "$id" ] || continue
          changes=$((changes + 1))
          "./work/$id-host" "$kit/host/refuse/$id.$change.elf" - > work/refuse.out 2> work/refuse.err; status=$?
          if [ $status -ne 2 ] || [ -s work/refuse.out ] || ! cmp -s work/refuse.err "$kit/host/refuse/$id.$change.err"; then
            fail "6. $id $change: exit status $status, stderr $(head -c 200 work/refuse.err)"
          else refused=$((refused + 1)); fi
        done < "$kit/REFUSALS.txt"
        extent=""
        if [ -f "$kit/COMPILER-EXTENT.txt" ]; then
          read -r from to < "$kit/COMPILER-EXTENT.txt"
          extent=$(./work/load-check --extent "$kit/mosaic-compiler-linux" 1000 "$from" "$to")
          if [ "$extent" = "$to" ]; then extent="; the compiler's own code reads as the table's instructions from 0x$from to its end 0x$to"
          else fail "6. the compiler's own code reads as the table's instructions from 0x$from to 0x$extent only, not to 0x$to"; extent=""; fi
        fi
        echo "6. the loader's check of a body: $loads of $(grep -c . "$kit/LOADS.txt") programs load; $refused of $changes changed bodies are refused, each at its byte and with its reason$extent"
      else
        fail "6. gcc did not build host/load-check.c (work/load-check.gcc)"
      fi
    fi
  else
    echo "5. host path: NOT RUN (GCC-free mode or no gcc on this system)"; note=" (step 5, the host path, was not run: no gcc)"
  fi
fi

if [ $bad -eq 0 ]; then echo "PASS$note"; exit 0; fi
echo "FAIL: $bad differ"; exit 1
