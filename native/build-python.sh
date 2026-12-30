#!/usr/bin/env bash
# Node-free checked-integer Python profile pilot through Native Calima.
set -euo pipefail
if [ "$#" -lt 2 ] || [ "$#" -gt 3 ] || { [ "$#" -eq 3 ] &&
  [ "$3" != --wasm ] && [ "$3" != --win64 ] && [ "$3" != --check ] &&
  [ "$3" != --lower ] && [ "$3" != --calima ] && [ "$3" != --explain ]; }; then
  echo 'usage: bash native/build-python.sh SOURCE.py OUTPUT [--wasm|--win64|--check|--lower|--calima|--explain]' >&2
  exit 2
fi
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
source_file=$1
output_file=$2
mode=${3:-native}
compiler=${MOSAIC_NATIVE_COMPILER:-$root/build/mosaic-compiler-linux}
[ -x "$compiler" ] || { echo "native compiler missing: $compiler" >&2; exit 2; }
[ -f "$source_file" ] || { echo "Python source missing: $source_file" >&2; exit 2; }
source "$root/native/profile-source-bound.sh"
scratch=$(mktemp -d "${TMPDIR:-/tmp}/mosaic-python-native.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
read_native_profile_file "$source_file" Python "$mode" "$scratch/profile.input" || exit 1
source_file="$scratch/profile.input"
"$compiler" < "$root/native/python_profile_frontend.hlir" > "$scratch/python-frontend"
chmod 700 "$scratch/python-frontend"
if [ "$mode" = --explain ]; then
  if "$scratch/python-frontend" < "$source_file" > "$scratch/prefix.calima"; then
    :
  else
    status=$?
    if [ "$status" -ne 13 ]; then
      echo "Native Python profile pilot refused source (exit $status)" >&2
      exit 1
    fi
    "$compiler" < "$root/native/python_profile_diagnostic.hlir" > "$scratch/python-diagnostic"
    chmod 700 "$scratch/python-diagnostic"
    "$scratch/python-diagnostic" < "$source_file" > "$scratch/python-diagnostic.json"
    cat "$scratch/python-diagnostic.json" >&2
    exit 1
  fi
  if MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-calima.sh" --checked-profile \
    "$scratch/prefix.calima" "$output_file" --explain > "$scratch/calima.out" 2> "$scratch/calima.err"; then
    echo 'Native Python accepted'
    exit 0
  fi
  bash "$root/native/profile-origin.sh" Python "$source_file" \
    "$scratch/prefix.calima" --diagnostic "$scratch/calima.err"
  exit $?
fi
if ! "$scratch/python-frontend" < "$source_file" > "$scratch/program.calima"; then
  echo 'Native Python profile pilot refused source' >&2
  exit 1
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
