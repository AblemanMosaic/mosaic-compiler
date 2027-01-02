// Build the five ARM64 compilers, source/arm64-TARGET-growable-compiler-v1.hlir: linux, macos and
// windows write programs, android shared libraries, object files for a linker.
//
//   node tools/make-arm64.mjs [--check]
//
// From source/growable-compiler-v1.hlir, source/arm64-linux-backend.hlir and the layers
// source/arm64-android-backend.hlir, source/arm64-macos-backend.hlir,
// source/arm64-windows-backend.hlir and source/arm64-object-backend.hlir, by tools/make-target.mjs.
import { makeTarget } from "./make-target.mjs";
makeTarget("arm64-linux");
makeTarget("arm64-android", ["arm64-linux"]);
makeTarget("arm64-macos", ["arm64-linux"]);
makeTarget("arm64-windows", ["arm64-linux"]);
makeTarget("arm64-object", ["arm64-linux"]);
