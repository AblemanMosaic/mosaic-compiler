# Bounded Native window effect

The compiler-owned `apps/window_counter.hlir` is the main acceptance program:
it opens, draws, handles paint, key and click, and closes on Windows and Linux
without a C host. The same source runs with a declared WebAssembly import.
The user-provided
`chads-title.hlir` is an additional consumer check; its source remains in the
game workspace. `tools/make_chads_title_system.mjs --loop` keeps its menu state
and event packet construction in Tessera, and `--window` builds a standalone
Windows title from that source.

## Portable window qualification

Run `node tests/window_contract.mjs [HOST_COMPILER]` from the repository
root on Windows and Ubuntu. The default compiler is the existing host build.
The command records the compiler and counter source hashes and checks that
neither changed during the run. The desktop tests use the existing Python
observers on a private Windows desktop or dedicated Xvfb servers. Mosaic
compiles the applications and the Tessera replay fixture.

| Evidence | Required result |
|---|---|
| Real counter on Win32 and X11 | Down and left click advance the count to two. Blue, red and green fills each have a visible white label. Closing ends the loop within 256 polls. Paint and empty polls can change the total. |
| Input and drawing fixtures | A key and its character arrive separately. Both signed pointer cases retain their coordinates. The reserved event word is zero after polling into a pre-filled buffer. Paint redraws a red fill, a label and a green frame over an explicitly white interior. |
| Window commands | The same dimension boundaries, lifecycle, portable command results and label length results hold on both hosts and the WebAssembly import. Linux also checks display loss, missing display and display authorization. |
| Application replay | Five event sequences, including the 1,028-command maximum, and five failed operations produce the expected calls, output and halt in WebAssembly and in each host's sealed replay. Changed, truncated and extra input frames are refused. |

The replay replaces the bindings of the counter in memory with
`tests/fixtures/window-replay.hlir.inc`, increases fuel and gives it a
bounded input stream. Each 112-byte frame holds the first seven command
words, the return value and the 48-byte event buffer. Both sides verify the
remaining command bytes are zero. This format fits the counter's six-byte
label. The adapted program checks each command before using the reply.
Forced replies test application behavior. They do not induce OS failures
in a live desktop. The private display checks compile the original program.

## Bounded call

After the required `console_read` and `console_write` declarations, a system
module may declare:

```text
(bind window_io (class source) (params) (returns u64)
  (reads WINDOW_COMMAND) (writes WINDOW_EVENT))
```

`WINDOW_COMMAND` is exactly 2608 packed bytes. Its first six little-endian
`u64` words are operation, `a`, `b`, `c`, `d`, and text byte length. The
remaining 2560 bytes hold text or one colour word. The command is checked
against its declared region; it contains no usable host pointer.
Portable label text is printable ASCII bytes (`0x20` through `0x7e`) with a
length from 0 through 2560; a longer length returns zero. Other byte encodings,
control characters, font selection and exact glyph pixels are outside the
portable text contract. The native backends draw the supplied bytes with their
platform fonts at the requested position.

`WINDOW_EVENT` is exactly 48 packed bytes. A successful poll fills one event
and returns 48. No event, an invalid command, or an unavailable window returns
zero. A successful open, draw, wait or close returns one.
The compiler-owned counter treats a zero open result as halt 24, wait as halt 25,
close as halt 26, fill as halt 28 and label as halt 29. It produces no output
on these failures. `tests/window_failure_contract.mjs` fixes these responses for
the WebAssembly import and checks a missing Linux display with a native program.
The counter defines these halts at application level.

The window tests build WebAssembly from Tessera with the host Mosaic
compiler and compare the bytes with the independent JavaScript target before
running the Mosaic module. `tests/window_counter_wasm.mjs` checks complete
open, fill, label, wait, poll and close sequences. It covers paint and input,
an empty poll after a key, ignored events, immediate close and the 256-poll
bound. `tests/window_failure_contract.mjs` checks that calls end at the
failed operation. These import tests do not exercise a native display.

| Operation | Command fields | Effect |
| --- | --- | --- |
| 100 | `a` width, `b` height, `c` visible flag | Open one window. Width and height must each be 1 to 4096. A second open while a window is live returns zero and leaves it usable. A failed open returns zero and permits a later attempt. |
| 101 | none | Poll one queued event without blocking. |
| 104 | none | Wait until a message is queued. |
| 1 | `a` signed x in bits 16..31 and signed y in bits 0..15, `b` packed right/bottom, `c` RGB plus flags, `d` font, text | Draw a label. |
| 2 | `a` left, `b` top, `c` right, `d` bottom, RGB colour at byte 48 | Fill a rectangle. |
| 3 | `a` left, `b` top, `c` width, `d` height, colour at byte 48 | Draw a one-pixel frame within the stated width and height. Width and height must each be 1 to 4096; otherwise return zero. |
| 102 | none | Close the live window and permit a later open. With no live window, return zero. |

The counter's label word 1310800 means x=20 and y=80. Windows uses the
text origin at the top and X11 uses the font baseline. Pixel checks sample
the corresponding glyph area after each counter update. Both X11 text paths
now decode the coordinates in the Windows order. Earlier Linux builds
reversed the two halves. Recompile Linux window programs to apply this
correction and remove any manual coordinate swap for that backend.

