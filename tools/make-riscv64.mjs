// Build source/riscv64-growable-compiler-v1.hlir: the compiler that writes 64-bit RISC-V Linux programs.
//
//   node tools/make-riscv64.mjs [--check]
//
// From source/growable-compiler-v1.hlir and source/riscv64-backend.hlir, by tools/make-target.mjs.
import { makeTarget } from "./make-target.mjs";
makeTarget("riscv64");
