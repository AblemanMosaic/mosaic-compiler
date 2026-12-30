/* Count CSV fields and records using a file-level initialized configuration record.
   This counts separators, not quoted CSV fields. */
/* mosaic: fuel=500000 input=4096 output=128 */
#include <stdio.h>
#include <stdint.h>

struct config { int separator; int newline; int marker; };
struct config csv = { ',', '\n', ':' };

void put_decimal(int value) {
    uint8_t digits[12];
    int count = 0;
    /* bound 12 */
    do { digits[count++] = (uint8_t)('0' + value % 10); value /= 10; } while (value > 0);
    /* bound 12 */
    while (count > 0) putchar(digits[--count]);
}

int main(void) {
    int fields = 0, records = 0, in_record = 0;
    int ch = getchar();
    /* bound 4096 */
    while (ch != EOF) {
        if (ch == csv.separator) { fields++; in_record = 1; }
        else if (ch == csv.newline) { records++; fields++; in_record = 0; }
        else in_record = 1;
        ch = getchar();
    }
    if (in_record) { records++; fields++; }
    put_decimal(records);
    putchar(csv.marker);
    put_decimal(fields);
    putchar('\n');
    return 0;
}
