/* CRC-32 (the one of zlib, Ethernet and PNG: reflected polynomial 0xedb88320, initial value and
   final xor 0xffffffff), table-driven, over the input bytes read one at a time. Prints the CRC as
   eight hex digits, a space and the byte count in decimal. */
/* mosaic: fuel=4000000 input=65536 output=64 */
#include <stdio.h>
#include <stdint.h>

uint32_t table[256];

void make_table(void) {
    /* bound 256 */
    for (uint32_t n = 0; n < 256u; n++) {
        uint32_t c = n;
        /* bound 8 */
        for (int k = 0; k < 8; k++) c = (c & 1u) ? 0xedb88320u ^ (c >> 1) : c >> 1;
        table[n] = c;
    }
}

void put_hex32(uint32_t v) {
    /* bound 8 */
    for (int s = 28; s >= 0; s -= 4) {
        uint32_t d = (v >> s) & 15u;
        putchar(d < 10u ? '0' + (int)d : 'a' + (int)d - 10);
    }
}

void put_decimal(unsigned long long v) {
    uint8_t digits[20];
    int n = 0;
    /* bound 20 */
    do {
        digits[n] = (uint8_t)('0' + v % 10u);
        n++;
        v /= 10u;
    } while (v != 0u);
    /* bound 20 */
    while (n > 0) { n--; putchar(digits[n]); }
}

int main(void) {
    make_table();
    uint32_t crc = 0xffffffffu;
    unsigned long long count = 0;
    int c;
    /* bound 65537 */
    for (;;) {
        c = getchar();
        if (c == EOF) break;
        crc = table[(crc ^ (uint32_t)c) & 0xffu] ^ (crc >> 8);
        count++;
    }
    put_hex32(crc ^ 0xffffffffu);
    putchar(' ');
    put_decimal(count);
    putchar('\n');
    return 0;
}
