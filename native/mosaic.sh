#!/usr/bin/env bash
# Node-free host orchestration for Tessera and the admitted Native Calima slice.
set -euo pipefail
usage() {
  echo 'usage: bash native/mosaic.sh build|check|run|inspect|explain SOURCE [-o OUTPUT] [--target linux|win64|wasm] [--input FILE] [--spans] [--trusted-native-exec]' >&2
  exit 2
}
[ "$#" -ge 2 ] || usage
mode=$1
source_file=$2
original_source=$source_file
shift 2
case "$mode" in build|check|run|inspect|explain) ;; *) usage ;; esac
target=linux
output_file=
input_file=
trusted=0
spans=0
profile_inspect=()
while [ "$#" -gt 0 ]; do
  case "$1" in
    -o) [ "$#" -ge 2 ] || usage; output_file=$2; shift 2 ;;
    --target) [ "$#" -ge 2 ] || usage; target=$2; shift 2 ;;
    --input) [ "$#" -ge 2 ] || usage; input_file=$2; shift 2 ;;
    --trusted-native-exec) trusted=1; shift ;;
    --spans) spans=1; shift ;;
    --profile-inspect) profile_inspect=(--checked-profile); shift ;;
    *) usage ;;
  esac
done
case "$target" in linux|win64|wasm) ;; *) usage ;; esac
[ -f "$source_file" ] || { echo "source missing: $source_file" >&2; exit 2; }
[ "$mode" != build ] || [ -n "$output_file" ] || usage
[ "$mode" = build ] || [ -z "$output_file" ] || usage
[ "$mode" = run ] || [ -z "$input_file" ] || usage
language=
case "$source_file" in
  *.go) language=Go ;;
  *.rs) language=Rust ;;
  *.py) language=Python ;;
  *.c) language=C ;;
  *.hs) language=Haskell ;;
esac
[ "$spans" -eq 0 ] || { [ "$mode" = inspect ] && [[ "$source_file" == *.calima || -n "$language" ]]; } || usage
[ "$mode" != run ] || [ "$target" = linux ] || usage
[ -z "$input_file" ] || [ -f "$input_file" ] || { echo "input missing: $input_file" >&2; exit 2; }
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
compiler=${MOSAIC_NATIVE_COMPILER:-$root/build/mosaic-compiler-linux}
[ -x "$compiler" ] || { echo "native compiler missing: $compiler" >&2; exit 2; }
scratch=$(mktemp -d "${TMPDIR:-/tmp}/mosaic-native-cli.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
# Inspect joins separate lowering and mapping passes. Keep the first excess
# byte so the frontend still diagnoses oversized input.
if [ "$mode" = inspect ]; then
  case "$source_file" in
    *.go|*.rs|*.py|*.c|*.hs) limit=4096 ;;
    *.forth|*.cob|*.bas) limit=1048576 ;;
    *.scm) limit=2097152 ;;
    *.calima) limit=65536 ;;
    *) limit=0 ;;
  esac
  if ((limit)); then
    source_file="$scratch/original.${original_source##*.}"
    head -c "$((limit + 1))" < "$original_source" > "$source_file"
  fi
fi
if [ "$mode" = inspect ] && [ -n "$language" ]; then
  switches=()
  if [ "$language" != C ]; then switches+=(--profile-inspect); fi
  if [ "$spans" -eq 1 ]; then switches+=(--spans); fi
  MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-${language,,}.sh" \
    "$source_file" "$scratch/profile.calima" --calima >/dev/null
  MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/mosaic.sh" inspect \
    "$scratch/profile.calima" --target "$target" "${switches[@]}" > "$scratch/profile.tsv"
  bash "$root/native/profile-origin.sh" "$language" "$source_file" "$scratch/profile.calima" "$scratch/profile.tsv"
  exit 0
