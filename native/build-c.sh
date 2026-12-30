#!/usr/bin/env bash
# Node-free checked-integer C expression pilot through Native Calima.
set -euo pipefail
if [ "$#" -lt 2 ] || [ "$#" -gt 3 ] || { [ "$#" -eq 3 ] &&
  [ "$3" != --wasm ] && [ "$3" != --win64 ] && [ "$3" != --check ] &&
  [ "$3" != --lower ] && [ "$3" != --calima ] && [ "$3" != --explain ]; }; then
  echo 'usage: bash native/build-c.sh SOURCE.c OUTPUT [--wasm|--win64|--check|--lower|--calima|--explain]' >&2
  exit 2
fi
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
source_file=$1
output_file=$2
mode=${3:-native}
compiler=${MOSAIC_NATIVE_COMPILER:-$root/build/mosaic-compiler-linux}
[ -x "$compiler" ] || { echo "native compiler missing: $compiler" >&2; exit 2; }
[ -f "$source_file" ] || { echo "C source missing: $source_file" >&2; exit 2; }
source "$root/native/profile-source-bound.sh"
scratch=$(mktemp -d "${TMPDIR:-/tmp}/mosaic-c-native.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
read_native_profile_file "$source_file" C "$mode" "$scratch/profile.input" || exit 1
source_file="$scratch/profile.input"
"$compiler" < "$root/native/c_profile_frontend.hlir" > "$scratch/c-frontend"
chmod 700 "$scratch/c-frontend"
if "$scratch/c-frontend" < "$source_file" > "$scratch/program.calima"; then
  :
else
  status=$?
  if [ "$mode" = --explain ] && [ "$status" -eq 13 ]; then
    "$compiler" < "$root/native/c_profile_diagnostic.hlir" > "$scratch/c-diagnostic"
    chmod 700 "$scratch/c-diagnostic"
    "$scratch/c-diagnostic" < "$source_file" > "$scratch/c-diagnostic.json"
    cat "$scratch/c-diagnostic.json" >&2
  else
    echo "Native C expression pilot refused source (exit $status)" >&2
  fi
  exit 1
fi
if [ "$mode" = --explain ]; then
  if MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-calima.sh" \
    "$scratch/program.calima" "$output_file" --explain > "$scratch/calima.out" 2> "$scratch/calima.err"; then
    echo 'Native C accepted'
    exit 0
  fi
  bash "$root/native/profile-origin.sh" C "$source_file" \
    "$scratch/program.calima" --diagnostic "$scratch/calima.err"
  exit $?
fi
if [ "$mode" = --calima ]; then
  mkdir -p -- "$(dirname "$output_file")"
  cp -- "$scratch/program.calima" "$output_file"
  exit 0
fi
if [ "$mode" = native ]; then
  MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-calima.sh" \
    "$scratch/program.calima" "$output_file"
else
  MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-calima.sh" \
    "$scratch/program.calima" "$output_file" "$mode"
fi
