#!/usr/bin/env bash
# Node-free composition of bounded Calima functions.
set -euo pipefail
[ "$#" -eq 3 ] || { echo 'usage: build-calima-multi.sh SOURCE OUTPUT MODE' >&2; exit 2; }
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
source_file=$1
output_file=$2
mode=$3
explain_mode=0
if [ "$mode" = --explain ]; then explain_mode=1; mode=--check; fi
compiler=${MOSAIC_NATIVE_COMPILER:-$root/build/mosaic-compiler-linux}
[ -x "$compiler" ] || { echo "native compiler missing: $compiler" >&2; exit 2; }
[ -f "$source_file" ] || { echo "Calima source missing: $source_file" >&2; exit 2; }
case "$mode" in native|--wasm|--win64|--check|--lower|--exprmap|--exprspans|--inspect|--inspect-spans) ;; *)
  echo 'unknown multi-function Calima mode' >&2; exit 2 ;;
esac
scratch=$(mktemp -d "${TMPDIR:-/tmp}/mosaic-calima-multi.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
source_file="$scratch/input.calima"
head -c 65537 -- "$1" > "$source_file"
if [ "$(wc -c < "$source_file")" -gt 65536 ]; then
  if [ "$explain_mode" -eq 1 ]; then echo '{"schema":"mosaic.calima-native-diagnostic.v1","code":1,"line":1,"column":1}' >&2
  else echo 'multi-function Calima slice exceeds 65536 source bytes' >&2; fi
  exit 1
fi
unknown_location() {
  echo '{"schema":"mosaic.calima-native-diagnostic.v1","code":8,"line":0,"column":0}' >&2
  exit 1
}
emit_byte() { printf '%b' "\\$(printf '%03o' "$1")"; }
frontend_input() {
  local part=$1 map_mode=$2
  local signed=${call_metadata[$part]}
  local tag=$((map_mode + 4 * signed))
  # The diagnostic normalizer reads ordinary source and signature frames.
  if [ "${3:-}" != raw ]; then
    if [ "$part" -ne "$entry" ]; then
      if [ "$map_mode" -eq 12 ]; then tag=$((25 + signed)); else tag=$((17 + tag)); fi
    elif [ "$map_mode" -eq 0 ]; then tag=$((27 + signed)); fi
  fi
  if [ "$tag" -ne 0 ]; then emit_byte "$tag"; fi
  if [ "$signed" -eq 1 ]; then tail -c +2 "$scratch/call-metadata$part"; fi
  cat -- "$scratch/part$part.calima"
}
"$compiler" < "$root/native/calima_pilot.hlir" > "$scratch/frontend"
chmod 700 "$scratch/frontend"
{ emit_byte 29; cat -- "$source_file"; } | "$scratch/frontend" > "$scratch/index"
mapfile -t rows < "$scratch/index"
if [[ "${rows[0]}" == "{"* ]]; then
  if [ "$explain_mode" -eq 1 ]; then cat "$scratch/index" >&2
  else echo 'Calima function or stream declarations refused' >&2; fi
  exit 1
fi
entry=${rows[0]}
function_count=$((${#rows[@]} - 1))
[ "$function_count" -ge 2 ] && [ "$entry" -lt "$function_count" ] || {
  echo 'Invalid Calima file index' >&2; exit 1;
}
emit_byte 14 > "$scratch/cell-counts"
for ((i=0; i<function_count; i++)); do
  read -r start line refs <<< "${rows[i+1]}"
  header_lines[$i]=$line
  if [ "$i" -eq 0 ]; then start=0; fi
  if [ "$((i+1))" -lt "$function_count" ]; then
    end=${rows[i+2]%% *}
    dd if="$source_file" bs=65536 iflag=skip_bytes,count_bytes skip="$start" count="$((end-start))" status=none > "$scratch/part$i.calima"
  else
    tail -c "+$((start+1))" "$source_file" > "$scratch/part$i.calima"
  fi
  call_metadata[$i]=0
  metadata_size[$i]=0
  if [ -n "$refs" ]; then
    read -ra ids <<< "$refs"
    callee_count=${#ids[@]}
    call_metadata[$i]=1
    signatures=()
    for j in "${ids[@]}"; do signatures+=("$scratch/signature$j"); done
    {
      emit_byte 4
      if [ "$callee_count" -gt 255 ]; then
        emit_byte 0
        emit_byte "$((callee_count % 256))"
        emit_byte "$((callee_count / 256))"
      else emit_byte "$callee_count"; fi
      cat -- "${signatures[@]}"
    } > "$scratch/call-metadata$i"
    metadata_size[$i]=$(wc -c < "$scratch/call-metadata$i")
  fi
  if ! { emit_byte 30; frontend_input "$i" 0; } | "$scratch/frontend" > "$scratch/part.out"; then
    if [ "$explain_mode" -eq 1 ]; then
      if ! frontend_input "$i" 12 | "$scratch/frontend" > "$scratch/diagnostic.json"; then
        "$compiler" < "$root/native/calima_diagnostic.hlir" > "$scratch/diagnostic"
        "$compiler" < "$root/native/calima_diagnostic_lines.hlir" > "$scratch/lines"
        chmod 700 "$scratch/diagnostic" "$scratch/lines"
        frontend_input "$i" 0 raw | "$scratch/lines" > "$scratch/normalized.calima"
        "$scratch/diagnostic" < "$scratch/normalized.calima" > "$scratch/diagnostic.json"
      fi
      if [ -s "$scratch/diagnostic.json" ]; then
        code=$(LC_ALL=C sed -n 's/.*"code":\([0-9][0-9]*\).*/\1/p' "$scratch/diagnostic.json")
        line=$(LC_ALL=C sed -n 's/.*"line":\([0-9][0-9]*\).*/\1/p' "$scratch/diagnostic.json")
        column=$(LC_ALL=C sed -n 's/.*"column":\([0-9][0-9]*\).*/\1/p' "$scratch/diagnostic.json")
        if [ -n "$code" ] && [ -n "$line" ] && [ -n "$column" ] && [ "$line" -gt 0 ]; then
          if [ "$i" -gt 0 ]; then line=$((line + header_lines[i] - 1)); fi
          printf '{"schema":"mosaic.calima-native-diagnostic.v1","code":%d,"line":%d,"column":%d}\n' \
            "$code" "$line" "$column" >&2
          exit 1
        fi
      fi
      unknown_location
    fi
    exit 1
  fi
  # By way of files: tail may write in two parts, and a reader that has stopped ends the script (141).
  tail -c 9 "$scratch/part.out" > "$scratch/part.end"
  size=$(od -An -tu1 -N1 "$scratch/part.end")
  [ "$size" -ge 5 ] && [ "$size" -le 64 ] || { echo 'Invalid Calima signature' >&2; exit 1; }
  head -c "-$((size+9))" "$scratch/part.out" > "$scratch/lowered$i.hlir"
  tail -c "$((size+9))" "$scratch/part.out" > "$scratch/part.end"
  head -c "$size" "$scratch/part.end" > "$scratch/signature$i"
  tail -c 8 "$scratch/part.out" >> "$scratch/cell-counts"
  LC_ALL=C grep -q '^  (fn c_' "$scratch/lowered$i.hlir" &&
    LC_ALL=C grep -q '^  (fn main ' "$scratch/lowered$i.hlir" || {
      echo 'Native function section missing' >&2; exit 1;
    }
done
"$scratch/frontend" < "$scratch/cell-counts" > "$scratch/allowed"
if ! printf '\001' | cmp -s - "$scratch/allowed"; then
  if [ "$explain_mode" -eq 1 ]; then
    printf '{"schema":"mosaic.calima-native-diagnostic.v1","code":7,"line":%d,"column":1}\n' "${header_lines[$entry]}" >&2
  else
    echo 'Calima file exceeds 4000000 cells' >&2
  fi
  exit 1
fi
arena_count=0
for ((i=0; i<function_count; i++)); do
  : > "$scratch/arena$i.tsv"
  while IFS= read -r old; do
    arena_count=$((arena_count + 1))
    printf '%s\t%s\n' "$old" "a${arena_count}_${old#*_}" >> "$scratch/arena$i.tsv"
  done < <(LC_ALL=C sed -n 's/^  (arena \(a[0-9][0-9]*_[a-z][a-z0-9_]*\) .*/\1/p' "$scratch/lowered$i.hlir")
  cp -- "$scratch/lowered$i.hlir" "$scratch/shifted$i.hlir"
  while IFS=$'\t' read -r old new; do
    LC_ALL=C sed -i "s/\\<$old\\>/$new/g" "$scratch/shifted$i.hlir"
  done < "$scratch/arena$i.tsv"
done
LC_ALL=C awk '/^  \(arena |^  \(fn c_/ { exit } { print }' "$scratch/shifted$entry.hlir" > "$scratch/combined.hlir"
for ((i=0; i<function_count; i++)); do
  LC_ALL=C awk '/^  \(arena / { print }' "$scratch/shifted$i.hlir" >> "$scratch/combined.hlir"
done
for ((i=0; i<function_count; i++)); do
  LC_ALL=C awk '/^  \(fn c_/ { inside=1 } /^  \(fn main / { inside=0 } inside { print }' \
    "$scratch/shifted$i.hlir" >> "$scratch/combined.hlir"
done
LC_ALL=C awk '/^  \(fn main / { inside=1 } inside { print }' \
  "$scratch/shifted$entry.hlir" >> "$scratch/combined.hlir"
[ "$(wc -c < "$scratch/combined.hlir")" -le 262144 ] || {
  if [ "$explain_mode" -eq 1 ]; then unknown_location; fi
  echo 'composed Tessera exceeds 262144-byte Native composer limit' >&2; exit 1;
}
if [ "$explain_mode" -eq 0 ]; then mkdir -p -- "$(dirname "$output_file")"; fi
if [ "$mode" = --lower ]; then
  cp -- "$scratch/combined.hlir" "$output_file"
  echo "Native Calima lowered: $output_file"
  exit 0
fi
for ((i=0; i<function_count; i++)); do
  generated_line[$i]=$(LC_ALL=C grep -n '^  (fn c_' "$scratch/combined.hlir" | sed -n "$((i + 1))s/:.*//p")
  original_line[$i]=$(LC_ALL=C grep -n '^  (fn c_' "$scratch/lowered$i.hlir" | sed -n '1s/:.*//p')
  generated_byte[$i]=$(LC_ALL=C grep -bo '^  (fn c_' "$scratch/combined.hlir" | sed -n "$((i + 1))s/:.*//p")
  original_byte[$i]=$(LC_ALL=C grep -bo '^  (fn c_' "$scratch/lowered$i.hlir" | sed -n '1s/:.*//p')
  [ -n "${generated_line[$i]}" ] && [ -n "${original_line[$i]}" ] &&
    [ -n "${generated_byte[$i]}" ] && [ -n "${original_byte[$i]}" ] || {
      echo 'Native function offsets missing' >&2; exit 1;
    }
done
line_count=0
byte_count=0
for ((i=0; i<function_count; i++)); do
  source_lines[$i]=$line_count
  source_bytes[$i]=$((byte_count - (${metadata_size[$i]} > 0 ? ${metadata_size[$i]} - 1 : 0)))
  line_count=$((line_count + $(wc -l < "$scratch/part$i.calima")))
  byte_count=$((byte_count + $(wc -c < "$scratch/part$i.calima")))
done
if [[ "$mode" = --expr* || "$mode" = --inspect* ]]; then
  if [[ "$mode" = --exprspans || "$mode" = --inspect-spans ]]; then
    map_mode=3; header=MCEXPR02; fields=4
  else
    map_mode=2; header=MCEXPR01; fields=2
  fi
  printf '%s\n' "$header" > "$scratch/expressions.csv"
  for ((i=0; i<function_count; i++)); do
    frontend_input "$i" "$map_mode" | "$scratch/frontend" > "$scratch/expr$i.csv"
    [ "$(head -n 1 "$scratch/expr$i.csv")" = "$header" ] || { echo 'Native expression map header differs' >&2; exit 1; }
    LC_ALL=C awk -F, -v generated="${generated_byte[$i]}" \
      -v original="${original_byte[$i]}" -v lowered="$scratch/lowered$i.hlir" \
      -v mapping="$scratch/arena$i.tsv" -v source="${source_bytes[$i]}" \
      -v fields="$fields" '
      function word(c) { return c ~ /[[:alnum:]_]/ }
      function correction(position, j, section, cursor, found, at, before, after, change) {
        section = substr(text, original + 1, position - original)
        change = 0
        for (j = 1; j <= names; j++) {
          cursor = 1
          while (cursor <= length(section)) {
            found = index(substr(section, cursor), old[j])
            if (!found) break
            at = cursor + found - 1
            before = at > 1 ? substr(section, at - 1, 1) : ""
            after = substr(section, at + length(old[j]), 1)
            if (!word(before) && !word(after)) change += length(new[j]) - length(old[j])
            cursor = at + length(old[j])
          }
        }
        return change
      }
      BEGIN {
        while ((getline row < lowered) > 0) text = text row "\n"
        close(lowered)
        while ((getline row < mapping) > 0) {
          split(row, pair, /\t/)
          old[++names] = pair[1]; new[names] = pair[2]
        }
        close(mapping)
      }
      NR == 1 { next }
      NF != fields { exit 1 }
      NF == 2 { printf "%d,%d\n", $1 - original + generated + correction($1), $2 + source }
      NF == 4 { printf "%d,%d,%d,%d\n", $1 - original + generated + correction($1), $2 + source, $3 + source, $4 + source }
    ' "$scratch/expr$i.csv" >> "$scratch/expressions.csv"
  done
  if [[ "$mode" = --expr* ]]; then
    cp -- "$scratch/expressions.csv" "$output_file"
    echo "Native Calima expression map: $output_file"
    exit 0
  fi
fi
: > "$scratch/map-rows.tsv"
for ((i=0; i<function_count; i++)); do
  frontend_input "$i" 1 | "$scratch/frontend" > "$scratch/map$i.json"
  LC_ALL=C grep -Fq '"schema":"mosaic.calima-native-map.v1"' "$scratch/map$i.json" || {
    echo 'Native Calima source map schema differs' >&2; exit 1;
  }
  LC_ALL=C awk -v generated="$((${generated_line[$i]} - ${original_line[$i]}))" \
    -v source="${source_lines[$i]}" '
    {
      encoded = $0
      while (match(encoded, /"generatedLine":[0-9]+,"sourceLine":[0-9]+,"sourceColumn":[0-9]+/)) {
        triple = substr(encoded, RSTART, RLENGTH)
        split(triple, fields, /[:,]/)
        printf "%d\t%d\t%d\n", fields[2] + generated, fields[4] + source, fields[6]
        encoded = substr(encoded, RSTART + RLENGTH)
      }
    }' "$scratch/map$i.json" >> "$scratch/map-rows.tsv"
done
map_output="$output_file.map.json"
if [ "$explain_mode" -eq 1 ]; then map_output="$scratch/map.json"; fi
LC_ALL=C awk -F '\t' '
  BEGIN { printf "{\"schema\":\"mosaic.calima-native-map.v1\",\"lineMap\":[" }
  { if (NR > 1) printf ","; printf "{\"generatedLine\":%d,\"sourceLine\":%d,\"sourceColumn\":%d}", $1, $2, $3 }
  END { printf "]}" }
' "$scratch/map-rows.tsv" > "$map_output"
if [[ "$mode" = --inspect* ]]; then
  cp -- "$scratch/combined.hlir" "$output_file"
  cp -- "$scratch/expressions.csv" "$output_file.expr.csv"
  exit 0
fi
if [ "$mode" = --check ]; then
  if [ "$explain_mode" -eq 1 ]; then echo 'Native Calima accepted'
  else echo "Native Calima accepted: $1"; fi
  exit 0
fi
if [ "$mode" = --wasm ]; then
  { printf '(target wasm)\n'; cat "$scratch/combined.hlir"; } | "$compiler" > "$scratch/program"
elif [ "$mode" = --win64 ]; then
  "$compiler" < "$root/source/win64-growable-compiler-v1.hlir" > "$scratch/writer"
  chmod 700 "$scratch/writer"
  "$scratch/writer" < "$scratch/combined.hlir" > "$scratch/program"
else
  "$compiler" < "$scratch/combined.hlir" > "$scratch/program"
fi
cp -- "$scratch/program" "$output_file"
chmod 700 "$output_file"
echo "Native Calima built: $output_file"
