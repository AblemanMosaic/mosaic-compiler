// Build the two ARM64 compilers: source/arm64-linux-growable-compiler-v1.hlir, which writes ARM64
// Linux programs, and source/arm64-android-growable-compiler-v1.hlir, which writes Android libraries.
//
//   node tools/make-arm64.mjs [--check]
//
// From source/growable-compiler-v1.hlir, source/arm64-linux-backend.hlir and, for Android, the layer
// source/arm64-android-backend.hlir, by tools/make-target.mjs.
import { makeTarget } from "./make-target.mjs";
makeTarget("arm64-linux");
makeTarget("arm64-android", ["arm64-linux"]);
