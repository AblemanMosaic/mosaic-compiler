#!/usr/bin/env bash
# File framing only. Count the optional final LF before stripping it.
read_native_profile_file() {
  local source_file=$4 language=$2 mode=$3 size line column stage lf
  head -c 4097 -- "$1" > "$source_file" || return 1
  size=$(wc -c < "$source_file") || return 1
  if [ "$size" -le 4096 ]; then
    lf=$(tail -c 1 -- "$source_file" | wc -l) || return 1
    if [ "$lf" -eq 1 ]; then truncate -s -1 -- "$source_file" || return 1; fi
    return 0
  fi
  if [ "$mode" != --explain ]; then
    printf 'Native %s profile source exceeds 4096 bytes\n' "$language" >&2
    return 1
  fi
  read -r line column < <(LC_ALL=C head -c 4096 -- "$source_file" | od -An -tu1 -v | \
    awk 'BEGIN { line=1; column=1 } { for (i=1; i<=NF; i++) { if ($i==10) { line++; column=1 } else column++ } } END { print line, column }')
  if [ "$language" = Python ]; then stage=; else stage=',"stage":"'"$language"'"'; fi
  printf '{"schema":"mosaic.profile-native-diagnostic.v1","language":"%s","code":13,"line":%d,"column":%d%s}\n' \
    "$language" "$line" "$column" "$stage" >&2
  return 1
}
