#!/usr/bin/env bash
# Check a supplied Linux Mosaic compiler against its own Tessera source without Node.
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
compiler=${1:-$root/build/mosaic-compiler-linux}
source_file=$root/source/growable-compiler-v1.hlir
[ -x "$compiler" ] || { echo "native compiler missing: $compiler" >&2; exit 2; }
scratch=$(mktemp -d "${TMPDIR:-/tmp}/mosaic-fixedpoint.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
if ! "$compiler" < "$source_file" > "$scratch/rebuilt" 2> "$scratch/diag"; then
  echo 'native compiler refused its source' >&2
  exit 1
fi
[ -s "$scratch/rebuilt" ] || { echo 'native compiler emitted empty output' >&2; exit 1; }
cmp -s -- "$compiler" "$scratch/rebuilt" || { echo 'native fixed point differs' >&2; exit 1; }
hash=$(sha256sum -- "$compiler")
printf 'Native fixed point PASS linux %s\n' "${hash%% *}"
