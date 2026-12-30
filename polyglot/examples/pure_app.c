/* The whole-program fixture of the Polyglot lab (v28 pure application): a helper and main.
   The program's result is its exit status, 55. With status=byte the Mosaic program writes that
   status as its one output byte, since a Tessera program's exit code is its halt code. */
/* mosaic: fuel=100000 input=16 output=16 status=byte */

int sum_to(int x) {
    int sum = 0;
    /* bound 1000 */
    for (int i = 0; i <= x; i++) { sum += i; }
    return sum;
}

int main(void) { return sum_to(10); }
