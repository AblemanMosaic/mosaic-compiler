# Platform profile `web-r001`: vocabulary DRAFT

Status: a first draft of the names and signatures only (proposal r001, section 6). No function
here is implemented: there is no WebGL, WebAudio, socket or storage code in this folder, and no
game module binds any of these names yet. The table is to be argued over before stage S4.

A module declares the ones it uses with `(bind NAME (class ...) (params ...) ...)`; the generated
layer (`tools/make_bindings.mjs`) checks a profile's declared signature against the module's.
Signatures are written as the layer writes them:

    sink(u64,f64) reads            source() -> f64            source(u64) -> u64 writes

Rules every function keeps (proposal 5.3): it never calls back into the module, it never waits,
and a source says "nothing yet" as an ordinary answer. A `reads` function gets the bytes of one
arena of the module; a `writes` function fills one arena from its first byte and returns the
count of bytes written. Which arena is the module's choice; sub-ranges are given by scalar
arguments (`from`, `bytes`). An ordinary arena is seen as its memory: 8 little-endian bytes a
field, record after record. A `data` arena is seen as its bytes.

| Group | Name | Class | Signature | Meaning |
|---|---|---|---|---|
| Graphics | `gfx_buffer` | sink | `sink(u64,u64) reads` | slot, bytes: upload a vertex buffer from the arena |
| Graphics | `gfx_texture` | sink | `sink(u64,u64,u64,u64) reads` | slot, width, height, format: upload pixels |
| Graphics | `gfx_shader` | sink | `sink(u64,u64,u64,u64) reads` | slot, stage, from, bytes: shader text (GLSL), carried as `data` |
| Graphics | `gfx_uniforms` | sink | `sink(u64,u64,u64) reads` | program, first, count: f64 cells to uniforms |
| Graphics | `gfx_draw` | sink | `sink(u64,u64,u64,u64,u64,u64)` | program, buffer, texture, first, count, mode |
| Graphics | `gfx_clear` | sink | `sink(f64,f64,f64,f64)` | colour |
| Graphics | `gfx_present` | sink | `sink()` | the frame is complete |
| Graphics | `gfx_surface` | source | `source() -> u64` | width + height * 2^32 |
| Text | `text_draw` | sink | `sink(f64,f64,f64,u64,u64,u64) reads` | x, y, size, colour, from, bytes (UTF-8) |
| Text | `text_measure` | source | `source(f64,u64,u64) -> f64 reads` | size, from, bytes: width |
| Sound | `snd_submit` | sink | `sink(u64) reads` | frames: mixed samples |
| Sound | `snd_music` | sink | `sink(u64,u64)` | track, 1 start or 0 stop |
| Sound | `snd_position` | source | `source() -> f64` | output position in seconds |
| Input | `input_lock` | sink | `sink(u64)` | pointer lock on or off |
| Input | `input_poll` | source | `source(u64) -> u64 writes` | limit: key and mouse events since the last poll |
| Network | `net_open` | sink | `sink(u64,u64,u64) reads` | link, from, bytes: address text |
| Network | `net_close` | sink | `sink(u64)` | link |
| Network | `net_send` | sink | `sink(u64,u64) reads` | link, bytes |
| Network | `net_poll` | source | `source(u64) -> u64 writes` | limit: link events and received bytes |
| Storage | `store_put` | sink | `sink(u64,u64) reads` | key, bytes |
| Storage | `store_get` | source | `source(u64) -> u64 writes` | key: 0 when there is nothing |
| Time | `clock_ms` | source | `source() -> f64` | milliseconds, monotonic |

22 functions. Not settled, and to be decided with the command-list pilot's vocabulary in hand:

- the record layouts (`input_poll` and `net_poll` events, the vertex format, sample format);
- keys for storage as numbers (as here) or as text (needs a second `reads` arena, which a bind
  does not have: one `reads` and one `writes` at most);
- whether a chatty sink such as `gfx_draw` should take its batches from an arena instead
  (one call a frame; see DESIGN-NOTES.md, open item O3, for the measured cost of a call);
- failure values: none is named yet (proposal 5.3 says a failing binding returns its declared
  failure value).
