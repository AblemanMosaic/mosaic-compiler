/* Adler-32, the checksum of the zlib format (RFC 1950): two sums modulo 65521 over the input
   bytes. The modulo is taken once every 5552 bytes, as zlib does, which is the most bytes the
   sums can take in 32 bits before they could overflow. Prints eight hex digits. */
/* mosaic: fuel=4000000 input=65536 output=16 */
#include <stdio.h>
#include <stdint.h>

#define BASE 65521u
#define NMAX 5552

void put_hex32(uint32_t v) {
    /* bound 8 */
    for (int s = 28; s >= 0; s -= 4) {
        uint32_t d = (v >> s) & 15u;
        putchar(d < 10u ? '0' + (int)d : 'a' + (int)d - 10);
    }
}

int main(void) {
    uint32_t a = 1, b = 0;
    int pending = 0;
    int c;
    /* bound 65536 */
    while ((c = getchar()) != EOF) {
        a += (uint32_t)c;
        b += a;
        pending++;
        if (pending == NMAX) {
            a %= BASE;
            b %= BASE;
            pending = 0;
        }
    }
    a %= BASE;
    b %= BASE;
    put_hex32((b << 16) | a);
    putchar('\n');
    return 0;
}
