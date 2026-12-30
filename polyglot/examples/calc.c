/* An integer expression evaluator by recursive descent, in the manner of TinyExpr: + - * / %,
   unary minus, parentheses, one expression a line. It prints the value of each line, or an error
   word: "syntax", "division by zero", "range" (a value beyond one billion in magnitude) or
   "nesting" (parentheses and unary minus signs nested deeper than 20). The recursion is bounded
   by that check: main, line, expression, term and factor, then at most three calls a level,
   and one call of a helper (peek, check or putchar) at the deepest point: 5 + 60 + 1 = 66 calls
   active at most, which the annotation states with some room. */
/* mosaic: fuel=8000000 input=4096 output=8192 depth=70 */
#include <stdio.h>
#include <stdint.h>

#define LIMIT 1000000000LL

uint8_t text[4096];
int length;
int pos;
int error;
int level;

int peek(void) {
    /* bound 4096 */
    while (pos < length && text[pos] == ' ') pos++;
    return pos < length ? text[pos] : -1;
}

long long check(long long v) {
    if (v > LIMIT || v < -LIMIT) { if (error == 0) error = 3; return 0; }
    return v;
}

long long expression(void);

long long factor(void) {
    int c = peek();
    if (c == '-') {
        pos++;
        if (++level > 20) { if (error == 0) error = 4; return 0; }
        long long v = check(-factor());
        level--;
        return v;
    }
    if (c == '(') {
        pos++;
        if (++level > 20) { if (error == 0) error = 4; return 0; }
        long long v = expression();
        level--;
        if (peek() != ')') { if (error == 0) error = 1; return 0; }
        pos++;
        return v;
    }
    if (c < '0' || c > '9') { if (error == 0) error = 1; return 0; }
    long long v = 0;
    /* bound 4096 */
    while (pos < length && text[pos] >= '0' && text[pos] <= '9') {
        v = check(v * 10 + (text[pos] - '0'));
        pos++;
    }
    return v;
}

long long term(void) {
    long long v = factor();
    /* bound 4096 */
    for (;;) {
        int c = peek();
        if (c != '*' && c != '/' && c != '%') return v;
        pos++;
        long long w = factor();
        if (error != 0) return 0;
        if (c == '*') v = check(v * w);
        else if (w == 0) { error = 2; return 0; }
        else if (c == '/') v = v / w;
        else v = v % w;
    }
}

long long expression(void) {
    long long v = term();
    /* bound 4096 */
    for (;;) {
        int c = peek();
        if (c != '+' && c != '-') return v;
        pos++;
        long long w = term();
        v = check(c == '+' ? v + w : v - w);
    }
}

static const uint8_t words[40] = {
    's', 'y', 'n', 't', 'a', 'x', 0, 0, 0, 0,
    'd', 'i', 'v', 'i', 's', 'i', 'o', 'n', 0, 0,
    'r', 'a', 'n', 'g', 'e', 0, 0, 0, 0, 0,
    'n', 'e', 's', 't', 'i', 'n', 'g', 0, 0, 0};

void put_text(int which) {
    /* bound 10 */
    for (int k = 0; k < 10 && words[(which - 1) * 10 + k] != 0; k++) putchar(words[(which - 1) * 10 + k]);
}

void put_decimal(long long v) {
    uint8_t digits[20];
    int n = 0;
    if (v < 0) { putchar('-'); v = -v; }
    /* bound 20 */
    do { digits[n++] = (uint8_t)('0' + v % 10); v /= 10; } while (v > 0);
    /* bound 20 */
    while (n > 0) putchar(digits[--n]);
}

void line(void) {
    pos = 0; error = 0; level = 0;
    long long v = expression();
    if (error == 0 && peek() != -1) error = 1;
    if (error != 0) { putchar('!'); putchar(' '); put_text(error); }
    else { putchar('='); putchar(' '); put_decimal(v); }
    putchar('\n');
}

int main(void) {
    int c;
    /* bound 4097 */
    do {
        c = getchar();
        if (c == '\n' || c == EOF) {
            if (length > 0) line();
            length = 0;
        } else text[length++] = (uint8_t)c;
    } while (c != EOF);
    return 0;
}