fi
if [[ "$source_file" == *.forth || "$source_file" == *.cob || "$source_file" == *.scm || "$source_file" == *.bas ]]; then
  profile=forth
  if [[ "$source_file" == *.cob ]]; then profile=cobol; fi
  if [[ "$source_file" == *.scm ]]; then profile=scheme; fi
  if [[ "$source_file" == *.bas ]]; then profile=basic; fi
  if [ "$mode" = explain ]; then
    if MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-$profile.sh" "$source_file" "$scratch/program" --explain; then
      exit 0
    else
      exit $?
    fi
  fi
  if [ "$mode" = inspect ]; then
    MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-$profile.sh" "$source_file" "$scratch/lowered.hlir" --lower >/dev/null
    MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-$profile.sh" "$source_file" "$scratch/program" --map > "$scratch/forth-map.json"
    MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/mosaic.sh" inspect "$scratch/lowered.hlir" --target "$target" > "$scratch/map2.tsv"
    printf 'kind\tgeneratedLine\tsourceLine\tsourceColumn\tfrom\tto\n'
    LC_ALL=C awk -F '\t' -v mapfile="$scratch/forth-map.json" '
      BEGIN {
        getline encoded < mapfile; close(mapfile)
        sub(/^.*"entries":\[\[/, "", encoded); sub(/\]\].*$/, "", encoded)
        count = split(encoded, entries, /\],\[/)
        for (i = 1; i <= count; i++) {
          split(entries[i], fields, /,/)
          sourceLine[fields[1]] = fields[2]; sourceColumn[fields[1]] = fields[3]
        }
      }
      NR > 1 {
        origin = $3 + 0
        line = (origin in sourceLine) ? sourceLine[origin] : 0
        column = (origin in sourceColumn) ? sourceColumn[origin] : 0
        printf "%s\t%d\t%d\t%d\t%s\t%s\n", $1, origin, line, column, $5, $6
      }' "$scratch/map2.tsv"
    exit 0
  fi
  if [ "$target" = wasm ]; then
    MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-$profile.sh" "$source_file" "$scratch/program" --wasm >/dev/null
  elif [ "$target" = win64 ]; then
    MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-$profile.sh" "$source_file" "$scratch/program" --win64 >/dev/null
  else
    MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-$profile.sh" "$source_file" "$scratch/program" >/dev/null
  fi
elif [[ "$source_file" == *.go ]]; then
  if [ "$mode" = explain ]; then
    MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-go.sh" \
      "$source_file" "$scratch/program" --explain
    exit $?
  fi
  go_mode=
  if [ "$mode" = check ]; then go_mode=--check; fi
  if [ "$mode" != check ] && [ "$target" = wasm ]; then go_mode=--wasm; fi
  if [ "$mode" != check ] && [ "$target" = win64 ]; then go_mode=--win64; fi
  if [ -n "$go_mode" ]; then
    MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-go.sh" "$source_file" "$scratch/program" "$go_mode" >/dev/null
  else
    MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-go.sh" "$source_file" "$scratch/program" >/dev/null
  fi
elif [[ "$source_file" == *.py ]]; then
  if [ "$mode" = explain ]; then
    MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-python.sh" \
      "$source_file" "$scratch/program" --explain
    exit $?
  fi
  python_mode=
  if [ "$mode" = check ]; then python_mode=--check; fi
  if [ "$mode" != check ] && [ "$target" = wasm ]; then python_mode=--wasm; fi
  if [ "$mode" != check ] && [ "$target" = win64 ]; then python_mode=--win64; fi
  if [ -n "$python_mode" ]; then
    MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-python.sh" "$source_file" "$scratch/program" "$python_mode" >/dev/null
  else
    MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-python.sh" "$source_file" "$scratch/program" >/dev/null
  fi
elif [[ "$source_file" == *.rs ]]; then
  if [ "$mode" = explain ]; then
    MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-rust.sh" \
      "$source_file" "$scratch/program" --explain
    exit $?
  fi
  rust_mode=
  if [ "$mode" = check ]; then rust_mode=--check; fi
  if [ "$mode" != check ] && [ "$target" = wasm ]; then rust_mode=--wasm; fi
  if [ "$mode" != check ] && [ "$target" = win64 ]; then rust_mode=--win64; fi
  if [ -n "$rust_mode" ]; then
    MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-rust.sh" "$source_file" "$scratch/program" "$rust_mode" >/dev/null
  else
    MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-rust.sh" "$source_file" "$scratch/program" >/dev/null
  fi
