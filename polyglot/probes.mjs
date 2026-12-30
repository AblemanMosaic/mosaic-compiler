// Small C programs that probe how C maps onto Tessera: conversions and operators (checked
// against hand-worked values, and against GCC by tests/r010_polyglot.mjs where `gcc` is true:
// their behaviour is defined in C), and the halts where C is undefined or a stated bound is
// passed (Mosaic only). Used by polyglot/test.mjs and tests/r010_polyglot.mjs.

export const PROBES = [
  {name: "promotions, wrapping, usual conversions, shifts, division", gcc: true, src: `
#include <stdio.h>
#include <stdint.h>
int main(void) {
    uint8_t a = 200, b = 100;
    uint8_t s = a + b;
    int t = a + b;
    unsigned int u = 0u - 1u;
    int neg = -7;
    unsigned int mix = neg + 3u;
    long long big = 2147483647LL + 1;
    putchar(s); putchar(t & 255); putchar(t >> 8);
    putchar((int)(u >> 24)); putchar((int)(mix & 255u));
    putchar((int)(big >> 24));
    putchar(neg >> 1 & 255);
    putchar((-7 / 2) & 255); putchar((-7 % 2) & 255);
    putchar((uint8_t)300);
    putchar(neg < 3u);
    putchar((uint8_t)(a << 1));
    return 0;
}`, cases: [{input: "", output: [44, 44, 1, 255, 252, 128, 252, 253, 255, 44, 0, 144]}]},
  {name: "comparison values, logical operators, ?: and nested ++", gcc: true, src: `
#include <stdio.h>
int count;
int bump(void) { count++; return count; }
int main(void) {
    int x = 5, y = 7, n = 0;
    int digits[4];
    putchar((x < y) + (x == 5) * 2 + (y != 7) * 4 + !x * 8 + (x && y) * 16 + (0 || y) * 32);
    putchar(x > y ? 'g' : y > 6 ? 'h' : 'i');
    digits[n++] = 3;
    digits[n++] = 4;
    putchar(n + digits[0] * 10 + digits[1]);
    if (x < 6 && bump() > 0) putchar(count);
    if (x > 6 && bump() > 0) putchar(99);
    putchar(count);
    return 0;
}`, cases: [{input: "", output: [1 + 2 + 0 + 0 + 16 + 32, 104, 2 + 30 + 4, 1, 1]}]},
  {name: "while ((c = getchar()) != EOF), break, continue, do-while, switch", gcc: true, src: `
#include <stdio.h>
int main(void) {
    int c, letters = 0, others = 0, k = 0;
    /* bound 100 */
    while ((c = getchar()) != EOF) {
        if (c == '.') break;
        if (c == ' ') continue;
        switch (c) {
        case 'a': case 'e': case 'i': case 'o': case 'u':
            letters += 10;
            break;
        default:
            if (c < 'a') { others++; break; }
            letters++;
        }
    }
    /* bound 10 */
    do { k += 2; } while (k < 7);
    putchar(letters); putchar(others); putchar(k);
    return 0;
}`, cases: [{input: "hi a. zzz", output: [1 + 10 + 10, 0, 8]}, {input: "AB c", output: [1, 2, 8]}]},
  {name: "signed overflow halts 5 (C: undefined)", src: `
#include <stdio.h>
int main(void) { int x = 2147483647; int d = getchar(); x += d; putchar(x & 255); return 0; }`,
    cases: [{input: "\x01", halt: 5}, {input: "", output: [254]}]},
  {name: "division by zero halts 6", src: `
#include <stdio.h>
int main(void) { int d = getchar() - 'a'; putchar(100 / d); return 0; }`, cases: [{input: "a", halt: 6}, {input: "b", output: [100]}]},
  {name: "a shift by the width halts 7", src: `
#include <stdio.h>
int main(void) { unsigned int s = (unsigned int)getchar(); putchar((int)((1u << s) & 255u)); return 0; }`, cases: [{input: "\x20", halt: 7}, {input: "\x03", output: [8]}]},
  {name: "an index out of range halts 4", src: `
#include <stdio.h>
#include <stdint.h>
uint8_t buf[4];
int main(void) { int i = getchar(); buf[i] = 1; putchar(buf[3]); return 0; }`, cases: [{input: "\x04", halt: 4}, {input: "\x03", output: [1]}]},
  {name: "a loop past its stated bound halts 9", src: `
#include <stdio.h>
int main(void) { int n = 0; /* bound 3 */ while (getchar() != EOF) n++; putchar(n); return 0; }`, cases: [{input: "abcd", halt: 9}, {input: "abc", output: [3]}]},
  {name: "recursion past depth=N halts 32 (helpers count as calls)", src: `
/* mosaic: depth=5 */
#include <stdio.h>
int down(int n) { if (n == 0) return 0; return 1 + down(n - 1); }
int main(void) { putchar(down(getchar() - '0')); return 0; }`, cases: [{input: "3", output: [3]}, {input: "4", halt: 32}]},
  {name: "more output than output=N halts 4", src: `
/* mosaic: output=2 */
#include <stdio.h>
int main(void) { putchar(1); putchar(2); if (getchar() == 'x') putchar(3); return 0; }`, cases: [{input: "", output: [1, 2]}, {input: "x", halt: 4}]},
  {name: "exit status: 12..31 halt with that code, others halt 10", src: `
#include <stdio.h>
int main(void) { int c = getchar(); putchar('z'); return c == EOF ? 0 : c - 'a'; }`, cases: [{input: "", output: [122]}, {input: "u", halt: 20}, {input: "h", halt: 10}]},
  {name: "status=byte: the exit status as the last output byte", src: `
/* mosaic: status=byte */
#include <stdio.h>
int main(void) { putchar('k'); return 300; }`, cases: [{input: "", output: [107, 44]}]},
  {name: "file-level tables: const bytes as data, initialised ints, a 2-D array", gcc: true, src: `
#include <stdio.h>
#include <stdint.h>
static const uint8_t bytes[5] = {1, 2, 3, 250, 0};
int ints[3] = {-1, 70000, 3};
long long wide[2] = {-5LL, 4294967296LL};
uint32_t grid[2][3] = {{1, 2, 3}, {4, 5, 6}};
int main(void) {
    grid[1][2] += 10u;
    putchar(bytes[3]); putchar(ints[0] & 255); putchar(ints[1] >> 8 & 255);
    putchar((int)(wide[0] & 255)); putchar((int)(wide[1] >> 32));
    putchar((int)grid[1][2]); putchar((int)grid[0][1]);
    return 0;
}`, cases: [{input: "", output: [250, 255, 17, 251, 1, 16, 2]}]},
  {name: "file-level struct initializer and omitted trailing fields", gcc: true, src: `
#include <stdio.h>
#include <stdint.h>
struct config { int first; uint8_t second; uint32_t third; };
struct config value = {7};
int main(void) { putchar(value.first); putchar(value.second); putchar(value.third); return 0; }
`, cases: [{input: "", output: [7, 0, 0]}]},
];
