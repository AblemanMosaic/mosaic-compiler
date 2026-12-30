#!/usr/bin/env bash
set -euo pipefail
[ "$#" -eq 3 ] || { echo 'usage: haskell-diagnostic.sh SOURCE CALIMA JSON' >&2; exit 2; }
exec bash "$(dirname "${BASH_SOURCE[0]}")/profile-origin.sh" Haskell "$1" "$2" --diagnostic "$3"