`tests/system_window_portable.hlir` records fourteen return values from one
command sequence: invalid open, open, duplicate open, fill, two invalid frames,
valid frame, label, close, fill and close after close, unknown operation, reopen
and close. The expected byte trace is `00 01 00 01 00 00 01 01 01 00 00 00 01 01`.
The same source passes native Win32, native X11 under Xvfb, and a WebAssembly
import model of this contract. This covers command results; the existing event
and pixel checks remain separate.
`tests/system_window_text_limit.hlir` records the label results for lengths 0,
255, 256, 2560 and 2561 as `01 01 01 01 00` on all three paths. X11 uses
`ImageText8` through 255 bytes and one `PolyText8` request with 254-byte items
for longer labels. An independent Xvfb client sees the 256th character in a
2,560-byte label, confirming that the server accepted and rendered the full
request.

The poll event has `u64` operation, key and character at byte offsets 0, 8
and 16, followed by pixel coordinates at offsets 24 and 32. Pointer coordinates
are signed 16-bit values sign-extended to the full `u64` word; byte offset 40
is zero for a delivered event. Windows
currently reports operation 1 with a raw virtual key or character, operations
2 and 3 with left and right pointer coordinates, operation 4 for paint, or
operation 6 for close.
Visible applications redraw after a paint event: the platform can clear pixels
drawn before or between paint messages. `tests/system_window_draw.hlir` now
redraws while its event loop is live; the same fixture passes Win32 and X11
pixel inspection and the WebAssembly import sequence.
The title adapter maps the virtual keys to its menu key codes and converts
integer coordinates to `f64` bits. It synthesizes a render tick after each
handled event. `setting` and `ask` are adapter-specific game operations, not
part of the compiler's `window_io` contract.

## Current implementation boundary

The compiler accepts the exact binding on Windows, Linux and WebAssembly.
WebAssembly imports it. On Windows the compiler emits a USER32/GDI32 program
whose open, wait, poll, fill, label and close paths are exercised by
`tests/win_window_binding.py` and `tests/win_window_draw.py`. No C runtime,
assembler or linker participates. Run the Windows tests together with
`python -B tools/run_window_test_isolated.py --suite build/mosaic-compiler.exe`.
The launcher creates a private desktop and checks the name assigned by Windows
through two generations of children before running the tests. Pixel checks use
windows shown only on that desktop. If a valid fill or frame has an empty GDI
clip region, it succeeds without drawing. A clip query error returns zero. `--window` applies the binding to the
actual Chads title. `tests/chads_title_window_local.py TITLE.hlir` checks a
rendered window, Down selection and close, retaining the original source in
its game workspace.

The Win32 effect currently ignores opacity and label font/flags. The window
uses a fixed class and title. Operation 3 calls USER32 `FrameRect`; the Linux
backend sends X11 `PolyRectangle` with the far edge adjusted to the same
exclusive rectangle. Independent pixel tests check the coloured border and
the untouched interior on both systems.

The Linux compiler emits a raw X11 client over an abstract local Unix socket,
falling back to the filesystem socket used by WSLg.
It opens, waits, polls, fills, draws a label and closes without Xlib or GCC.
If the X server disconnects, a later send returns zero to the module rather
than terminating the process with `SIGPIPE`. Closing releases the X11 state
even when that send fails.
It reads MIT-MAGIC-COOKIE-1 from `XAUTHORITY`, or from `HOME/.Xauthority` when
that variable is absent. The cookie parser bounds its file read and selects a
record for the display number; a missing or refused display returns zero.
`tests/linux_window_open.py` checks open/close on an open Xvfb display and on
a cookie-protected one, including refusal of a wrong cookie.
Its optional `--current` mode checks a hidden window on the active Linux
desktop; it passed on this machine's Ubuntu WSLg display.
`tests/linux_window_draw.py` reads red and black pixels through a second X11
client. `tests/linux_window_counter.py` drives Down, click and the standard
`WM_DELETE_WINDOW` close message and reads
blue, red and green pixels plus the label. `tests/linux_x11_protocol.py`
remains a smaller independent raw-protocol probe.
`tests/linux_window_keychar.py` independently queries the server's keyboard
mapping and checks a key event followed by an unshifted or shifted character
event against the same Tessera fixture used on Windows.
`source/linux_x11_window.S` documents the emitted instruction body. Its
position-independent bytes are embedded in the self-hosted Tessera source;
Node-only compiler bootstrap does not run an assembler. The GCC-free Linux CI
job assembles the reference body only to verify those embedded bytes.

Linux reads the core X11 keymap when it opens the window. It translates ASCII
letters, digits and common navigation keys to virtual keys, then reports a
second character event for printable Latin-1 keys. This is a snapshot: later
keyboard-map changes, group switching, non-Latin-1 text and composition are
not handled yet. Other keys still report a raw X11 keycode.
The backend registers `WM_PROTOCOLS` before mapping and recognizes a
`WM_DELETE_WINDOW` ClientMessage for its own window. TCP and Wayland-only
transports, font selection and opacity
still need definition or implementation across targets. Only one window can be
live at a time; a successful close permits another open in the same process.
