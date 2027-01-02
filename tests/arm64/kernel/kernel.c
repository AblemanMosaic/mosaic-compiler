/* A kernel without an operating system that calls two compiled Tessera programs (kernel.sh).
   It returns 0, or the number of the check that failed. */
#include "display.h"
#include "hosted.h"

static uint8_t pixels[1280 * 4], line[MOSAIC_PI_DISPLAY_OUTPUT + 16];
/* one workspace is enough: a call does not depend on what an earlier one left in it */
static uint8_t workspace[MOSAIC_PI_DISPLAY_WORKSPACE] __attribute__((aligned(16)));
_Static_assert(sizeof workspace >= MOSAIC_HOSTED_WORKSPACE, "the larger workspace");
extern uint8_t stack_low[], stack_top[];

static uint64_t twice(uint64_t x) { return 2 * x; }
static int64_t display(uint64_t size, uint64_t capacity) {
  return mosaic_pi_display(pixels, size, line, capacity, workspace, sizeof workspace);
}
static void paint(volatile uint8_t *from, volatile uint8_t *to) { while (from < to) *from++ = 0xa5; }

int kernel(void) {
  for (unsigned row = 0; row < 720; row += 48) {
    for (unsigned i = 0; i < sizeof pixels; i++) pixels[i] = (uint8_t)(i * 71 + (i >> 4) * 13 + row);
    paint(line, line + sizeof line);
    if (display(sizeof pixels, MOSAIC_PI_DISPLAY_OUTPUT) != 640) return 1;
    for (unsigned i = 0; i < 320; i++) {
      const uint8_t *p = pixels + 16 * i;
      unsigned want = (unsigned)(p[2] >> 3) << 11 | (unsigned)(p[1] >> 2) << 5 | p[0] >> 3;
      if (line[2 * i] != (want & 255) || line[2 * i + 1] != want >> 8) return 2;
    }
    if (line[640] != 0xa5) return 3;
  }
  /* a halt and refused arguments write nothing */
  paint(line, line + sizeof line);
  if (display(sizeof pixels - 1, sizeof line) != -12) return 4;
  if (display(sizeof pixels + 1, sizeof line) != -2) return 5;
  if (display(sizeof pixels, 639) != -3) return 6;
  if (mosaic_pi_display(pixels, sizeof pixels, line, 640, workspace + 8, sizeof workspace - 8) != -2) return 7;
  if (mosaic_pi_display(pixels, sizeof pixels, pixels + 1, 640, workspace, sizeof workspace) != -2) return 8;
  for (unsigned i = 0; i < sizeof line; i++) if (line[i] != 0xa5) return 9;
  /* a program that calls the kernel, in the workspace the display left */
  void *const host[1] = {(void *)twice};
  uint64_t in = 21, out = 0;
  if (mosaic_hosted(&in, 8, &out, 8, workspace, sizeof workspace, host) != 8 || out != 42) return 10;
  if (mosaic_hosted(&in, 8, &out, 8, workspace, sizeof workspace, 0) != -11) return 11;
  /* the stack: no more than the header says, and 512 bytes for the C functions between */
  uint8_t *low = (uint8_t *)__builtin_frame_address(0) - MOSAIC_PI_DISPLAY_STACK - 512;
  paint(stack_low, low);
  if (display(sizeof pixels, 640) != 640) return 12;
  for (uint8_t *p = stack_low; p < low; p++) if (*p != 0xa5) return 13;
  return 0;
}
