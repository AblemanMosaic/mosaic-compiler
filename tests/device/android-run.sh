#!/usr/bin/env bash
# For MOSAIC_RUN, to run an arm64-android kit without Android:
#   MOSAIC_RUN="bash $PWD/tests/device/android-run.sh" sh KIT/check.sh       (a full path: check.sh changes the folder)
# On an ARM64 Linux computer the loader of its C library loads the libraries. Elsewhere, under qemu-aarch64
# without such a loader, the kit's loader program is joined with its library first (prelink in loader.mjs).
if [ "$(uname -m)" = aarch64 ]; then
  case $1 in */loader) exec /lib/ld-linux-aarch64.so.1 "$1" ;; *) exec "$@" ;; esac
fi
case $1 in
  */loader)
    both=$LD_LIBRARY_PATH/prelinked
    [ -e "$both" ] || { node --input-type=module -e 'import fs from "node:fs"; const [m, l, d] = process.argv.slice(1), {prelink} = await import(m);
      fs.writeFileSync(d + "/prelinked", prelink(fs.readFileSync(l), fs.readFileSync(d + "/libmosaiccompiler.so")), {mode: 0o755});' "$(dirname "$(readlink -f "$0")")/loader.mjs" "$1" "$LD_LIBRARY_PATH" || exit 99; }
    exec env -u LD_LIBRARY_PATH qemu-aarch64 "$both" ;;
  *) exec qemu-aarch64 "$@" ;;
esac
