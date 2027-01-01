// Build the three ARM64 compilers, source/arm64-TARGET-growable-compiler-v1.hlir: linux and macos write
// programs, android shared libraries.
//
//   node tools/make-arm64.mjs [--check]
//
// From source/growable-compiler-v1.hlir, source/arm64-linux-backend.hlir and the layers
// source/arm64-android-backend.hlir and source/arm64-macos-backend.hlir, by tools/make-target.mjs.
import { makeTarget } from "./make-target.mjs";
makeTarget("arm64-linux");
makeTarget("arm64-android", ["arm64-linux"]);
makeTarget("arm64-macos", ["arm64-linux"]);
