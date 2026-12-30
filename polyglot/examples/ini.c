/* An INI reader in the manner of inih: [section] lines, name=value or name: value pairs, full
   line comments starting with ; or #, inline comments starting with ; after a space, and
   whitespace trimmed around names and values. Prints every pair as section.name=value.
   A line longer than 200 bytes ends the program with status 13, a line that is neither a
   section, a pair nor a comment with status 14. */
/* mosaic: fuel=8000000 input=65536 output=65536 */
#include <stdio.h>
#include <stdint.h>

#define MAX_LINE 200

uint8_t line[MAX_LINE];
uint8_t section[MAX_LINE];
int section_length;

int is_space(int c) { return c == ' ' || c == '\t' || c == '\r'; }

int skip_forward(const uint8_t s[], int i, int end) {
    /* bound 200 */
    while (i < end && is_space(s[i])) i++;
    return i;
}

int skip_back(const uint8_t s[], int start, int end) {
    /* bound 200 */
    while (end > start && is_space(s[end - 1])) end--;
    return end;
}

void put_bytes(const uint8_t s[], int from, int to) {
    /* bound 200 */
    for (int k = from; k < to; k++) putchar(s[k]);
}

/* returns 0, or the status the program ends with */
int handle_line(int n) {
    int start = skip_forward(line, 0, n);
    int end = skip_back(line, start, n);
    if (start == end || line[start] == ';' || line[start] == '#') return 0;
    if (line[start] == '[') {
        int close = start + 1;
        /* bound 200 */
        while (close < end && line[close] != ']') close++;
        if (close == end) return 14;
        int from = skip_forward(line, start + 1, close);
        int to = skip_back(line, from, close);
        section_length = 0;
        /* bound 200 */
        for (int k = from; k < to; k++) section[section_length++] = line[k];
        return 0;
    }
    int split = start;
    /* bound 200 */
    while (split < end && line[split] != '=' && line[split] != ':') split++;
    if (split == end) return 14;
    int value_end = end;
    /* bound 200 */
    for (int k = split + 1; k < end; k++) {
        if (line[k] == ';' && is_space(line[k - 1])) { value_end = k; break; }
    }
    int name_end = skip_back(line, start, split);
    int value_start = skip_forward(line, split + 1, value_end);
    value_end = skip_back(line, value_start, value_end);
    put_bytes(section, 0, section_length);
    putchar('.');
    put_bytes(line, start, name_end);
    putchar('=');
    put_bytes(line, value_start, value_end);
    putchar('\n');
    return 0;
}

int main(void) {
    int n = 0;
    int c;
    /* bound 65537 */
    do {
        c = getchar();
        if (c == '\n' || c == EOF) {
            int status = handle_line(n);
            if (status != 0) return status;
            n = 0;
        } else {
            if (n == MAX_LINE) return 13;
            line[n++] = (uint8_t)c;
        }
    } while (c != EOF);
    return 0;
}
