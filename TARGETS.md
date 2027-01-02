# Targets and what has been tested

One Tessera source gives the same output bytes, halt code and limits on every target that accepts it.
This page says what each target accepts and where its programs have really run. It is the one place to
change when that changes.

**Levels**

- **Real machines:** the compiler's CI builds and runs the programs on a computer of that kind.
- **Device:** a kit of [DEVICE-CHECK.md](DEVICE-CHECK.md) passed on a device of that kind, and its record is listed below.
- **Emulated:** the programs run under an emulator or in a model of the chip, and give what x64 gives. No
  result from a device is recorded here.

| Target | Writes | Accepts | Level | Where it has run |
|---|---|---|---|---|
| `win64` | Windows x64 programs | the whole language, windows included | Real machines | Windows in CI |
| `linux` | Linux x64 programs | the whole language, X11 windows included | Real machines | Linux in CI |
| `wasm` | WebAssembly modules | the whole language; the host supplies the declared effects | Real machines | Node on Windows and Linux in CI |
| [`arm64-linux`](ARM64-TARGET.md) | static Linux programs | everything but windows and `native_exec` | Real machines | an ARM64 Linux computer in CI: the compiler, the examples and the floating-point records; the rest under `qemu-aarch64` |
| [`arm64-macos`](ARM64-TARGET.md) | signed macOS programs | everything but windows and `native_exec` | Real machines | a Mac with Apple silicon in CI |
| [`arm64-windows`](ARM64-TARGET.md) | Windows on ARM programs | everything but windows and `native_exec` | Real machines | a Windows on ARM computer in CI |
| [`arm64-android`](ARM64-TARGET.md) | Android libraries | stream and platform modules | Emulated | `qemu-aarch64`, with a simulated JNI caller; not on a phone |
| [`arm64-object`](ARM64-OBJECT-TARGET.md) | an object file with one routine, for C programs and kernels | stream and platform modules | Emulated | `qemu-aarch64`, and a C kernel on an emulated Cortex-A72; not on a board |
| [`armv7-linux`](ARMV7-TARGET.md) | static Linux programs | everything but windows and `native_exec` | Emulated | `qemu-arm` |
| [`riscv64-linux`](RISCV64-TARGET.md) | static Linux programs | everything but windows and `native_exec` | Emulated | `qemu-riscv64` |
| [`riscv32-linux`](RISCV32-TARGET.md) | static Linux programs | stream modules | Emulated | `qemu-riscv32` |
| [`xtensa-linux`](XTENSA-TARGET.md) | static Linux programs | stream modules | Emulated | `qemu-xtensa` |
| [`esp32`](ESP32-TARGET.md) | ESP32 firmware for RAM or flash | stream modules that fit the chip | Emulated | a model of the chip; not on a board |
| [`pico2`](PICO2-TARGET.md) | Raspberry Pi Pico 2 firmware for RAM | stream modules that fit the chip | Emulated | a model of the chip, and its instructions under `qemu-arm`; not on a board |

**Records from devices:** none yet. [DEVICE-CHECK.md](DEVICE-CHECK.md) says how to make one; it needs a few commands and no
programming.

`f64` is in every target, with the same bits. The pages of the targets have the details: what is refused,
the file formats, and each test.

The [`mxw2` command](ESP32-MXW2.md) is not a target. It writes small modules for a runtime on the ESP32
from a list of byte operations, not from Tessera programs. It is an experiment; its owner ran the sample
on an ESP32 board.

A green [CI run](https://github.com/AblemanMosaic/mosaic-compiler/actions/workflows/ci.yml) is evidence
for its own revision only. Look at the run of the revision that you use.
