// Build source/xtensa-growable-compiler-v1.hlir: the compiler that writes Xtensa LX6 Linux programs.
//
//   node tools/make-xtensa.mjs [--check]
//
// From source/growable-compiler-v1.hlir and source/xtensa-backend.hlir, by tools/make-target.mjs.
import { makeTarget } from "./make-target.mjs";
makeTarget("xtensa");
