// Build source/armv7-growable-compiler-v1.hlir: the compiler that writes ARMv7 Linux programs.
//
//   node tools/make-armv7.mjs [--check]
//
// From source/growable-compiler-v1.hlir and source/armv7-backend.hlir, by tools/make-target.mjs.
import { makeTarget } from "./make-target.mjs";
makeTarget("armv7");
