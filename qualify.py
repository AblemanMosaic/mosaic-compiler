"""Build and qualification of the Mosaic Compiler, r025.

Full modes use build/ and qualification/. --ordinary uses a temporary directory.

  0. derived bytes: the Win64 compiler source is what source/make_win64_compiler_source.py derives
     from the base source; the sin/cos bytes in the source are what source/mosaic_libm.py builds;
     the wasm library bytes in the source are the JS target's;
  1. bootstrap with no binary: tools/bootstrap.mjs has the JavaScript target compile the compiler's
     source to a WebAssembly module, and that module compile the same source to
     build/mosaic-compiler.exe; the result, run natively, must rebuild itself byte for byte;
  2. the base language: tests/base-fixtures (run natively, or refused at the stated place), the
     literal kit and the operator kit;
     2b. r006: every source under tests/ and lib/ compiles to the bytes r005 gave, or is refused
     with r005's code (tests/r005_compat.mjs); the r006 forms agree three ways (tests/r006_kit.mjs);
     the counted loop, named require codes and f64 spellings of r008 (tests/r008_kit.mjs);
     r009: the counted loop over every integer type (tests/r009_for_types.mjs); the nesting
     limit, the runner's halts 2 and 11 and the base profile (tests/r009_differences.mjs);
     the bound on call depth, (depth N) (tests/r009_depth.mjs); region parameters
     (tests/r009_regions.mjs); array fields, geta, puta and copy (tests/r009_records.mjs);
     several regions per platform binding and the C host of a compiled program
     (tests/r009_bindings.mjs);
     2c. the surfaces: examples/, the explain tool, LANGUAGE.json against the JS target, Calima
     (its own tests, and its examples through the compiler), source maps (with every expression:
     tests/r009_finemap.mjs), the playground's logic;
  3. (target wasm) against the JS target (wasm/sh2-wasm-f64.js) on fixtures, modules, edge programs,
     random programs, mutants and programs full of host calls: the same bytes or refused by both
     (listed divergences excepted); the strict JS target (wasm/sh2-wasm-f64-strict.js) accepts
     exactly what the compiler accepts, with the same bytes; the native compiler accepts and
     refuses the same sources;
  4. native runs against wasm runs (tests/native_kit.py): every host call, output, halt code, fuel
     left and arena; a fuel sweep; missing tables and null entries; programs run by themselves;
     controls that must differ;
  5. the typed demo with the byte-emitted bridge against the same module run as WebAssembly;
  6. node tests/run.mjs; tests/e2e_s3.mjs with the compiler's module.

Not repeated here: comparisons with compilers older than r005, which were made on the private line
before publication.

Full modes need Windows on x64, Python 3.12 and Node 22. The retained C carrier route also needs
gcc and objdump; --no-gcc uses the byte decoder and Python carrier.
Usage: python -B qualify.py            (C carrier, 4 worker processes; about fifteen minutes)
       python -B qualify.py --build    (steps 0 and 1 only: a few seconds)
       python -B qualify.py --no-gcc   (full projected corpus via Python carrier, plus standalone runs)
       python -B qualify.py --ordinary (Windows or Linux, local compiler, ordinary corpus only)
       python -B qualify.py --all      (all 13,694 r006 programs instead of one in nine)
       python -B qualify.py --seed=PATH  (also: this older compiler binary builds the same bytes)
"""
from __future__ import annotations

import hashlib
import importlib.util
import json
import multiprocessing
import os
import re
import shutil
import struct
import subprocess
import sys
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parent
COMPILER = ROOT / "build/mosaic-compiler.exe"
TARGET = b"(target wasm)\n"
LIBRARY_COUNTS = (1, 127, 128, 200, 16384)
WORKERS = 4
RANDOM_PROGRAMS, RANDOM_MUTANTS, CALL_PROGRAMS = 1500, 4500, 1200
FUEL_SWEEP = 80


