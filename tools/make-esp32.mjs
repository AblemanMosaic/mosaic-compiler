// Build source/esp32-growable-compiler-v1.hlir: the compiler that writes ESP32 firmware images.
//
//   node tools/make-esp32.mjs [--check]
//
// From source/growable-compiler-v1.hlir, source/xtensa-backend.hlir and, on top of it,
// source/esp32-backend.hlir; for f64 source/softfloat-backend.hlir with source/f64-library.hlir; by tools/make-target.mjs.
import { makeTarget } from "./make-target.mjs";
makeTarget("esp32", ["softfloat", "xtensa"]);
