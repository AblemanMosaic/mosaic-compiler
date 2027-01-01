// Build source/pico2-growable-compiler-v1.hlir: the compiler that writes Raspberry Pi Pico 2 firmware.
//
//   node tools/make-pico2.mjs [--check]
//
// From source/growable-compiler-v1.hlir and, one on top of the other, source/armv7-backend.hlir,
// source/softfloat-backend.hlir with source/f64-library.hlir, source/thumb-backend.hlir and
// source/pico2-backend.hlir; by tools/make-target.mjs.
import { makeTarget } from "./make-target.mjs";
makeTarget("pico2", ["armv7", "softfloat", "thumb"]);
