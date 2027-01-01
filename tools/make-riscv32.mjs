// Build source/riscv32-growable-compiler-v1.hlir: the compiler that writes RISC-V RV32IM Linux programs.
//
//   node tools/make-riscv32.mjs [--check]
//
// From source/growable-compiler-v1.hlir and source/riscv32-backend.hlir, by tools/make-target.mjs.
import { makeTarget } from "./make-target.mjs";
makeTarget("riscv32");
