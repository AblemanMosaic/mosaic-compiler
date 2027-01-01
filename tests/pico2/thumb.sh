#!/usr/bin/env bash
# The Thumb-2 code of the pico2 target, in Linux programs under qemu-arm, against the x86-64 ones.
#   bash tests/pico2/thumb.sh COMPILER OUT      OUT: made by node tests/armv7/prepare.mjs OUT
# The compiler is that of source/thumb-backend.hlir without the layer for the chip.
set -euo pipefail
cc=$(realpath "$1"); out=$(realpath "$2"); work=$out/work-thumb
command -v qemu-arm >/dev/null || { echo "needs qemu-arm (package qemu-user)"; exit 2; }
rm -rf "$work"; mkdir -p "$work"
"$cc" < "$out/thumb-growable-compiler-v1.hlir" > "$work/compiler"; chmod +x "$work/compiler"
export TARGET_NAME=Thumb-2 TARGET_RUN="qemu-arm -cpu cortex-a15"
bash "$out/difftest.sh" "$cc" "$work/compiler" "$work/diff" "$out"/cases/*
bash "$out/arith.sh" "$cc" "$work/compiler" "$out/arith"
bash "$out/float.sh" "$cc" "$work/compiler" "$out/float"
