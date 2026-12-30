#!/usr/bin/env bash
# Node-free checked-integer Haskell expression pilot through Native Calima.
set -euo pipefail
if [ "$#" -lt 2 ] || [ "$#" -gt 3 ] || { [ "$#" -eq 3 ] &&
  [ "$3" != --wasm ] && [ "$3" != --win64 ] && [ "$3" != --check ] &&
  [ "$3" != --lower ] && [ "$3" != --calima ] && [ "$3" != --explain ]; }; then
  echo 'usage: bash native/build-haskell.sh SOURCE.hs OUTPUT [--wasm|--win64|--check|--lower|--calima|--explain]' >&2
  exit 2
fi
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
source_file=$1
output_file=$2
mode=${3:-native}
compiler=${MOSAIC_NATIVE_COMPILER:-$root/build/mosaic-compiler-linux}
[ -x "$compiler" ] || { echo "native compiler missing: $compiler" >&2; exit 2; }
[ -f "$source_file" ] || { echo "Haskell source missing: $source_file" >&2; exit 2; }
source "$root/native/profile-source-bound.sh"
scratch=$(mktemp -d "${TMPDIR:-/tmp}/mosaic-haskell-native.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
read_native_profile_file "$source_file" Haskell "$mode" "$scratch/profile.input" || exit 1
source_file="$scratch/profile.input"
"$compiler" < "$root/native/haskell_profile_frontend.hlir" > "$scratch/haskell-frontend"
chmod 700 "$scratch/haskell-frontend"
if "$scratch/haskell-frontend" < "$source_file" > "$scratch/program.calima"; then
  :
else
  status=$?
  if [ "$mode" = --explain ] && [ "$status" -eq 13 ]; then
    "$compiler" < "$root/native/haskell_profile_diagnostic.hlir" > "$scratch/haskell-diagnostic"
    chmod 700 "$scratch/haskell-diagnostic"
    "$scratch/haskell-diagnostic" < "$source_file" > "$scratch/haskell-diagnostic.json"
    cat "$scratch/haskell-diagnostic.json" >&2
  else
    echo "Native Haskell expression pilot refused source (exit $status)" >&2
  fi
  exit 1
fi
if [ "$mode" = --explain ]; then
  if MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-calima.sh" --checked-profile \
    "$scratch/program.calima" "$output_file" --explain > "$scratch/calima.out" 2> "$scratch/calima.err"; then
    echo 'Native Haskell accepted'
    exit 0
  fi
  bash "$root/native/haskell-diagnostic.sh" "$source_file" \
    "$scratch/program.calima" "$scratch/calima.err"
  exit $?
fi
if [ "$mode" = --calima ]; then
  mkdir -p -- "$(dirname "$output_file")"
  cp -- "$scratch/program.calima" "$output_file"
  exit 0
fi
if [ "$mode" = native ]; then
  MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-calima.sh" --checked-profile \
    "$scratch/program.calima" "$output_file"
else
  MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-calima.sh" --checked-profile \
    "$scratch/program.calima" "$output_file" "$mode"
fi
