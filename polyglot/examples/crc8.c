/* CRC-8 over the input bytes, table-driven: the table is built for a polynomial, then each byte
   costs one lookup. Two variants: polynomial 0x97 ("C2") with initial value 0, and polynomial
   0x1d with initial value 0xff. Prints both as two hex digits on one line each. */
/* mosaic: fuel=2000000 input=4096 output=64 */
#include <stdio.h>
#include <stdint.h>

uint8_t table[256];
uint8_t message[4096];

void put_hex(unsigned int v, int digits) {
    /* bound 8 */
    while (digits > 0) {
        digits--;
        unsigned int d = (v >> (4 * digits)) & 15u;
        putchar(d < 10 ? '0' + (int)d : 'a' + (int)d - 10);
    }
}

void build_table(uint8_t poly) {
    /* bound 256 */
    for (int i = 0; i < 256; i++) {
        uint8_t r = (uint8_t)i;
        /* bound 8 */
        for (int b = 0; b < 8; b++) {
            if (r & 0x80) r = (uint8_t)((r << 1) ^ poly);
            else r = (uint8_t)(r << 1);
        }
        table[i] = r;
    }
}

uint8_t crc8(const uint8_t msg[], size_t length, uint8_t init) {
    uint8_t crc = init;
    /* bound 4096 */
    for (size_t i = 0; i < length; i++) crc = table[crc ^ msg[i]];
    return crc;
}

int main(void) {
    size_t n = 0;
    int c;
    /* bound 4096 */
    while ((c = getchar()) != EOF) {
        message[n] = (uint8_t)c;
        n++;
    }
    build_table(0x97);
    put_hex(crc8(message, n, 0), 2);
    putchar('\n');
    build_table(0x1d);
    put_hex(crc8(message, n, 0xff), 2);
    putchar('\n');
    return 0;
}
