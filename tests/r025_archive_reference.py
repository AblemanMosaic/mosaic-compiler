"""Optional local comparison with the exact user-retained R025 Python frontend evaluator.

Usage: python tests/r025_archive_reference.py PATH_TO_R025_HANDOFF_ZIP
The archive is not part of this repository. This test extracts only two Python modules to a
temporary directory, uses their original parsers/evaluator, then runs the local adapters.
"""
from __future__ import annotations

import hashlib
import importlib
import pathlib
import subprocess
import sys
import tempfile
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
ARCHIVE_SHA256 = "30d40b58c21027d67dad721f218e37fe54cc4f1e3c9c0738611c32c45579f843"
CASES = {
    "scheme": [
        (ROOT / "polyglot/scheme/examples/r025.scm").read_text(encoding="utf-8"),
        "(define (mosaic-main) (let ((x 18446744073709551615)) (+ x 1)))",
        "(define (mosaic-main) (let ((x 0)) (- x 1)))",
        "(define (mosaic-main) (let ((x 7) (y (+ x 2))) (* y 5)))",
        "(define (mosaic-main) (let ((x 6)) (if (> x 4) (+ x 3) (- x 2))))",
    ],
    "basic": [
        (ROOT / "polyglot/basic/examples/r025.bas").read_text(encoding="utf-8"),
        "10 RESULT 2 + 3 * 4\n",
        "10 RESULT (2 + 3) * 4\n",
        "10 LET A = 7\n20 LET B = A + 2\n30 RESULT B * 5\n",
        "10 RESULT 18446744073709551615 * 2\n",
    ],
}


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit("usage: python tests/r025_archive_reference.py PATH_TO_R025_HANDOFF_ZIP")
    archive = pathlib.Path(sys.argv[1])
    if hashlib.sha256(archive.read_bytes()).hexdigest() != ARCHIVE_SHA256:
        raise SystemExit("R025 archive SHA-256 mismatch")
    with tempfile.TemporaryDirectory(prefix="mosaic-r025-ref-") as directory:
        work = pathlib.Path(directory)
        with zipfile.ZipFile(archive) as package:
            for name in ("language_frontends_v2.py", "frontend_diagnostics.py"):
                member = next(member for member in package.namelist()
                              if member.endswith("/compiler-successor/" + name))
                (work / name).write_bytes(package.read(member))
        sys.path.insert(0, str(work))
        reference = importlib.import_module("language_frontends_v2")
        checks = 0
        for language, sources in CASES.items():
            parser = getattr(reference, "parse_" + language)
            adapter = ROOT / "polyglot" / language / "compile.mjs"
            for index, source in enumerate(sources):
                program, _admission = parser(source.encode(), source)
                expected = reference.evaluate(program)
                file = work / f"{language}_{index}.txt"
                file.write_text(source, encoding="utf-8")
                done = subprocess.run(["node", str(adapter), "run", str(file)], cwd=ROOT,
                                      capture_output=True, text=True, check=True)
                actual = int(done.stdout.strip())
                if actual != expected:
                    raise AssertionError(f"{language} case {index}: R025={expected}, Tessera={actual}")
                checks += 1
        print(f"RESULT PASS {checks} R025 archived-evaluator comparisons (Scheme and BASIC)")


if __name__ == "__main__":
    main()
