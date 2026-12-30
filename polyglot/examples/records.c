/* Records with a struct: lines "name score" (a name of 1..8 letters, a score of up to six
   digits with an optional minus sign) are read into an array of structs, sorted by score, highest
   first and stable, by insertion sort with whole-record assignment, and printed with their rank
   and input line. Status 12: a bad name; 13: a bad score; 14: more than 64 lines. */
/* mosaic: fuel=4000000 input=4096 output=8192 */
#include <stdio.h>
#include <stdint.h>

struct entry {
    int line;
    int score;
    uint8_t name[8];
    int name_length;
};

struct entry table[64];
struct entry moving;
int count;

void put_decimal(int v) {
    uint8_t digits[12];
    int n = 0;
    if (v < 0) { putchar('-'); v = -v; }
    /* bound 12 */
    do { digits[n++] = (uint8_t)('0' + v % 10); v /= 10; } while (v > 0);
    /* bound 12 */
    while (n > 0) putchar(digits[--n]);
}

void print_entry(const struct entry e[], int k, int rank) {
    put_decimal(rank);
    putchar(' ');
    /* bound 8 */
    for (int j = 0; j < e[k].name_length; j++) putchar(e[k].name[j]);
    putchar(' ');
    put_decimal(e[k].score);
    putchar(' ');
    putchar('(');
    put_decimal(e[k].line);
    putchar(')');
    putchar('\n');
}

int main(void) {
    int c = getchar();
    /* bound 65 */
    while (c != EOF) {
        if (count == 64) return 14;
        int length = 0;
        /* bound 9 */
        while ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')) {
            if (length == 8) return 12;
            table[count].name[length++] = (uint8_t)c;
            c = getchar();
        }
        if (length == 0 || c != ' ') return 12;
        table[count].name_length = length;
        c = getchar();
        int negative = 0, digits = 0, value = 0;
        if (c == '-') { negative = 1; c = getchar(); }
        /* bound 7 */
        while (c >= '0' && c <= '9') {
            if (digits == 6) return 13;
            value = value * 10 + (c - '0');
            digits++;
            c = getchar();
        }
        if (digits == 0 || (c != '\n' && c != EOF)) return 13;
        table[count].score = negative ? -value : value;
        table[count].line = count + 1;
        count++;
        if (c == '\n') c = getchar();
    }
    /* bound 64 */
    for (int i = 1; i < count; i++) {
        moving = table[i];
        int j = i;
        /* bound 64 */
        while (j > 0 && table[j - 1].score < moving.score) {
            table[j] = table[j - 1];
            j--;
        }
        table[j] = moving;
    }
    /* bound 64 */
    for (int k = 0; k < count; k++) print_entry(table, k, k + 1);
    return 0;
}
