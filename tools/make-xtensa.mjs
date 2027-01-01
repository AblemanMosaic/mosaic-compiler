// Build source/xtensa-growable-compiler-v1.hlir: the compiler that writes Xtensa LX6 Linux programs.
//
//   node tools/make-xtensa.mjs [--check]
//
// From source/growable-compiler-v1.hlir, source/xtensa-backend.hlir and, for f64,
// source/softfloat-backend.hlir with source/f64-library.hlir, by tools/make-target.mjs.
import { makeTarget } from "./make-target.mjs";
makeTarget("xtensa", ["softfloat"]);
