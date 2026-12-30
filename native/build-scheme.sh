#!/usr/bin/env bash
# Node-free Native Scheme lowering and build on Linux.
set -euo pipefail
if [ "$#" -lt 2 ] || [ "$#" -gt 3 ] || { [ "$#" -eq 3 ] &&
  [ "$3" != --wasm ] && [ "$3" != --win64 ] && [ "$3" != --check ] &&
  [ "$3" != --map ] && [ "$3" != --lower ] && [ "$3" != --explain ]; }; then
  echo 'usage: bash native/build-scheme.sh SOURCE.scm OUTPUT [--wasm|--win64|--check|--map|--lower|--explain]' >&2
  exit 2
fi
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
source_file=$1
output_file=$2
mode=${3:-native}
compiler=${MOSAIC_NATIVE_COMPILER:-$root/build/mosaic-compiler-linux}
[ -x "$compiler" ] || { echo "native compiler missing: $compiler" >&2; exit 2; }
[ -f "$source_file" ] || { echo "Scheme source missing: $source_file" >&2; exit 2; }
scratch=$(mktemp -d "${TMPDIR:-/tmp}/mosaic-scheme-native.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
# Lower, map and diagnose one bounded input, even if the editor saves again.
head -c 2097153 < "$source_file" > "$scratch/original"
source_file="$scratch/original"
if [ "$(wc -c < "$source_file")" -gt 2097152 ]; then
  if [ "$mode" = --explain ]; then
    echo '{"schema":"mosaic.scheme-native-diagnostic.v1","code":1,"line":1,"column":1}' >&2
  else echo 'Native Scheme source exceeds 2 MiB' >&2; fi
  exit 1
fi
"$compiler" < "$root/native/scheme_frontend.hlir" > "$scratch/frontend"
chmod 700 "$scratch/frontend"
if ! { printf '\000'; cat -- "$source_file"; } | "$scratch/frontend" > "$scratch/lowered.hlir"; then
  if [ "$mode" = --explain ]; then
    { printf '\002'; cat -- "$source_file"; } | "$scratch/frontend" >&2
  else echo 'Native Scheme refused (exit 13)' >&2; fi
  exit 1
fi
if [ "$mode" = --explain ]; then echo 'Native Scheme accepted'; exit 0; fi
if [ "$mode" = --lower ]; then
  mkdir -p -- "$(dirname "$output_file")"
  cp -- "$scratch/lowered.hlir" "$output_file"
  echo "Native Scheme lowered: $output_file"
  exit 0
fi
{ printf '\001'; cat -- "$source_file"; } | "$scratch/frontend" > "$scratch/map.json"
if [ "$mode" = --map ]; then cat -- "$scratch/map.json"; exit 0; fi
if [ "$mode" = --check ]; then echo "Native Scheme accepted: $1"; exit 0; fi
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
echo "Native Scheme built: $output_file"
