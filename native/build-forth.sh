#!/usr/bin/env bash
# Node-free Native Forth lowering and build on Linux.
set -euo pipefail
if [ "$#" -lt 2 ] || [ "$#" -gt 3 ] || { [ "$#" -eq 3 ] &&
  [ "$3" != --wasm ] && [ "$3" != --win64 ] && [ "$3" != --check ] &&
  [ "$3" != --explain ] && [ "$3" != --map ] && [ "$3" != --lower ]; }; then
  echo 'usage: bash native/build-forth.sh SOURCE.forth OUTPUT [--wasm|--win64|--check|--explain|--map|--lower]' >&2
  exit 2
fi
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
source_file=$1
output_file=$2
mode=${3:-native}
compiler=${MOSAIC_NATIVE_COMPILER:-$root/build/mosaic-compiler-linux}
[ -x "$compiler" ] || { echo "native compiler missing: $compiler" >&2; exit 2; }
[ -f "$source_file" ] || { echo "Forth source missing: $source_file" >&2; exit 2; }
scratch=$(mktemp -d "${TMPDIR:-/tmp}/mosaic-forth-native.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
# Lower, map and diagnose one bounded input, even if the editor saves again.
head -c 1048577 < "$source_file" > "$scratch/original"
source_file="$scratch/original"
if [ "$(wc -c < "$source_file")" -gt 1048576 ]; then
  echo '{"schema":"mosaic.forth-native-refusal.v1","code":1,"line":1,"column":1}' >&2
  exit 1
fi
"$compiler" < "$root/native/forth_frontend.hlir" > "$scratch/frontend"
chmod 700 "$scratch/frontend"
if ! { printf '\000'; cat -- "$source_file"; } | "$scratch/frontend" > "$scratch/lowered.hlir"; then
  { printf '\002'; cat -- "$source_file"; } | "$scratch/frontend" > "$scratch/diagnostic.json"
  cat -- "$scratch/diagnostic.json" >&2
  exit 1
fi
if [ "$mode" = --explain ]; then echo 'Native accepted'; exit 0; fi
if [ "$mode" = --lower ]; then
  mkdir -p -- "$(dirname "$output_file")"
  cp -- "$scratch/lowered.hlir" "$output_file"
  echo "Native Forth lowered: $output_file"
  exit 0
fi
{ printf '\001'; cat -- "$source_file"; } | "$scratch/frontend" > "$scratch/map.json"
if [ "$mode" = --map ]; then cat -- "$scratch/map.json"; exit 0; fi
if [ "$mode" = --check ]; then echo "Native Forth accepted: $1"; exit 0; fi
if [ "$mode" = --wasm ]; then
  { printf '(target wasm)\n'; cat -- "$scratch/lowered.hlir"; } | "$compiler" > "$scratch/program"
elif [ "$mode" = --win64 ]; then
  "$compiler" < "$root/source/win64-growable-compiler-v1.hlir" > "$scratch/writer"
  chmod 700 "$scratch/writer"
  "$scratch/writer" < "$scratch/lowered.hlir" > "$scratch/program"
else
  "$compiler" < "$scratch/lowered.hlir" > "$scratch/program"
fi
mkdir -p -- "$(dirname "$output_file")"
mv -- "$scratch/program" "$output_file"
if [ "$mode" = native ]; then chmod 700 "$output_file"; fi
mv -- "$scratch/map.json" "$output_file.map.json"
echo "Native Forth built: $output_file"
