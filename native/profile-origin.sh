#!/usr/bin/env bash
# Mosaic supplies the original profile coordinates. Join them to the Calima map.
set -euo pipefail
if { [ "$#" -ne 4 ] && [ "$#" -ne 5 ]; } ||
  { [ "$#" -eq 5 ] && [ "$4" != --diagnostic ]; }; then
  echo 'usage: bash native/profile-origin.sh LANGUAGE SOURCE CALIMA MAP | --diagnostic JSON' >&2
  exit 2
fi
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
compiler=${MOSAIC_NATIVE_COMPILER:-$root/build/mosaic-compiler-linux}
scratch=$(mktemp -d "${TMPDIR:-/tmp}/mosaic-profile-origin.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
"$compiler" < "$root/native/profile_origin.hlir" > "$scratch/mapper"
chmod 700 "$scratch/mapper"
{
  printf '%s\n' "$1"
  cat -- "$2"
  printf '\0'
  cat -- "$3"
  printf '\0'
  if [ "$#" -eq 5 ]; then
    [ -s "$5" ] || { echo 'Native Calima diagnostic missing' >&2; exit 2; }
    cat -- "$5"
  else
    LC_ALL=C awk -F '\t' '
      NR == 1 { spans = (NF == 10); if (spans) print "SPANS"; next }
      spans && $1 == "expression" && $5 > 0 {
        if ($3 != $5 || $5 != $7) exit 2
        if (!seen[$3,$6]++) printf "X%d\t%d\t%d\t%d\n", $3, $4, $6, $8
      }' "$4"
  fi
} > "$scratch/request"
"$scratch/mapper" < "$scratch/request" > "$scratch/origins" ||
  { echo 'Native profile mapping failed' >&2; exit 2; }
if [ "$#" -eq 5 ]; then
  cat "$scratch/origins" >&2
  exit 1
fi
LC_ALL=C awk -F '\t' '
  NR == FNR && $1 ~ /^X/ {
    expr[substr($1,2),$2] = $3 "\t" $4 "\t" $3 "\t" $5 "\t" $3 "\t" $6
    next
  }
  NR == FNR { line[NR] = $1; column[NR] = $2; next }
  FNR == 1 {
    width = NF
    extra = width == 10 ? "\tsourceStartLine\tsourceStartColumn\tsourceEndLine\tsourceEndColumn" : ""
    if ($0 != ("kind\tgeneratedLine\tsourceLine\tsourceColumn" extra "\tfrom\tto")) exit 2
    print
    next
  }
  NF != width { exit 2 }
  width == 10 {
    if ($1 == "expression" && $5 > 0) {
      if (!(($3,$6) in expr)) exit 2
      place = expr[$3,$6]
    } else {
      place = sprintf("%d\t%d\t0\t0\t0\t0", line[$3], column[$3])
    }
    printf "%s\t%s\t%s\t%s\t%s\n", $1, $2, place, $9, $10
    next
  }
  {
    origin = $3 + 0
    printf "%s\t%s\t%d\t%d\t%s\t%s\n", $1, $2, line[origin], column[origin], $5, $6
  }' "$scratch/origins" "$4"
