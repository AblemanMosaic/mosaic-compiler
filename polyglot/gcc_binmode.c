/* Used only by the tests, for the GCC reference builds of the examples: on Windows it puts the
   standard input and output in binary mode before main runs, so that bytes pass unchanged (no
   carriage return is added or removed). Elsewhere it does nothing. It is linked beside an
   example; no example includes it. */
typedef int mosaic_gcc_binmode_unit;
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#include <stdio.h>
__attribute__((constructor)) static void mosaic_binary_streams(void) {
    _setmode(_fileno(stdin), _O_BINARY);
    _setmode(_fileno(stdout), _O_BINARY);
}
#endif
