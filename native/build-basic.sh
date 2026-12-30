#!/usr/bin/env bash
# Node-free bounded BASIC -> Scheme -> Tessera build on Linux.
set -euo pipefail
if [ "$#" -lt 2 ] || [ "$#" -gt 3 ] || { [ "$#" -eq 3 ] &&
  [ "$3" != --wasm ] && [ "$3" != --win64 ] && [ "$3" != --check ] &&
  [ "$3" != --map ] && [ "$3" != --lower ] && [ "$3" != --explain ]; }; then
  echo 'usage: bash native/build-basic.sh SOURCE.bas OUTPUT [--wasm|--win64|--check|--map|--lower|--explain]' >&2
  exit 2
fi
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
source_file=$1
output_file=$2
mode=${3:-native}
compiler=${MOSAIC_NATIVE_COMPILER:-$root/build/mosaic-compiler-linux}
[ -x "$compiler" ] || { echo "native compiler missing: $compiler" >&2; exit 2; }
[ -f "$source_file" ] || { echo "BASIC source missing: $source_file" >&2; exit 2; }
scratch=$(mktemp -d "${TMPDIR:-/tmp}/mosaic-basic-native.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
# Lower, map and diagnose one bounded input, even if the editor saves again.
head -c 1048577 < "$source_file" > "$scratch/original"
source_file="$scratch/original"
if [ "$(wc -c < "$source_file")" -gt 1048576 ]; then
  if [ "$mode" = --explain ]; then
    echo '{"schema":"mosaic.basic-native-diagnostic.v1","code":1,"line":1,"column":1}' >&2
  else echo 'Native BASIC source exceeds 1 MiB' >&2; fi
  exit 1
fi
"$compiler" < "$root/native/basic_frontend.hlir" > "$scratch/frontend"
chmod 700 "$scratch/frontend"
if ! { printf '\000'; cat -- "$source_file"; } | "$scratch/frontend" > "$scratch/program.scm"; then
  if [ "$mode" = --explain ]; then
    { printf '\002'; cat -- "$source_file"; } | "$scratch/frontend" >&2
  else echo 'Native BASIC refused' >&2; fi
  exit 1
fi
{ printf '\001'; cat -- "$source_file"; } | "$scratch/frontend" > "$scratch/basic.map.json"
if [ "$mode" = --explain ]; then
  if MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-scheme.sh" \
    "$scratch/program.scm" "$scratch/unused" --explain > "$scratch/scheme.out" 2> "$scratch/scheme.diag"; then
    echo 'Native BASIC accepted'
    exit 0
  fi
  LC_ALL=C awk -v basicfile="$scratch/basic.map.json" -v diagfile="$scratch/scheme.diag" -v sourcefile="$source_file" '
    BEGIN {
      getline diag < diagfile; close(diagfile)
      if (diag !~ /"schema":"mosaic.scheme-native-diagnostic.v1"/) exit 1
      match(diag, /"code":[0-9]+/); code = substr(diag, RSTART + 7, RLENGTH - 7) + 0
      match(diag, /"column":[0-9]+/); column = substr(diag, RSTART + 9, RLENGTH - 9) + 0
      getline encoded < basicfile; close(basicfile)
      expressionMap = encoded
      sub(/^.*"expressions":\[\[/, "", expressionMap)
      sub(/\]\].*$/, "", expressionMap)
      sub(/^.*"entries":\[\[/, "", encoded); sub(/\]\].*$/, "", encoded)
      count = split(encoded, entries, /\],\[/)
      best = -1
      for (i = 1; i <= count; i++) {
        split(entries[i], fields, /,/)
        if (best < 0 || fields[1] <= column) {
          best = fields[1]; line = fields[2]; sourceColumn = fields[3]
        }
      }
      if (best < 0) exit 1
      if (code == 3 || code == 8 || code == 9) {
        expressionCount = split(expressionMap, expressions, /\],\[/)
        for (i = 1; i <= expressionCount; i++) {
          split(expressions[i], fields, /,/)
          if (fields[1] + 0 != column) continue
          offset = fields[2] - 1
          if (offset < 0) exit 1
          line = 1; start = 0
          while ((getline row < sourcefile) > 0) {
            end = start + length(row) + 1
            if (offset < end) { sourceColumn = offset - start + 1; break }
            start = end; line++
          }
          close(sourcefile)
          break
        }
      }
      printf "{\"schema\":\"mosaic.basic-native-diagnostic.v1\",\"code\":11,\"line\":%d,\"column\":%d,\"schemeCode\":%d}\n", line, sourceColumn, code > "/dev/stderr"
    }'
  exit 1
fi
MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-scheme.sh" \
  "$scratch/program.scm" "$scratch/unused" --map > "$scratch/scheme.map.json"
LC_ALL=C awk -v basicfile="$scratch/basic.map.json" -v schemefile="$scratch/scheme.map.json" '
  function parse(file, kind, encoded, entries, count, fields, i) {
    getline encoded < file; close(file)
    sub(/^.*"entries":\[\[/, "", encoded); sub(/\]\].*$/, "", encoded)
    count = split(encoded, entries, /\],\[/)
    for (i = 1; i <= count; i++) {
      split(entries[i], fields, /,/)
      if (kind == 1) {
        basicLine[fields[1]] = fields[2]
        basicColumn[fields[1]] = fields[3]
      } else {
        if (!(fields[3] in basicLine)) exit 1
        if (i > 1) printf ","
        printf "[%d,%d,%d]", fields[1], basicLine[fields[3]], basicColumn[fields[3]]
      }
    }
  }
  BEGIN {
    parse(basicfile, 1)
    printf "{\"schema\":\"mosaic.basic-native-map.v1\",\"entries\":["
    parse(schemefile, 2)
    print "]}"
  }' > "$scratch/map.json"
if [ "$mode" = --map ]; then cat -- "$scratch/map.json"; exit 0; fi
if [ "$mode" = --lower ]; then
  MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-scheme.sh" \
    "$scratch/program.scm" "$output_file" --lower
  exit 0
fi
if [ "$mode" = --check ]; then
  mkdir -p -- "$(dirname "$output_file")"
  cp -- "$scratch/map.json" "$output_file.map.json"
  echo "Native BASIC accepted: $1"
  exit 0
fi
if [ "$mode" = --explain ]; then echo 'Native BASIC accepted'; exit 0; fi
if [ "$mode" = native ]; then
  MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-scheme.sh" \
    "$scratch/program.scm" "$output_file" >/dev/null
else
  MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-scheme.sh" \
    "$scratch/program.scm" "$output_file" "$mode" >/dev/null
fi
cp -- "$scratch/map.json" "$output_file.map.json"
echo "Native BASIC built: $output_file"