elif [[ "$source_file" == *.c ]]; then
  if [ "$mode" = explain ]; then
    MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-c.sh" \
      "$source_file" "$scratch/program" --explain
    exit $?
  fi
  c_mode=
  if [ "$mode" = check ]; then c_mode=--check; fi
  if [ "$mode" != check ] && [ "$target" = wasm ]; then c_mode=--wasm; fi
  if [ "$mode" != check ] && [ "$target" = win64 ]; then c_mode=--win64; fi
  if [ -n "$c_mode" ]; then
    MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-c.sh" "$source_file" "$scratch/program" "$c_mode" >/dev/null
  else
    MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-c.sh" "$source_file" "$scratch/program" >/dev/null
  fi
elif [[ "$source_file" == *.hs ]]; then
  if [ "$mode" = explain ]; then
    MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-haskell.sh" \
      "$source_file" "$scratch/program" --explain
    exit $?
  fi
  haskell_mode=
  if [ "$mode" = check ]; then haskell_mode=--check; fi
  if [ "$mode" != check ] && [ "$target" = wasm ]; then haskell_mode=--wasm; fi
  if [ "$mode" != check ] && [ "$target" = win64 ]; then haskell_mode=--win64; fi
  if [ -n "$haskell_mode" ]; then
    MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-haskell.sh" "$source_file" "$scratch/program" "$haskell_mode" >/dev/null
  else
    MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-haskell.sh" "$source_file" "$scratch/program" >/dev/null
  fi
