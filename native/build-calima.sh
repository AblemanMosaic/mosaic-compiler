#!/usr/bin/env bash
# Node-free pipeline for the admitted Native Calima slice on Linux.
set -euo pipefail
profile=0
if [ "${1:-}" = --checked-profile ]; then profile=1; shift; fi
usage() {
  echo 'usage: bash native/build-calima.sh SOURCE.calima OUTPUT [--wasm|--win64|--check|--lower|--exprmap|--exprspans|--inspect|--inspect-spans|--explain]' >&2
  exit 2
}
[ "$#" -eq 2 ] || [ "$#" -eq 3 ] || usage
if [ "$#" -eq 3 ]; then
  case "$3" in --wasm|--win64|--check|--lower|--exprmap|--exprspans|--inspect|--inspect-spans|--explain) ;; *) usage ;; esac
fi
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
source_file=$1
output_file=$2
mode=${3:-native}
compiler=${MOSAIC_NATIVE_COMPILER:-$root/build/mosaic-compiler-linux}
if [ ! -x "$compiler" ]; then echo "native compiler missing: $compiler" >&2; exit 2; fi
if [ ! -f "$source_file" ]; then echo "Calima source missing: $source_file" >&2; exit 2; fi
# Dispatch, lowering, diagnostics and maps must see the same bytes.
scratch=$(mktemp -d "${TMPDIR:-/tmp}/mosaic-calima-native.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
source_file="$scratch/input.calima"
head -c 65537 -- "$1" > "$source_file"
case "$(LC_ALL=C od -An -tu1 -N1 -- "$source_file" | tr -d ' ')" in
  [0-8]|11|12|1[4-9]|2[0-9]|30)
    if [ "$mode" = --explain ]; then
      echo '{"schema":"mosaic.calima-native-diagnostic.v1","code":2,"line":1,"column":1}' >&2
    else
      echo 'Calima source starts with a reserved control byte' >&2
    fi
    exit 1 ;;
esac
headers=$(LC_ALL=C tr '\r' '\n' < "$source_file" | LC_ALL=C grep -c '^function ' || true)
if [ "$(wc -c < "$source_file")" -gt 65536 ]; then
  if [ "$mode" = --explain ]; then
    echo '{"schema":"mosaic.calima-native-diagnostic.v1","code":1,"line":1,"column":1}' >&2
  elif [ "$headers" -gt 1 ]; then
    echo 'multi-function Calima slice exceeds 65536 source bytes' >&2
  else
    echo 'single-function Calima slice exceeds 65536 source bytes' >&2
  fi
  exit 1
fi
if [ "$mode" = --explain ]; then
  # The locator reads the whole file as the reference does. It writes nothing for an admitted one.
  "$compiler" < "$root/native/calima_diagnostic.hlir" > "$scratch/diagnostic"
  chmod 700 "$scratch/diagnostic"
  "$scratch/diagnostic" < "$source_file" > "$scratch/diagnostic.json"
  if [ -s "$scratch/diagnostic.json" ]; then cat "$scratch/diagnostic.json" >&2; exit 1; fi
fi
if [ "$headers" -gt 1 ]; then
  if [ "$mode" = --check ]; then
    bash "$root/native/build-calima-multi.sh" "$source_file" "$output_file" "$mode" >/dev/null
    echo "Native Calima accepted: $1"
    exit 0
  fi
  bash "$root/native/build-calima-multi.sh" "$source_file" "$output_file" "$mode"
  exit $?
fi
"$compiler" < "$root/native/calima_pilot.hlir" > "$scratch/frontend"
chmod 700 "$scratch/frontend"
request=$source_file
if [ "$profile" = 1 ]; then
  request="$scratch/profile"
  { printf '\010'; cat -- "$source_file"; } > "$request"
fi
if "$scratch/frontend" < "$request" > "$scratch/lowered.hlir"; then
  :
else
  status=$?
  if [ "$profile" = 1 ] && [ "$status" = 14 ]; then
    if [ "$mode" = --explain ]; then
      { printf '\013'; cat -- "$source_file"; } | "$scratch/frontend" >&2
    else
      echo 'Checked-integer profile exceeds 100000 worst-case steps' >&2
    fi
    exit 1
  fi
  if [ "$mode" = --explain ]; then
    # Refused here and not by the locator: there is no location to give.
    echo '{"schema":"mosaic.calima-native-diagnostic.v1","code":8,"line":0,"column":0}' >&2
  fi
  exit 1
fi
if [ "$mode" = --explain ]; then echo 'Native Calima accepted'; exit 0; fi
if [ "$mode" = --lower ]; then
  mkdir -p -- "$(dirname "$output_file")"
  mv -- "$scratch/lowered.hlir" "$output_file"
  echo "Native Calima lowered: $output_file"
  exit 0
fi
if [[ "$mode" = --exprmap || "$mode" = --exprspans || "$mode" = --inspect || "$mode" = --inspect-spans ]]; then
  if [[ "$mode" = --exprspans || "$mode" = --inspect-spans ]]; then prefix='\003'; else prefix='\002'; fi
  { printf "$prefix"; cat -- "$source_file"; } | "$scratch/frontend" > "$scratch/expressions.tsv"
  if [[ "$mode" = --expr* ]]; then
    mkdir -p -- "$(dirname "$output_file")"
    mv -- "$scratch/expressions.tsv" "$output_file"
    echo "Native Calima expression map: $output_file"
    exit 0
  fi
fi
{ printf '\001'; cat -- "$source_file"; } | "$scratch/frontend" > "$scratch/map.json"
if [[ "$mode" = --inspect* ]]; then
  mkdir -p -- "$(dirname "$output_file")"
  mv -- "$scratch/lowered.hlir" "$output_file"
  mv -- "$scratch/expressions.tsv" "$output_file.expr.csv"
  mv -- "$scratch/map.json" "$output_file.map.json"
  exit 0
fi
if [ "$mode" != --check ]; then
  if [ "$mode" = --wasm ]; then
    { printf '(target wasm)\n'; cat "$scratch/lowered.hlir"; } | "$compiler" > "$scratch/program"
  elif [ "$mode" = --win64 ]; then
    "$compiler" < "$root/source/win64-growable-compiler-v1.hlir" > "$scratch/writer"
    chmod 700 "$scratch/writer"
    "$scratch/writer" < "$scratch/lowered.hlir" > "$scratch/program"
  else
    "$compiler" < "$scratch/lowered.hlir" > "$scratch/program"
  fi
  mkdir -p -- "$(dirname "$output_file")"
  mv -- "$scratch/program" "$output_file"
  chmod 700 "$output_file"
fi
mkdir -p -- "$(dirname "$output_file")"
mv -- "$scratch/map.json" "$output_file.map.json"
if [ "$mode" = --check ]; then echo "Native Calima accepted: $1"; else echo "Native Calima built: $output_file"; fi
