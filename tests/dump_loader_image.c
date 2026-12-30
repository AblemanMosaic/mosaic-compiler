/* Independent projection reference for the compiler-built Tessera projector. */
#include <stdio.h>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif
#include "mosaic-loader.h"

int main(int argc, char **argv) {
    mosaic_program program;
    size_t length;
    if (argc != 2) return 2;
    if (mosaic_load(&program, argv[1])) {
        fprintf(stderr, "%s\n", program.error);
        return 1;
    }
    length = program.entry + 32;
#ifdef _WIN32
    _setmode(_fileno(stdout), _O_BINARY);
#endif
    if (fwrite(program.image, 1, length, stdout) != length) {
        mosaic_unload(&program);
        return 3;
    }
    mosaic_unload(&program);
    return 0;
}
