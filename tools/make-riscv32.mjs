// Build source/riscv32-growable-compiler-v1.hlir: the compiler that writes RISC-V RV32IM Linux programs.
//
//   node tools/make-riscv32.mjs [--check]
//
// From source/growable-compiler-v1.hlir, source/riscv32-backend.hlir and, for f64,
// source/softfloat-backend.hlir with source/f64-library.hlir, by tools/make-target.mjs.
import { makeTarget } from "./make-target.mjs";
makeTarget("riscv32", ["softfloat"]);