elif [[ "$source_file" == *.calima ]]; then
  if [ "$mode" = inspect ]; then
    if [ "$spans" -eq 1 ]; then inspect_mode=--inspect-spans; else inspect_mode=--inspect; fi
    MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-calima.sh" "${profile_inspect[@]}" "$source_file" "$scratch/lowered.hlir" "$inspect_mode" >/dev/null
    MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/mosaic.sh" inspect "$scratch/lowered.hlir" --target "$target" > "$scratch/map2.tsv"
    if [ "$spans" -eq 1 ]; then
      printf 'kind\tgeneratedLine\tsourceLine\tsourceColumn\tsourceStartLine\tsourceStartColumn\tsourceEndLine\tsourceEndColumn\tfrom\tto\n'
    else
      printf 'kind\tgeneratedLine\tsourceLine\tsourceColumn\tfrom\tto\n'
    fi
    LC_ALL=C awk -F '\t' -v withSpans="$spans" -v mapfile="$scratch/lowered.hlir.map.json" -v exprfile="$scratch/lowered.hlir.expr.csv" -v sourcefile="$source_file" '
      BEGIN {
        getline encoded < mapfile; close(mapfile)
        gsub(/"/, "", encoded)
        while (match(encoded, /generatedLine:[0-9]+,sourceLine:[0-9]+,sourceColumn:[0-9]+/)) {
          triple = substr(encoded, RSTART, RLENGTH)
          split(triple, fields, /[:,]/)
          sourceLine[fields[2]] = fields[4]; sourceColumn[fields[2]] = fields[6]
          encoded = substr(encoded, RSTART + RLENGTH)
        }
        offset = 0
        while ((getline sourceRow < sourcefile) > 0) {
          starts[++lines] = offset
          offset += length(sourceRow) + 1
        }
        close(sourcefile)
        expectedHeader = withSpans ? "MCEXPR02" : "MCEXPR01"
        if ((getline expressionHeader < exprfile) <= 0 || expressionHeader != expectedHeader) exit 1
        while ((getline expressionRow < exprfile) > 0) {
          if (split(expressionRow, pair, /,/) != (withSpans ? 4 : 2)) exit 1
          position = pair[2] + 0
          row = 1; while (row < lines && starts[row+1] <= position) row++
          expressionLine[pair[1]] = row
          expressionColumn[pair[1]] = position - starts[row] + 1
          if (withSpans) {
            if (pair[3] > position || pair[4] <= position || pair[4] > offset) exit 1
            position = pair[3] + 0
            row = 1; while (row < lines && starts[row+1] <= position) row++
            expressionStartLine[pair[1]] = row
            expressionStartColumn[pair[1]] = position - starts[row] + 1
            position = pair[4] + 0
            row = 1; while (row < lines && starts[row+1] <= position) row++
            expressionEndLine[pair[1]] = row
            expressionEndColumn[pair[1]] = position - starts[row] + 1
          }
        }
        close(exprfile)
      }
      NR > 1 {
        origin = $3 + 0
        line = (origin in sourceLine) ? sourceLine[origin] : 0
        column = (origin in sourceColumn) ? sourceColumn[origin] : 0
        if ($1 == "expression" && ($2 in expressionLine)) {
          line = expressionLine[$2]; column = expressionColumn[$2]
        }
        if (withSpans)
          printf "%s\t%d\t%d\t%d\t%d\t%d\t%d\t%d\t%s\t%s\n", $1, origin, line, column, expressionStartLine[$2], expressionStartColumn[$2], expressionEndLine[$2], expressionEndColumn[$2], $5, $6
        else
          printf "%s\t%d\t%d\t%d\t%s\t%s\n", $1, origin, line, column, $5, $6
      }' "$scratch/map2.tsv"
    exit 0
  fi
  if [ "$mode" = explain ]; then
    MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-calima.sh" "$source_file" "$scratch/program" --explain
    exit $?
  fi
  if [ "$target" = wasm ]; then
    MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-calima.sh" "$source_file" "$scratch/program" --wasm >/dev/null
  elif [ "$target" = win64 ]; then
    MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-calima.sh" "$source_file" "$scratch/program" --win64 >/dev/null
  else
    MOSAIC_NATIVE_COMPILER="$compiler" bash "$root/native/build-calima.sh" "$source_file" "$scratch/program" >/dev/null
  fi
else
  [[ "$source_file" == *.hlir ]] || { echo 'Native CLI admits Tessera, bounded Calima, Go and Python pilots, Forth, COBOL, Scheme or BASIC' >&2; exit 2; }
  # Check, build and locate diagnostics against one copy, even when a caller
  # replaces the original file while a cross-writer is being built.
  cat -- "$source_file" > "$scratch/original.hlir"
  source_file=$scratch/original.hlir
  if [ "$trusted" -eq 0 ] && [ "$(wc -c < "$source_file")" -gt 2097168 ]; then
    if LC_ALL=C grep -Fq 'native_exec' -- "$source_file"; then
      echo 'Native trust scan exceeds 2097168 bytes' >&2
      exit 1
    else
      [ "$?" -eq 1 ] || { echo 'Native trust scan failed' >&2; exit 1; }
    fi
  elif [ "$trusted" -eq 0 ]; then
    "$compiler" < "$root/native/trusted_binding_scan.hlir" > "$scratch/trusted-binding-scan"
    chmod 700 "$scratch/trusted-binding-scan"
    "$scratch/trusted-binding-scan" < "$source_file" > "$scratch/trusted-binding-result.bin"
    printf '\0' > "$scratch/no-trusted-binding.bin"
    if [ "$(wc -c < "$scratch/trusted-binding-result.bin")" -eq 24 ]; then
      read -r offset line column < <(od -An -tu8 -w24 "$scratch/trusted-binding-result.bin")
      printf 'native_exec requires --trusted-native-exec at byte %s, line %s, column %s\n' "$offset" "$line" "$column" >&2
      exit 1
    elif ! cmp -s "$scratch/no-trusted-binding.bin" "$scratch/trusted-binding-result.bin"; then
      echo 'invalid Native trust scan result' >&2
      exit 1
    fi
  fi
  writer=$compiler
  if [ "$target" = win64 ]; then
    "$compiler" < "$root/source/win64-growable-compiler-v1.hlir" > "$scratch/writer"
    chmod 700 "$scratch/writer"
    writer=$scratch/writer
  fi
  writer_input=$source_file
  if [ "$target" = wasm ] || [ "$mode" = inspect ]; then
    if [ "$mode" = inspect ]; then
      if [ "$target" = wasm ]; then printf '(target mapw2)\n' > "$scratch/source"
      else printf '(target map2)\n' > "$scratch/source"; fi
    else printf '(target wasm)\n' > "$scratch/source"; fi
    cat -- "$source_file" >> "$scratch/source"
    writer_input=$scratch/source
  fi
  if "$writer" < "$writer_input" > "$scratch/program" 2> "$scratch/diag"; then
    if [ "$mode" = explain ]; then echo 'Native accepted'; exit 0; fi
  else
    status=$?
    if [ "$mode" = explain ]; then
      if [ "$(wc -c < "$scratch/diag")" -ne 16 ] || [ "$(head -c 8 "$scratch/diag")" != MCDIAG01 ]; then
        echo 'Native diagnostic frame missing or invalid' >&2
        exit 2
      fi
      offset=$(od -An -tu8 -j8 -N8 "$scratch/diag" | tr -d ' ')
      if [ "$target" = wasm ]; then offset=$((offset < 14 ? 0 : offset - 14)); fi
      printf 'refusal category %s at byte %s\n' "$status" "$offset" >&2
      while IFS=$'\t' read -r category title description; do
        if [ "$category" = "$status" ]; then
          printf '%s: %s\n' "$title" "$description" >&2
          break
        fi
      done < "$root/native/refusal-categories.tsv"
      LC_ALL=C awk -v at="$offset" '
        { end = start + length($0); if (at >= start && at <= end && !found) {
          print "line " NR ", column " (at - start + 1) ": " $0 > "/dev/stderr"; found = 1
        } start = end + 1 }' "$source_file"
      exit 1
    fi
    cat "$scratch/diag" >&2
    echo "Native build refused (exit $status)" >&2
    exit 1
  fi
  if [ "$target" = linux ]; then chmod 700 "$scratch/program"; fi
fi
if [ "$mode" = inspect ]; then
  count=$(wc -c < "$scratch/program")
  [ "$count" -ge 16 ] && [ $(((count - 16) % 32)) -eq 0 ] &&
    [ "$(head -c 8 "$scratch/program")" = MOSMAP02 ] || { echo 'invalid Native map2 output' >&2; exit 1; }
  printf 'kind\tsource\tline\tcolumn\tfrom\tto\n'
  header=14
  if [ "$target" = wasm ]; then header=15; fi
  LC_ALL=C od -An -v -tu8 "$scratch/program" | LC_ALL=C awk -v source="$source_file" -v header="$header" '
    BEGIN { at = 0; while ((getline line < source) > 0) { starts[++lines] = at; at += length(line) + 1 } close(source) }
    { for (i = 1; i <= NF; i++) { n++; values[n] = $i } }
    END { for (i = 3; i + 3 <= n; i += 4) {
      kind = values[i] + 0; pos = values[i+1] - header
      if (kind < 0 || kind > 2 || pos < 0) exit 1
      row = 1; while (row < lines && starts[row+1] <= pos) row++
      label = kind == 0 ? "fn" : kind == 1 ? "statement" : "expression"
      printf "%s\t%.0f\t%d\t%.0f\t%.0f\t%.0f\n", label, pos, row, pos - starts[row] + 1, values[i+2], values[i+3]
    } }'
  exit 0
fi
if [ "$mode" = check ]; then
  echo "Native accepted: $original_source -> $target"
elif [ "$mode" = build ]; then
  mkdir -p -- "$(dirname "$output_file")"
  cp -- "$scratch/program" "$output_file"
  if [ "$target" = linux ]; then chmod 700 "$output_file"; fi
  if [ -f "$scratch/program.map.json" ]; then cp -- "$scratch/program.map.json" "$output_file.map.json"; fi
  echo "Native built: $output_file"
else
  if [ -n "$input_file" ]; then "$scratch/program" < "$input_file"
  else "$scratch/program" < /dev/null; fi
fi
