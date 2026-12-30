/* A CSV reader as a state machine (RFC 4180 quoting: a quoted field may hold commas, line feeds
   and doubled quotes). For every record it prints the number of fields and the length of each
   field's value, then a summary line. A quote left open at the end of the input is an error:
   the program ends with status 12 (and prints nothing more). */
/* mosaic: fuel=4000000 input=65536 output=65536 */
#include <stdio.h>

enum { FIELD_START, UNQUOTED, QUOTED, QUOTE_IN_QUOTED };

int field_lengths[256];

void put_decimal(int v) {
    int digits[10];
    int n = 0;
    /* bound 10 */
    do { digits[n++] = v % 10; v /= 10; } while (v > 0);
    /* bound 10 */
    while (n > 0) putchar('0' + digits[--n]);
}

void end_record(int fields) {
    put_decimal(fields);
    putchar(':');
    /* bound 256 */
    for (int k = 0; k < fields; k++) {
        putchar(' ');
        put_decimal(field_lengths[k]);
    }
    putchar('\n');
}

int main(void) {
    int state = FIELD_START;
    int fields = 0, length = 0, records = 0, widest = 0;
    int c;
    /* bound 65537 */
    for (;;) {
        c = getchar();
        if (c == '\r') continue;
        switch (state) {
        case QUOTED:
            if (c == EOF) return 12;
            if (c == '"') state = QUOTE_IN_QUOTED;
            else length++;
            continue;
        case QUOTE_IN_QUOTED:
            if (c == '"') { length++; state = QUOTED; continue; }
            state = UNQUOTED;
            break;
        case FIELD_START:
            length = 0;
            if (c == '"') { state = QUOTED; continue; }
            state = UNQUOTED;
            break;
        default:
            break;
        }
        if (c == ',' || c == '\n' || c == EOF) {
            if (c == EOF && fields == 0 && length == 0) break;
            if (fields < 256) field_lengths[fields] = length;
            fields++;
            if (length > widest) widest = length;
            state = FIELD_START;
            if (c != ',') {
                end_record(fields < 256 ? fields : 256);
                records++;
                fields = 0;
            }
            if (c == EOF) break;
            continue;
        }
        length++;
    }
    put_decimal(records);
    putchar(' ');
    put_decimal(widest);
    putchar('\n');
    return 0;
}