def digest(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()


def compile_with(exe: Path, source: bytes) -> tuple[int, bytes]:
    done = subprocess.run([str(exe)], input=source, capture_output=True, timeout=300, check=False)
    if (sys.platform == "linux" and 0 < done.returncode < 256 and not done.stdout and
            len(done.stderr) == 16 and done.stderr.startswith(b"MCDIAG01")):
        offset = struct.unpack_from("<Q", done.stderr, 8)[0]
        if offset > len(source):
            raise RuntimeError("INVALID_DIAGNOSTIC_OFFSET")
        return (offset << 8) | done.returncode, b""
    if done.stderr or done.returncode < 0:
        raise RuntimeError(f"COMPILER_STDERR:{exe.name}:{done.stderr[:200]!r}")
    return done.returncode & 0xFFFFFFFF, done.stdout


def accepted(result: tuple[int, bytes], label: str) -> bytes:
    code, out = result
    if code or not out:
        raise RuntimeError(f"{label}: exit {code} (category {code & 255}, byte {code >> 8}), {len(out)} bytes")
    return out


def load(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def x86_library_in_source(base: str) -> bytes:
    start = base.index(" (fn emitlib ")
    end = base.index("\n (fn ", start + 1)
    out = bytearray()
    for kind, value in re.findall(r"\(call (le|b) \(u64 (\d+)\)", base[start:end]):
        out += int(value).to_bytes(8, "little") if kind == "le" else bytes([int(value)])
    return bytes(out)


def js_reference(sources: list[bytes], work: Path, target: str = "sh2-wasm-f64.js") -> list[tuple[bytes | None, str]]:
    """What a JS target makes of each source: (module bytes or None, refusal message)."""
    work.mkdir(parents=True, exist_ok=True)
    paths = []
    for k, source in enumerate(sources):
        staged = work / f"{k}.hlir"
        staged.write_bytes(source)
        paths.append(str(staged))
    (work / "programs.txt").write_text("\n".join(paths) + "\n", encoding="utf-8")
    out = work / ("out" if target == "sh2-wasm-f64.js" else "out-strict")
    done = subprocess.run(["node", str(ROOT / "tests/js_reference.js"), str(work / "programs.txt"), str(out), target],
                          capture_output=True, text=True, timeout=3600, check=False)
    rows = [json.loads(line) for line in done.stdout.splitlines() if line.strip()]
    if done.returncode or [row["k"] for row in rows] != list(range(len(sources))):
        raise RuntimeError(f"JS_REFERENCE_FAILED: {len(rows)} of {len(sources)} {done.stderr[-800:]}")
    return [((out / f"{k}.wasm").read_bytes(), "") if row["accepted"] else (None, row["error"])
            for k, row in enumerate(rows)]


def merged_text_demo() -> bytes:
    """tests/modules/text_demo.hlir with the text library's forms merged in, as tests/run.mjs does."""
    source = (ROOT / "lib/text.hlir").read_text(encoding="ascii")
    forms, depth, start, comment = [], 0, -1, False
    for i, ch in enumerate(source):
        if comment:
            comment = ch != "\n"
        elif ch == ";":
            comment = True
        elif ch == "(":
            depth += 1
            if depth == 2:
                start = i
        elif ch == ")":
            if depth == 2 and start >= 0:
                forms.append(source[start:i + 1])
                start = -1
            depth -= 1
    picked = [f for f in forms if re.match(r"\((define|fn) tx_", f) and not re.match(r"\(fn tx_(main|word) ", f)]
    demo = (ROOT / "tests/modules/text_demo.hlir").read_text(encoding="ascii")
    marker = ";;@@TEXT-LIBRARY@@"
    if demo.count(marker) != 1:
        raise RuntimeError("TEXT_DEMO_MARKER")
    return demo.replace(marker, "\n".join(" " + f for f in picked)).encode("ascii")


def both(source: bytes, compiler: Path) -> tuple[tuple[int, bytes], tuple[int, bytes]]:
    """The compiler's native and wasm results of a module text."""
    return compile_with(compiler, source), compile_with(compiler, TARGET + source)


def parallel(work, items: list) -> list:
    with ThreadPoolExecutor(WORKERS) as pool:       # each thread waits for one compiler process
        return list(pool.map(work, items))


def refusal(code: int) -> list[int]:
    return [code & 255, code >> 8]


def as_wasm(native: tuple[int, bytes], wasm: tuple[int, bytes]) -> bool:
    """Is a native result what the wasm target says: accepted, or the same refusal at the same place?
    (Offset 0 in both: a part of a form is missing and the compiler names no place.)"""
    if wasm[0] == 0 or native[0] == 0 or (wasm[0] >> 8 == 0 and native[0] >> 8 == 0):
        return wasm[0] == native[0]
    return (native[0] & 255, (native[0] >> 8) + len(TARGET)) == (wasm[0] & 255, wasm[0] >> 8)


def prove_chunk(job):
    items, scratch, options, carrier, tessera_tools, writer, compiler = job
    # Replay before the worker reuses its folder for another chunk.
    folder = scratch / f"worker-{multiprocessing.current_process()._identity[0] % WORKERS}"
    kit = load("native_kit", ROOT / "tests/native_kit.py")
    if writer != compiler:
        options["linux_compiler"] = compiler
        options["wasm_compiler"] = compiler
    rows = kit.prove(items, writer, carrier, folder, **options)
    alone = kit.standalone_equals(items, folder, linux=writer != compiler) if options.get("alone") else None
    replay = None
    if tessera_tools and any(row.get("equal") for row in rows):
        checked = subprocess.run([sys.executable, "-B", str(ROOT / "tests/native_sequence_full.py"),
                                  *tessera_tools, "--folder", str(folder)],
                                 capture_output=True, text=True, timeout=600)
        lines = checked.stdout.strip().splitlines()
        report = next((line.removeprefix("RESULT_JSON ") for line in lines
                       if line.startswith("RESULT_JSON ")), None)
        if checked.returncode or report is None or not lines[-1].startswith("RESULT PASS"):
            raise RuntimeError(f"TESSERA_CHUNK_FAILED:{folder}:{checked.stdout[-800:]}:{checked.stderr[-800:]}")
        replay = json.loads(report)
    return rows, alone, replay


def prepare_corpus(build: Path, log, compiler: Path, writer: Path):
    # 3. (target wasm) against the JS targets, and natively.
    kit = load("new_forms_kit", ROOT / "tests/new_forms_kit.py")
    nk = load("native_kit", ROOT / "tests/native_kit.py")
    runnable: dict = {}

    def compare(part: str, names: list[str], sources: list[bytes], js_only_allowed: bool) -> dict:
        out = {"programs": len(sources), "byte_identical": 0, "both_refuse": 0, "js_only": [], "native_accepted_too": 0,
               "native_same_refusal": 0, "native_and_wasm_disagree": [], "refusal_categories": Counter(),
               "strict_identical": 0, "strict_refuses_too": 0, "strict_differs": []}
        runnable[part] = []
        work = build / f"wasm-js-{part}"
        for name, text, (js_bytes, js_error), (strict_bytes, strict_error), (native, wasm) in zip(
                names, sources, js_reference(sources, work), js_reference(sources, work, "sh2-wasm-f64-strict.js"),
                parallel(lambda text: both(text, compiler), sources), strict=True):
            code, module = wasm
            if js_bytes is not None and code == 0 and module == js_bytes:
                out["byte_identical"] += 1
            elif js_bytes is None and code and not module:
                out["both_refuse"] += 1
                out["refusal_categories"][str(code & 255)] += 1
            elif js_bytes is not None and code and js_only_allowed:
                at = code >> 8
                out["js_only"].append({"program": name, "category": code & 255, "offset": at,
                                       "text_there": (TARGET + text)[at:at + 60].decode("latin1")})
            else:
                raise RuntimeError(f"NEW_FORM_DIFFERS: {name}: JS {'accepts' if js_bytes else js_error}, compiler exit {code}, {len(module)} bytes")
            if code == 0 and strict_bytes == module:
                out["strict_identical"] += 1
            elif code and strict_bytes is None:
                out["strict_refuses_too"] += 1
            else:
                out["strict_differs"].append({"program": name, "compiler": refusal(code),
                                              "strict": "accepted" if strict_bytes is not None else strict_error})
            if as_wasm(native, wasm):
                out["native_same_refusal" if code else "native_accepted_too"] += 1
                if not code:
                    runnable[part].append((name, text))
            else:
                out["native_and_wasm_disagree"].append({"program": name, "native": refusal(native[0]), "wasm": refusal(code)})
        out["refusal_categories"] = dict(out["refusal_categories"])
        return out

    fixture_list = json.loads((ROOT / "tests/fixtures/EXPECTED.json").read_text(encoding="utf-8"))
    names, texts = [], []
    for kind in ("accept", "refuse"):
        found = sorted(p.name for p in (ROOT / "tests/fixtures" / kind).glob("*.hlir"))
        if found != sorted(fixture_list[kind]):
            raise RuntimeError("FIXTURE_LIST")
        for name in found:
            names.append(f"{kind}/{name}")
            texts.append((ROOT / "tests/fixtures" / kind / name).read_bytes())
    fixtures = compare("fixtures", names, texts, False)
    for name, text in zip(names, texts):
        kind, file = name.split("/")
        code, module = compile_with(compiler, TARGET + text)
        if kind == "accept":
            want = fixture_list[kind][file]
            if code or digest(module) != want["wasm_sha256"] or len(module) != want["wasm_bytes"]:
                raise RuntimeError(f"FIXTURE_HASH:{name}")
        elif code == 0:
            raise RuntimeError(f"FIXTURE_ACCEPTED:{name}")
    fixtures["native_refusals"] = {n: refusal(compile_with(compiler, t)[0]) for n, t in zip(names, texts) if compile_with(compiler, t)[0]}
    module_paths = sorted((ROOT / "tests/modules").glob("*.hlir"))
    modules = compare("modules", [p.name for p in module_paths] + ["text_demo.hlir with lib/text.hlir merged in"],
                      [p.read_bytes() for p in module_paths] + [merged_text_demo()], False)
    edges = kit.edge_programs()
    edge = compare("edges", [n for n, _ in edges], [s for _, s in edges], False)
    listed_divergences = kit.divergences()
    diverge = compare("divergences", [d[0] for d in listed_divergences], [d[1] for d in listed_divergences], True)
    if len(diverge["js_only"]) != len(listed_divergences):
        raise RuntimeError("A_LISTED_DIVERGENCE_IS_GONE")
    for row, (_, _, reason) in zip(diverge["js_only"], listed_divergences):
        row["reason"] = reason
    programs = [kit.generate(seed_number) for seed_number in range(RANDOM_PROGRAMS)]
    generated = compare("random", [f"seed {k}" for k in range(RANDOM_PROGRAMS)], programs, False)
    if generated["byte_identical"] != RANDOM_PROGRAMS or generated["native_accepted_too"] != RANDOM_PROGRAMS:
        raise RuntimeError("A_RANDOM_PROGRAM_WAS_REFUSED")
    mutated = compare("mutants", [f"mutant {k}" for k in range(RANDOM_MUTANTS)],
                      [kit.mutate(programs[k % RANDOM_PROGRAMS], k) for k in range(RANDOM_MUTANTS)], True)
    calls = compare("calls", [f"calls {k}" for k in range(CALL_PROGRAMS)], [nk.generate_calls(k) for k in range(CALL_PROGRAMS)], False)
    if calls["native_accepted_too"] != CALL_PROGRAMS:
        raise RuntimeError("A_CALL_PROGRAM_WAS_REFUSED")
    new_forms = {"fixtures": fixtures, "modules": modules, "edges": edge, "divergences": diverge, "random": generated,
                 "mutants": mutated, "calls": calls}
    log("against the JS target: " + ", ".join(f"{k} {v['byte_identical']}+{v['both_refuse']}+{len(v['js_only'])}, native disagrees {len(v['native_and_wasm_disagree'])}"
                                              for k, v in new_forms.items()))
    strict_differs = {k: v["strict_differs"] for k, v in new_forms.items() if v["strict_differs"]}
    log("strict JS target: " + ", ".join(f"{k} {v['strict_identical']}+{v['strict_refuses_too']}, differs {len(v['strict_differs'])}"
                                         for k, v in new_forms.items()))
    if strict_differs:
        raise RuntimeError(f"STRICT_TARGET_DIFFERS: {json.dumps(strict_differs)[:1500]}")

    # The two base-profile cases lack the required WebAssembly profile.
    # The compiler-name case is reserved by the native writer.
    differences = [(part, d["program"], d["native"], d["wasm"])
                   for part, result in new_forms.items() for d in result["native_and_wasm_disagree"]]
    if differences != [("edges", "bytes_not_sh2", [0, 0], [21, 14]),
                       ("edges", "bytes_not_sh2_max", [0, 0], [21, 14]),
                       ("edges", "bytes_native_compiler", [16, 122], [0, 0])]:
        raise RuntimeError(f"TARGET_DISAGREEMENT_CHANGED: {differences[:5]}")

    def native_corpus(scratch, carrier, tessera_tools=None):
        modules_run = [(p.name, p.read_bytes()) for p in module_paths if p.name.startswith("platform_")]
        platform_fixtures = [i for i in runnable["fixtures"] if "/platform_" in i[0]]
        sweep = [(f"{n} fuel {k}", re.sub(rb"\(fuel \d+\)", b"(fuel %d)" % k, s, count=1))
                 for n, s in modules_run + platform_fixtures for k in range(1, FUEL_SWEEP + 1)]
        parts = [
            ("modules, generated layer in record mode, 200 frames", modules_run, {"layer": True, "frames": 200, "max_log": 1 << 40}),
            ("platform fixtures, layer in record mode, 200 frames", platform_fixtures, {"layer": True, "frames": 200, "max_log": 1 << 40}),
            ("fixtures", runnable["fixtures"], {"frames": 3, "table": "none", "alone": True}),
            ("text_demo merged, 400 frames", runnable["modules"][-1:], {"frames": 400}),
            ("edges", runnable["edges"], {"frames": 2}),
            ("random programs", runnable["random"], {"frames": 2}),
            ("random mutants", runnable["mutants"], {"frames": 2}),
            ("call programs", runnable["calls"], {"frames": 3}),
            ("call programs, layer in record mode", runnable["calls"][:200], {"frames": 3, "layer": True}),
            ("fuel sweep 1 to %d" % FUEL_SWEEP, sweep, {"frames": 3}),
            ("no host table, and by themselves", runnable["calls"][:300], {"frames": 2, "table": "none", "alone": True}),
            ("random programs by themselves", runnable["random"][:600], {"frames": 2, "table": "none", "alone": True}),
            ("entry 0 null", runnable["calls"][:200], {"frames": 2, "table": "0"}),
            ("entry 1 null", runnable["calls"][200:400], {"frames": 2, "table": "1"}),
        ]
        native = {}
        replay_totals = Counter()
        for number, (title, items, options) in enumerate(parts):
            chunks = [(items[k:k + 50], scratch, {**options, "seed": 1 + 1000 * number + k},
                       carrier, tessera_tools, writer, compiler) for k in range(0, len(items), 50)]
            with multiprocessing.Pool(WORKERS) as pool:
                done = pool.map(prove_chunk, chunks, chunksize=1)
            rows = [r for part, _, _ in done for r in part]
            if not items or len(rows) != len(items):
                raise RuntimeError(f"INCOMPLETE_NATIVE_GROUP: {title}: {len(rows)} of {len(items)}")
            bad = [r for r in rows if not r.get("equal")]
            if bad:
                raise RuntimeError(f"NATIVE_RUN_DIFFERS: {title}: {len(bad)} of {len(rows)}: {bad[:3]}")
            native[title] = {"programs": len(rows), "equal": len(rows), "runs": sum(r["frames"] for r in rows), "host_calls_logged": sum(r["calls"] for r in rows),
                             "halts": {str(k): n for k, n in sorted(Counter(h for r in rows for h in r["halts"]).items())}}
            replay_totals.update({k: sum(report[k] for _, _, report in done if report)
                                  for k in ("jobs", "frames", "calls", "arenas", "halts", "over")})
            alone = [a for _, a, _ in done if a]
            if tessera_tools:
                for key, field in (("jobs", "programs"), ("frames", "runs"), ("calls", "host_calls_logged")):
                    if sum(report[key] for _, _, report in done) != native[title][field]:
                        raise RuntimeError(f"INCOMPLETE_TESSERA_REPLAY: {title}: {key}")
            if alone:
                native[title]["by_themselves"] = {k: sum(a[k] for a in alone) for k in ("equal", "halted", "over")}
                differs = [d for a in alone for d in a["differs"]]
                if differs:
                    raise RuntimeError(f"STANDALONE_DIFFERS: {title}: {differs[:5]}")
            log(f"native {title}: {json.dumps(native[title])}")
        native_totals = {k: sum(v[k] for v in native.values()) for k in ("programs", "runs", "host_calls_logged")}
        return native, native_totals, dict(replay_totals) if tessera_tools else None

    return new_forms, runnable, nk, native_corpus


def ordinary(build: Path, log) -> int:
    """Run only the ordinary cross-target and execution checks with the local compiler."""
    import tempfile
    os.environ["MOSAIC_NO_GCC"] = "1"
    os.environ["MOSAIC_BYTE_PROJECTOR"] = "1"
    windows = os.name == "nt"
    suffix = ".exe" if windows else ""
    host = "win64" if windows else "linux"
    binary = COMPILER if windows else build / "mosaic-compiler-linux"
    with tempfile.TemporaryDirectory(prefix="mosaic-ordinary-") as tmp:
        scratch = Path(tmp)
        compiler = scratch / binary.name
        shutil.copyfile(binary, compiler)
        compiler.chmod(0o700)
        source = ROOT / "source" / ("win64-growable-compiler-v1.hlir" if windows else "growable-compiler-v1.hlir")
        fixed = accepted(compile_with(compiler, source.read_bytes()), "ORDINARY_FIXED_POINT")
        if fixed != compiler.read_bytes():
            raise RuntimeError("ORDINARY_FIXED_POINT_DIFFERS")

        def tool(name: str, path: str) -> Path:
            dest = scratch / (name + suffix)
            dest.write_bytes(accepted(compile_with(compiler, (ROOT / path).read_bytes()), name))
            dest.chmod(0o700)
            return dest

        # The independent layout checker uses a PE as its metadata reference on both hosts.
        writer = compiler if windows else tool("pe-writer", "source/win64-growable-compiler-v1.hlir")
        validator = tool("body-validator", "native/body_validator.hlir")
        projector = tool("body-projector", "native/body_projector.hlir")
        carrier = [sys.executable, "-B", str(ROOT / "native/python_pe_tessera_carrier.py")] if windows else [
            sys.executable, "-B", str(ROOT / "native/python_linux_elf.py"), "--tessera"]
        carrier.extend([str(validator), str(projector)])
        log(f"ordinary {host} fixed point {digest(fixed)}")
        forms, _, _, execute = prepare_corpus(scratch, log, compiler, writer)
        _, totals, replay = execute(scratch, carrier, (str(compiler), str(validator), str(projector)))
        counts = {name: row["native_accepted_too"] for name, row in forms.items()}
        result = {"host": host, "compiler_sha256": digest(fixed), "accepted": counts,
                  "native": totals, "tessera": replay}
        print("RESULT PASS ordinary " + json.dumps(result, sort_keys=True))
    return 0


def main() -> int:
    no_gcc = "--no-gcc" in sys.argv[1:]
    standalone_no_gcc = None
    tessera_carrier = None
    if no_gcc:
        os.environ["MOSAIC_NO_GCC"] = "1"
        os.environ["MOSAIC_BYTE_PROJECTOR"] = "1"
    build = ROOT / "build"
    qualification = ROOT / "qualification"
    build.mkdir(exist_ok=True)
    qualification.mkdir(exist_ok=True)
    started = time.perf_counter()

    def log(text: str) -> None:
        print(f"[{time.perf_counter() - started:7.1f}] {text}", flush=True)

    if "--ordinary" in sys.argv[1:]:
        if sys.argv[1:] != ["--ordinary"]:
            raise SystemExit("--ordinary runs separately from release qualification")
        return ordinary(build, log)

    # 0. Derived bytes.
    source = (ROOT / "source/win64-growable-compiler-v1.hlir").read_bytes()
    if load("win64_source_r005", ROOT / "source/make_win64_compiler_source.py").derive() != source:
        raise RuntimeError("WIN64_SOURCE_DERIVATION_MISMATCH")
    base_text = (ROOT / "source/growable-compiler-v1.hlir").read_text(encoding="ascii")
    x86_library, _, _ = load("mosaic_libm", ROOT / "source/mosaic_libm.py").build()
    if x86_library_in_source(base_text) != x86_library:
        raise RuntimeError("SIN_COS_LIBRARY_BYTES_DIFFER_FROM_mosaic_libm.py")
    wlib = load("make_wasm_library", ROOT / "source/make_wasm_library.py")
    in_source = wlib.library_in_source(base_text)
    if in_source != wlib.split_fma(1):
        raise RuntimeError("WASM_LIBRARY_BYTES_DIFFER_FROM_JS_TARGET")
    nan2, trig, fma_a, fma_b = in_source
    for count in LIBRARY_COUNTS:
        js = wlib.js_bodies(count)
        if (js["nan2"], js["trig"], js["fma"]) != (nan2, trig, fma_a + wlib.uleb(count) + fma_b):
            raise RuntimeError(f"WASM_LIBRARY_DIFFERS_AT_{count}_FUNCTIONS")

    # 1. Bootstrap to a fixed point.
    # No binary seed: the JavaScript target compiles the compiler's source to a WebAssembly module,
    # and that module compiles the same source to the Windows compiler (tools/bootstrap.mjs).
    booted = subprocess.run(["node", str(ROOT / "tools/bootstrap.mjs"), str(ROOT), str(COMPILER)], capture_output=True, text=True, check=False)
    if booted.returncode:
        raise RuntimeError(f"NODE_BOOTSTRAP_FAILED: {booted.stdout[-400:]} {booted.stderr[-400:]}")
    stage1 = COMPILER.read_bytes()
    if accepted(compile_with(COMPILER, source), "THE_COMPILER_REBUILDS_ITSELF") != stage1:
        raise RuntimeError("SELF_BOOTSTRAP_BYTE_MISMATCH")
    bootstrap = {"route": "node tools/bootstrap.mjs (JavaScript target, then the compiler as a wasm module)",
                 "compiler_sha256": digest(stage1), "compiler_bytes": len(stage1), "rebuilds_itself": True}
    seeds = [a for a in sys.argv[1:] if a.startswith("--seed=")]
    if seeds:
        # an older compiler binary, when one is at hand, must build the same bytes
        if accepted(compile_with(Path(seeds[0][7:]), source), "THE_GIVEN_BINARY_BUILDS_THE_COMPILER") != stage1:
            raise RuntimeError("THE_GIVEN_BINARY_BUILDS_DIFFERENT_BYTES")
        bootstrap["equal_to_build_by"] = Path(seeds[0][7:]).name
    log(f"bootstrap done: build/{COMPILER.name} sha256 {bootstrap['compiler_sha256']}")
    if "--build" in sys.argv[1:]:
        print(json.dumps({"status": "BUILT", "bootstrap": bootstrap}))
        return 0

    # 2. The base language.
    base = ROOT / "tests/base-fixtures"
    expected = json.loads((base / "EXPECTED.json").read_text(encoding="utf-8"))["fixtures"]
    if sorted(expected) != sorted(p.name for p in base.glob("*.hlir") if p.name in expected):
        raise RuntimeError("BASE_FIXTURE_LIST")
    ran_fixtures = 0
    (build / "fixtures").mkdir(exist_ok=True)
    for name, want in sorted(expected.items()):
        code, out = compile_with(COMPILER, (base / name).read_bytes())
        if "refusal" in want:
            if code == 0 or out or (code & 255, code >> 8) != (want["refusal"], want["offset"]):
                raise RuntimeError(f"REFUSAL_DIFFERS:{name}")
        else:
            exe = build / "fixtures" / (Path(name).stem + ".exe")
            exe.write_bytes(accepted((code, out), f"FIXTURE:{name}"))
            ran = subprocess.run([str(exe)], input=bytes.fromhex(want["input_hex"]), capture_output=True, timeout=30)
            if "halt" in want:
                good = ran.returncode == want["halt"] and not ran.stdout
            else:
                good = ran.returncode == 0 and [w for (w,) in struct.iter_unpack("<Q", ran.stdout)] == want["output_words"]
            if not good:
                raise RuntimeError(f"FIXTURE_RUN_DIFFERS:{name}")
        ran_fixtures += 1

    def run_kit(job):
        name, seed_number = job
        report = build / f"{name}-{seed_number}.json"
        done = subprocess.run([sys.executable, "-B", str(ROOT / f"tests/{name}.py"), str(COMPILER), str(seed_number)]
                              + ([str(report)] if name == "operator_kit" else []), capture_output=True, text=True, timeout=1800, check=False)
        if done.returncode:
            raise RuntimeError(f"KIT_FAILED {name} seed {seed_number}: {done.stdout[-900:]}")
        return {"kit": name, "seed": seed_number, **({"report": json.loads(report.read_text())["report"]} if name == "operator_kit"
                                                     else {"summary": done.stdout.strip().splitlines()[-1]})}
    # one at a time: the kits stage their programs in one folder
    kits = [run_kit(job) for job in [("literal_kit", s) for s in (1, 2, 3)] + [("operator_kit", s) for s in (2, 3, 4)]]
    log(f"base fixtures ({ran_fixtures}) and kits done")

    def node_check(script: str, *arguments: str) -> str:
        done = subprocess.run(["node", str(ROOT / script), *arguments], capture_output=True, text=True, timeout=3600, check=False)
        last = (done.stdout.strip().splitlines() or [""])[-1]
        if done.returncode or not last.startswith("RESULT PASS"):
            raise RuntimeError(f"{script} FAILED: {done.stdout[-900:]} {done.stderr[-300:]}")
        return last

    # 2b. r006: every r005 program compiles to r005's bytes; the new forms agree three ways.
    r006 = {"r005_outputs": node_check("tests/r005_compat.mjs", str(COMPILER)),
            "new_forms": node_check("tests/r006_kit.mjs", str(COMPILER), *(["--all"] if "--all" in sys.argv[1:] else [])),
            "r008_forms": node_check("tests/r008_kit.mjs", str(COMPILER)),
            "r009_for_types": node_check("tests/r009_for_types.mjs", str(COMPILER)),
            "r009_differences": node_check("tests/r009_differences.mjs", str(COMPILER)),
            "r009_depth": node_check("tests/r009_depth.mjs", str(COMPILER)),
            "r009_regions": node_check("tests/r009_regions.mjs", str(COMPILER)),
            "r009_records": node_check("tests/r009_records.mjs", str(COMPILER)),
            "r009_bindings": node_check("tests/r009_bindings.mjs", str(COMPILER)),
            "r010_polyglot": node_check("tests/r010_polyglot.mjs", str(COMPILER)),
            "r011_system": node_check("tests/r011_system.mjs", str(COMPILER)),
            "r012_system_clock": node_check("tests/r012_system_clock.mjs", str(COMPILER)),
            "r012_reaction_timer": node_check("tests/r012_reaction_timer.mjs", str(COMPILER)),
            "r013_system_file": node_check("tests/r013_system_file.mjs", str(COMPILER)),
            "r014_system_args": node_check("tests/r014_system_args.mjs", str(COMPILER)),
            "r015_system_save": node_check("tests/r015_system_save.mjs", str(COMPILER)),
            "r016_system_sparse": node_check("tests/r016_system_sparse.mjs", str(COMPILER))}
    log("language revision checks done: " + "; ".join(str(v) for v in r006.values()))

    # 2c. The surfaces: examples, the explain tool, the language tables, Calima, the playground.
    surfaces = {"examples": node_check("examples/run.mjs", str(COMPILER)),
                "explain": node_check("tests/explain_test.mjs", str(COMPILER)),
                "language_tables": node_check("tools/check_language_json.mjs"),
                "calima": node_check("calima/test.mjs"),
                "calima_through_the_compiler": node_check("tests/calima_native.mjs", str(COMPILER)),
                "polyglot_c": node_check("polyglot/test.mjs"),
                "source_maps": node_check("tests/sourcemap_test.mjs", str(COMPILER)),
                "source_maps_expressions": node_check("tests/r009_finemap.mjs", str(COMPILER))}
    if (ROOT / "tests/playground_test.mjs").exists():
        surfaces["playground"] = node_check("tests/playground_test.mjs", str(build / ("playground-no-gcc" if no_gcc else "playground-full")))
    log("surfaces done: " + "; ".join(f"{k} {v[7:]}" for k, v in surfaces.items()))

    new_forms, runnable, nk, native_corpus = prepare_corpus(build, log, COMPILER, COMPILER)

    demo = ROOT / "tests/modules/platform_demo.hlir"

    def native_controls(scratch, carrier):
        # controls: the comparison must see a difference
        controls = {}
        demo = ROOT / "tests/modules/platform_demo.hlir"
        folder = scratch / "control"
        if not nk.prove([("platform_demo.hlir", demo.read_bytes())], COMPILER, carrier, folder, frames=20)[0]["equal"]:
            raise RuntimeError("CONTROL_BASE")
        base_line = (folder / "wasm.jsonl").read_text(encoding="utf-8")
        tessera_image = isinstance(carrier, list) and any("python_pe_tessera_carrier.py" in str(part) for part in carrier)
        image_path = folder / ("0.exe" if tessera_image else "0.image")
        image, jobs_text = image_path.read_bytes(), (folder / "jobs.txt").read_text(encoding="ascii")

        def native_line(changed_image: bytes, text: str) -> dict:
            image_path.write_bytes(changed_image)
            (folder / "jobs-control.txt").write_text(text, encoding="ascii", newline="\n")
            subprocess.run([*(carrier if isinstance(carrier, list) else [str(carrier)]), str(folder / "jobs-control.txt"), str(folder / "control.jsonl")], check=True, timeout=60)
            return json.loads((folder / "control.jsonl").read_text(encoding="utf-8"))

        want = json.loads(base_line)
        if tessera_image:
            pe = struct.unpack_from("<I", image, 0x3c)[0]
            section = pe + 24 + struct.unpack_from("<H", image, pe + 20)[0] + 40
            text_at = struct.unpack_from("<I", image, section + 20)[0]
            text_size = struct.unpack_from("<I", image, section + 8)[0]
            tail = nk.projectors()[0].read_tail(image[text_at:text_at + text_size])
            if not tail or not tail["data_bytes"]:
                raise RuntimeError("CONTROL_MISSING_CONSTANT_DATA")
            data_at = text_at + tail["code_end"]
            descriptor = subprocess.run([carrier[3]], input=image, capture_output=True,
                                        timeout=30, check=True).stdout
            body = struct.unpack_from("<Q", descriptor, 16)[0]
            fuel_at = text_at + body - 382 + 217 + 2
        else:
            data_at = int(jobs_text.split()[8])
        flipped = bytearray(image)
        flipped[data_at] ^= 1
        controls["one constant byte changed"] = native_line(bytes(flipped), jobs_text)["log_sha256"] != want["log_sha256"]
        words = jobs_text.split("\n")
        head_words = words[0].split()
        head_words[9] = str(int(head_words[9]) + 1)
        controls["the platform's seed changed"] = native_line(image, "\n".join([" ".join(head_words)] + words[1:]))["log_sha256"] != want["log_sha256"]
        head_words = words[0].split()
        head_words[3] = str(int(head_words[3]) - 1)
        changed_fuel_image = bytearray(image)
        if tessera_image:
            struct.pack_into("<Q", changed_fuel_image, fuel_at,
                             struct.unpack_from("<Q", image, fuel_at)[0] - 1)
        controls["one fuel less"] = native_line(bytes(changed_fuel_image), "\n".join([" ".join(head_words)] + words[1:]))["frames"] != want["frames"]
        controls["unchanged"] = native_line(image, jobs_text)["log_sha256"] == want["log_sha256"]
        if not all(controls.values()):
            raise RuntimeError(f"CONTROL_FAILED: {controls}")
        return controls

    def typed_demo_check(scratch, no_gcc, validator=None, projector=None):
        # 5. The typed demo with the byte-emitted bridge.
        typed = scratch / "typed"
        typed.mkdir(exist_ok=True)
        mbp, _ = nk.projectors()
        text = demo.read_bytes()
        (typed / "demo.exe").write_bytes(accepted(compile_with(COMPILER, text), "PLATFORM_DEMO_NATIVE"))
        (typed / "demo.wasm").write_bytes(accepted(compile_with(COMPILER, TARGET + text), "PLATFORM_DEMO_WASM"))
        where = nk.layout(text, mbp.read_tail(nk.projectors()[1].text_of((typed / "demo.exe").read_bytes())[0]))
        bounds = (where["fuel"], where["input"], where["output"])
        demo_image, evidence = mbp.project_win64_body(typed / "demo.exe", (typed / "demo.exe").read_bytes(), bounds)
        (typed / "demo.image").write_bytes(demo_image)
        header = load("host_header", ROOT / "native/host_header.py").header("platform_demo", evidence["native"], bounds)
        (typed / "platform_demo-host.h").write_text(header, encoding="ascii", newline="\n")
        if no_gcc:
            command = [sys.executable, "-B", str(ROOT / "native/python_tessera_typed_demo.py"),
                       str(typed / "demo.exe"), str(validator), str(projector),
                       str(bounds[0]), str(bounds[1]), str(evidence["native"]["cells"]), str(evidence["native"]["host_cell"])]
        else:
            subprocess.run(["gcc", *nk.CARRIER_FLAGS, f"-DCGPN_FUEL={bounds[0]}", f"-I{typed}", f"-I{ROOT / 'native'}", str(ROOT / "native/typed_demo.c"),
                            "-o", str(typed / "typed_demo.exe")], check=True)
            command = [str(typed / "typed_demo.exe"), str(typed / "demo.image")]
        ours = subprocess.run(command, capture_output=True, text=True, timeout=60, check=True).stdout
        theirs = subprocess.run(["node", str(ROOT / "native/typed_demo.mjs"), str(typed / "demo.wasm"), str(bounds[0]), str(bounds[1])],
                                capture_output=True, text=True, timeout=60, check=True).stdout
        if ours != theirs or ours.count("run ") != 200:
            raise RuntimeError("TYPED_DEMO_DIFFERS")
        typed_demo = {"lines": len(ours.splitlines()), "runs": 200, "text_sha256": digest(ours.encode()), "equal_to_wasm": True}
        log(f"typed demo {typed_demo['lines']} lines equal")
        return typed, typed_demo

    if no_gcc:
        # The compiler and JS target already agreed on these sources and wasm bytes above.
        # Each PE process and wasm instance starts fresh, with the same input bytes.
        scratch = build / "standalone-no-gcc"
        scratch.mkdir(exist_ok=True)
        jobs = []
        selected = []
        for part in ("fixtures", "modules", "edges", "random", "mutants"):
            limit = 300 if part in ("random", "mutants") else 1000000
            selected.extend((part, name, source) for name, source in runnable[part][:limit]
                            if re.search(rb"\(effects\s+bounded_stream\)", source))
        for index, (part, name, program) in enumerate(selected):
            match = re.search(rb"\(input\s+(\d+)\)", program)
            if match is None:
                raise RuntimeError(f"STANDALONE_INPUT_ENVELOPE:{name}")
            frames = nk.frames_for(name, int(match[1]), 2)
            exe = scratch / f"{index}.exe"
            exe.write_bytes(accepted(compile_with(COMPILER, program), f"STANDALONE:{name}"))
            jobs.append({"id": index, "name": name, "part": part, "source": program.decode("ascii"), "frames": frames})
        (scratch / "jobs.json").write_text(json.dumps(jobs), encoding="ascii", newline="\n")
        reference = subprocess.run(["node", str(ROOT / "tests/standalone_reference.mjs"), str(scratch / "jobs.json"),
                                    str(scratch / "reference.json")], capture_output=True, text=True, timeout=3600)
        if reference.returncode:
            raise RuntimeError(f"STANDALONE_REFERENCE:{reference.stderr[-800:]}")
        rows = json.loads((scratch / "reference.json").read_text(encoding="ascii"))
        if len(rows) != len(jobs):
            raise RuntimeError("STANDALONE_REFERENCE_COUNT")
        checks = 0
        for job, row in zip(jobs, rows):
            if row["id"] != job["id"]:
                raise RuntimeError("STANDALONE_REFERENCE_ORDER")
            for frame, want in zip(job["frames"], row["frames"]):
                ran = subprocess.run([str(scratch / f"{job['id']}.exe")], input=bytes.fromhex(frame),
                                     capture_output=True, timeout=60)
                got = [ran.returncode & 255, ran.stdout.hex()]
                if got != want or ran.stderr:
                    raise RuntimeError(f"STANDALONE_DIFFERS:{job['part']}:{job['name']}:{got}:{want}")
                checks += 1
        standalone_no_gcc = {"programs": len(jobs), "equal": len(jobs), "runs": checks}
        log(f"standalone native against wasm: {len(jobs)} programs, {checks} runs equal; no GCC invoked")
        scratch = build / "native-no-gcc"
        scratch.mkdir(parents=True, exist_ok=True)
        validator = scratch / "body-validator.exe"
        projector = scratch / "body-projector.exe"
        for tool_name, destination in (("body_validator", validator), ("body_projector", projector)):
            subprocess.run([sys.executable, "-B", str(ROOT / f"tests/build_{tool_name}.py"),
                            str(COMPILER), str(destination)], capture_output=True, text=True,
                           timeout=60, check=True)
        carrier = [sys.executable, "-B", str(ROOT / "native/python_pe_tessera_carrier.py"),
                   str(validator), str(projector)]
        native, native_totals, replay_totals = native_corpus(
            scratch, carrier, (str(COMPILER), str(validator), str(projector)))
        controls = native_controls(scratch, carrier)
        typed, typed_demo = typed_demo_check(scratch, no_gcc, validator, projector)
        tessera_carrier = {"full_corpus": replay_totals}
        log(f"Tessera carrier full corpus: {replay_totals}")
        for name, script, extra in (("control", "native_sequence_full.py", ("--folder", str(scratch / "control"))),
                                    ("typed_demo", "native_sequence_typed.py", ())):
            checked = subprocess.run([sys.executable, "-B", str(ROOT / "tests" / script),
                                      str(COMPILER), str(validator), str(projector), *extra],
                                     capture_output=True, text=True, timeout=1800)
            lines = checked.stdout.strip().splitlines()
            if checked.returncode or not lines or not lines[-1].startswith("RESULT PASS"):
                raise RuntimeError(f"TESSERA_CARRIER_{name.upper()}:{checked.stdout[-800:]}:{checked.stderr[-800:]}")
            summary = lines[-1]
            tessera_carrier[name] = summary
            log(summary)
    else:
        # 4. Native runs against wasm runs.
        scratch = build / "native"
        carrier = nk.build_carrier(scratch)
        native, native_totals, replay_totals = native_corpus(scratch, carrier)

        controls = native_controls(scratch, carrier)
        typed, typed_demo = typed_demo_check(scratch, no_gcc)

    # 6. The JS runner; end to end.
    runner = subprocess.run(["node", str(ROOT / "tests/run.mjs")], capture_output=True, text=True, timeout=1800, check=False)
    if runner.returncode:
        raise RuntimeError(f"RUN_MJS_FAILED: {runner.stdout[-1500:]} {runner.stderr[-500:]}")
    demo_wasm = build / "platform_demo.wasm"
    shutil.copyfile(typed / "demo.wasm", demo_wasm)
    e2e_report = qualification / "e2e.json"
    done = subprocess.run(["node", str(ROOT / "tests/e2e_s3.mjs"), str(demo_wasm), str(demo), str(build / "e2e"), str(e2e_report)],
                          capture_output=True, text=True, timeout=600, check=False)
    if done.returncode:
        raise RuntimeError(f"E2E_FAILED: {done.stdout[-800:]} {done.stderr[-800:]}")
    e2e = json.loads(e2e_report.read_text(encoding="utf-8"))

    def version(*command: str) -> str:
        return subprocess.run(command, capture_output=True, text=True, check=False).stdout.strip().splitlines()[0]

    results = {
        "schema": "mosaic.compiler.public-qualification.v1",
        "identity": "mosaic.compiler.r025",
        "mode": "no-gcc" if no_gcc else "full",
        "status": "PASS",
        "scope": ("GCC-free qualification: Node bootstraps the compiler, which rebuilds itself; r005 outputs and wasm bytes match; "
                  "the strict JS target accepts the same sources; standalone and projected native runs match WebAssembly, "
                  "including host calls, fuel, arenas and the typed demo. Tessera also executes every accepted "
                  "projected carrier job across its kept frames and the 200-frame typed demo, against independent "
                  "Python and WebAssembly references. GCC remains an optional independent C reference."
                  if no_gcc else
                  "The compiler is built from source by Node alone and rebuilds itself to the same bytes; every r005 program compiles to r005's bytes; "
                  "(target wasm) output equal to the JS target; the strict JS "
                  "target accepts what the compiler accepts; native runs equal to the wasm runs of the same sources. One machine, one gcc, "
                  "one Node. Evidence, not proof."),
        "tools": {"python": sys.version.split()[0], "node": version("node", "--version"),
                  "gcc": "not invoked" if no_gcc else version("gcc", "--version")},
        "source": {"base_sha256": digest(base_text.encode("ascii")), "base_bytes": len(base_text), "win64_sha256": digest(source),
                   "win64_bytes": len(source), "functions": base_text.count("\n (fn ")},
        "bootstrap": bootstrap,
        "r006": r006,
        "surfaces": surfaces,
        "library": {"x86_bytes": len(x86_library), "wasm_equal_to_js_target_at_function_counts": list(LIBRARY_COUNTS)},
        "base_fixtures_run": ran_fixtures, "kits": kits, "against_js_target": new_forms, "native_runs": native,
        "standalone_no_gcc": standalone_no_gcc,
        "native_totals": native_totals, "controls": controls, "typed_demo": typed_demo,
        "tessera_carrier": tessera_carrier,
        "run_mjs": {"exit": runner.returncode, "summary": runner.stdout.strip().splitlines()}, "end_to_end": e2e,
        "seconds": round(time.perf_counter() - started, 1),
    }
    (qualification / ("results-no-gcc.json" if no_gcc else "results-qualify.json")).write_text(
        json.dumps(results, indent=1) + "\n", encoding="utf-8", newline="\n")
    log(f"native totals: {native_totals}")
    log("run.mjs: " + runner.stdout.strip().splitlines()[-1])
    log(f"e2e {e2e['status']} {len(e2e['checks'])} checks")
    print(json.dumps({"status": "PASS", "bootstrap": bootstrap, "seconds": results["seconds"]}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
