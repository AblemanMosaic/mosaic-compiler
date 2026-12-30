"""Independent Python evaluator for the admitted COMP20C COBOL storage slice."""
import re
import sys

MASK = (1 << 64) - 1


def evaluate(source: bytes) -> int:
    rows = [line.strip() for line in source.decode("ascii").splitlines() if line.strip()]
    assert re.fullmatch(r"IDENTIFICATION DIVISION\.", rows[0], re.I)
    assert re.fullmatch(r"PROGRAM-ID\.\s+[A-Z][A-Z0-9-]*\.", rows[1], re.I)
    assert re.fullmatch(r"DATA DIVISION\.", rows[2], re.I)
    assert re.fullmatch(r"WORKING-STORAGE SECTION\.", rows[3], re.I)
    position, storage = 4, {}
    while not re.fullmatch(r"PROCEDURE DIVISION\.", rows[position], re.I):
        match = re.fullmatch(r"01\s+([A-Z][A-Z0-9-]*)\s+PIC\s+9\(([0-9]+)\)\s+VALUE\s+([0-9]+)\.", rows[position], re.I)
        if match is None:
            raise ValueError("unsupported declaration")
        storage[match.group(1).lower()] = int(match.group(3)) & MASK
        position += 1
    position += 1
    while rows[position].upper().startswith("ADD "):
        match = re.fullmatch(r"ADD\s+([A-Z][A-Z0-9-]*)\s+TO\s+([A-Z][A-Z0-9-]*)\.", rows[position], re.I)
        if match is None:
            raise ValueError("unsupported ADD")
        addend, target = match.group(1).lower(), match.group(2).lower()
        storage[target] = (storage[target] + storage[addend]) & MASK
        position += 1
    display = re.fullmatch(r"DISPLAY\s+([A-Z][A-Z0-9-]*)\.", rows[position], re.I)
    if display is None:
        raise ValueError("DISPLAY is required")
    assert re.fullmatch(r"STOP RUN\.", rows[position + 1], re.I)
    assert position + 2 == len(rows)
    return storage[display.group(1).lower()]


if __name__ == "__main__":
    print(evaluate(sys.stdin.buffer.read()))
