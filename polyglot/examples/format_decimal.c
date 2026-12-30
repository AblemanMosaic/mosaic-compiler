/* Decimal formatting without printf, within Mosaic's bounded C11 subset.
   The input is at most 20 decimal digits followed by newline or EOF. */
/* mosaic: fuel=2000000 input=64 output=32 */
#include <stdio.h>
#include <stdint.h>

void put_u64(uint64_t value) {
    unsigned char digits[20];
    int used = 0;
    if (value == 0) {
        putchar('0');
        return;
    }
    /* bound 20 */
    while (value != 0) {
        uint64_t quotient = value / 10u;
        digits[used] = (unsigned char)(value - quotient * 10u);
        used++;
        value = quotient;
    }
    /* bound 20 */
    while (used > 0) {
        used--;
        putchar('0' + digits[used]);
    }
}

int main(void) {
    uint64_t value = 0;
    int c;
    /* bound 21 */
    while (1) {
        c = getchar();
        if (c == EOF || c == '\n') break;
        if (c < '0' || c > '9') break;
        value = value * 10u + (uint64_t)(c - '0');
    }
    put_u64(value);
    putchar('\n');
    return 0;
}
