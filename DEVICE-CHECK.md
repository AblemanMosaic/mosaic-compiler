# Checking a target on a device

Most tests of the compiler run on computers, emulators and models of a chip. This page is for the last
step: the same programs on a real device. `tools/device-kit.mjs` makes a folder, the **kit**, that
repeats on the device what x64 did, compares every exit code and every output byte, and writes a record.

```
node tools/device-kit.mjs --target arm64-linux -o kit
```

Make a kit on Windows or Linux on x64, with Node. The same revision gives the same kit on every computer, byte for byte. The
**kit number** that is printed is the SHA-256 of its list of files; the record from the device names it.

| Target | Device | Start it with |
|---|---|---|
| `arm64-linux` | a computer with 64-bit ARM Linux, such as a Raspberry Pi 3, 4 or 5 with a 64-bit system | `sh check.sh` |
| `arm64-object` | the same: each object is linked into a Linux program here | `sh check.sh` |
| `arm64-android` | a 64-bit Android phone, API 29 or later | `sh check.sh`, in `adb shell` |
| `armv7-linux` | a router or a Raspberry Pi with a 32-bit ARMv7 system | `sh check.sh` |
| `riscv64-linux`, `riscv32-linux`, `xtensa-linux` | a Linux computer of that kind | `sh check.sh` |
| `esp32` | an ESP32 board on USB | `node board.mjs`, on the computer |
| `pico2` | a Raspberry Pi Pico 2 with a USB-to-serial adapter | `node board.mjs`, on the computer |

## A device with Linux or Android

Copy the folder to the device and start the script there. The device needs a shell and `sha256sum`, and
about 20 MB; no network, no root access and no Node. The script writes only in its own folder.

```
scp -r kit pi@ADDRESS:                 then, on the Pi:   sh kit/check.sh
adb push kit /data/local/tmp/kit       then:              adb shell sh /data/local/tmp/kit/check.sh
```

It first checks that every file arrived whole. Then it runs the kit: the case programs of the
cross-target tests with their inputs, 27,000 arithmetic records, some of those that halt, 260,000
floating-point records, the compiler compiling itself where the target can hold it, and the programs that
read and write files. For `arm64-object` also the arguments a routine must accept or refuse, and a host call. The
caller there looks for changed registers and for writes outside the memory it gave.

On Android every library is used in two ways: the phone's own loader loads it for a small program, `programs/loader`,
that calls `mosaic_compile`; and it is started as a program. The JNI entry needs an app and is
not part of this check.

## A board

Every image is loaded into the chip's RAM. Nothing writes the flash memory, and after a power cycle the
board starts what it had before. Stop anything else that uses the serial port first.

```
node kit/board.mjs --port COM5 --esptool esptool        ESP32: loads each image itself
node kit/board.mjs --port /dev/ttyUSB0                  says what to load, and waits for Enter
```

The second way is the only one for the Pico 2, whose images are copied to its drive
([PICO2-TARGET.md](PICO2-TARGET.md#run-a-program-on-a-board)). There are five images: a parser, arithmetic in two forms, floating
point, and the largest module that fits the chip. Each session also sends a damaged request and one that is too
long. `--only NAME,NAME` takes some of the images; the record then ends with `RESULT PARTIAL`.

## The record

`result.txt` has the kit number, the target and revision, what the system says about itself (its name
and version, the model and the processor; no serial number, host name or address), a line for each
part, and last one of these:

| Last line | |
|---|---|
| `RESULT PASS N runs` | every run gave what x64 gave |
| `RESULT FAIL B of N runs` | the lines with `FAIL` say which; the first 20 outputs are in `failed/` |
| `RESULT PARTIAL` | a board, with some of the images |

A record with `emulator` other than `none named` is not from a device. A level in [TARGETS.md](TARGETS.md)
changes to *Device* when a record passes for a kit number that the named revision gives.

## Tests of the kits

`bash tests/device/run.sh COMPILER OUT` makes every kit on Linux and runs it: `check.sh` under `qemu-user`, `board.mjs` with the
model of the chip behind a pseudo-terminal. It also changes a file, a program, the list of runs and an
image, each of which the check must notice. In CI the ARM64 kits run on an ARM64 Linux computer too; there
glibc's loader takes the place of Android's. Android's own loader, a real serial port and the timing of a
board have no test before a device gives one.
