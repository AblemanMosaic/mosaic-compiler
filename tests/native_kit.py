"""The native proof: a module compiled natively and projected runs in native/carrier.exe, the same
source compiled with (target wasm) runs in tests/native_reference.mjs, both against the same scripted
platform; every run result (halt code, fuel left, output bytes), every host call (name, scalar
arguments, the bytes it could read, its result and the bytes it wrote) and the arenas' final bytes
must be equal.

  build_carrier(folder)                      the console carrier (gcc)
  prove(sources, compiler, folder, ...)      one row a source
  standalone(source, compiler, ...)          the compiled program run by itself, stdin to stdout
"""
from __future__ import annotations

import importlib.util
import json
import random
import re
import struct
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
NATIVE = ROOT / "native"
CARRIER_FLAGS = ["-O2", "-Wall", "-Wextra", "-Werror", "-std=c11", "-static-libgcc", "-Wl,--no-insert-timestamp"]
LETTER = {"u8": "c", "u32": "w", "u64": "u", "f64": "f", "bool": "b"}
WASM_TARGET = b"(target wasm)\n"


def load(name: str, path: Path):
    if name in sys.modules:
        return sys.modules[name]
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


def projectors():
    """The candidate projectors in native/ (sight_projector takes both wrapper forms)."""
    return load("mosaic_body_projector", NATIVE / "mosaic_body_projector.py"), load("sight_projector", NATIVE / "sight_projector.py")


def build_carrier(folder: Path) -> Path:
    folder.mkdir(parents=True, exist_ok=True)
    exe = folder / "carrier.exe"
    subprocess.run(["gcc", *CARRIER_FLAGS, str(NATIVE / "carrier.c"),
                    "-o", str(exe)], check=True)
    return exe


def compile_with(exe: Path | list[str], source: bytes) -> tuple[int, bytes]:
    command = exe if isinstance(exe, list) else [str(exe)]
    done = subprocess.run(command, input=source, capture_output=True, timeout=300, check=False)
    return done.returncode & 0xFFFFFFFF, done.stdout


TOKEN = re.compile(r';[^\n]*|"(?:[^"\\\n]|\\[^\n])*"|[()]|[^\s()";]+')


def forms_of(source: bytes) -> list:
    """The module's top-level forms as nested lists (a quoted literal stays one string)."""
    stack: list = [[]]
    for token in TOKEN.findall(source.decode("latin1")):
        if token[0] == ";":
            continue
        if token == "(":
            stack.append([])
        elif token == ")":
            done = stack.pop()
            stack[-1].append(done)
        else:
            stack[-1].append(token)
    return stack[0][-1][2:]


def layout(source: bytes, list_: dict | None) -> dict:
    """The module's envelope and where each arena lies in the wasm memory and in the native cells."""
    forms = [f for f in forms_of(source) if isinstance(f, list) and f]
    head = {f[0]: f[1] for f in forms if f[0] in ("fuel", "input", "output", "effects")}
    fuel, given, result = (int(head[k]) for k in ("fuel", "input", "output"))
    lengths = {d["name"]: d["length"] for d in (list_["data"] if list_ else [])}
    wasm, native, arenas = (given + result + 7) // 8 * 8, (given + result) * 8, []
    for f in forms:
        if f[0] == "data":
            wasm += (lengths[f[1]] + 7) // 8 * 8
        elif f[0] == "arena":
            packed = f[3][0] == "bytes"
            size = int(f[2]) * (1 if packed else 8 * (len(f[3]) - 1))
            arenas.append({"name": f[1], "wasm": wasm, "native": native, "bytes": size,
                           "types": "*" if packed else "".join(LETTER[t] for _, t in f[3][1:])})
            wasm += (size + 7) // 8 * 8
            native += (size + 7) // 8 * 8
    return {"fuel": fuel, "input": given, "output": result, "arenas": arenas, "cells": native // 8}


def game_frame(module: str, r: random.Random) -> bytes | None:
    """An input the game's platform modules take (their header comments say the layout): random
    values of the right kind, so that a run draws its lines instead of refusing its input."""
    f64 = lambda v: struct.unpack("<Q", struct.pack("<d", v))[0]
    pack = lambda words: struct.pack(f"<{len(words)}Q", *words)
    text = lambda n: bytes(r.choice(b"ABCDefgh 0123.") for _ in range(n))
    # chads-ui-text's row values: 30 words, then three texts of 512 bytes
    values = [r.randrange(2), r.randrange(9), r.choice((0, 30, 60, 144)), r.randrange(2), r.randrange(1, 401), r.randrange(1, 401), r.randrange(2),
              r.randrange(2), r.randrange(4), r.randrange(3), r.randrange(1, 401), r.randrange(101), r.randrange(101), r.randrange(101), r.randrange(7),
              r.randrange(2), r.randrange(9), r.randrange(4), r.randrange(2), r.randrange(20), r.randrange(3), r.randrange(2), r.randrange(3), r.randrange(20)]
    if module == "chads-ui-text":
        texts = [r.randrange(40) for _ in range(3)]
        return pack([r.randrange(1, 9), r.randrange(9), r.randrange(8)] + values + texts) + b"".join(text(512) for _ in range(3))
    if module in ("chads-menu", "chads-title"):
        digits = r.randrange(4)
        rows = pack([0, 0, 0] + values + [digits, r.randrange(40), 0]) + b"%-512d" % r.randrange(400) + text(1024)
        x, y = f64(r.uniform(0, 1920)), f64(r.uniform(0, 1080))
        if module == "chads-menu":
            return rows + pack([r.randrange(1, 6), r.randrange(8), r.randrange(2), r.choice((0, 49, 55)), r.randrange(6), r.randrange(8), r.randrange(8),
                                r.randrange(2), x, y, r.randrange(4), r.randrange(3), 0, 0, 0, 0])
        labels = r.randrange(6)
        words = [r.randrange(1, 6), r.randrange(11), r.randrange(2), r.choice((0, 49, 55)), r.randrange(9), r.randrange(6), r.choice((0, 1, 2, 3, 4, 5, 6, 255)),
                 labels, x, y, r.randrange(3), r.randrange(1, 19), r.randrange(3), r.randrange(4), r.randrange(3), r.randrange(2), r.randrange(2), r.randrange(2),
                 r.randrange(2), 0] + [r.randrange(30) for _ in range(5)]
        return rows + pack(words + [0] * (32 - len(words))) + text(800)
    if module == "chads-hud-text":
        count, name, link = r.randrange(60), r.randrange(30), r.randrange(30)
        head = pack([count, r.randrange(4), r.randrange(2), name, link, 0]) + text(320)
        wire = bytes(r.choice((0, 0, 0, 1, 2, r.randrange(256))) for _ in range(10232))
        return head + wire + b"".join(bytes([r.choice((1, 2, 2, 2, 3)), r.randrange(30), 0, r.randrange(24), r.randrange(8)]) + bytes(11) for _ in range(count))
    if module == "chads-match-text":
        seat = lambda: f64(r.randrange(20))
        op = r.randrange(1, 6)
        if op == 1:
            body = pack([op, seat(), f64(r.randrange(3)), r.getrandbits(20)])
        elif op == 2:
            body = pack([op, r.randrange(2), f64(r.randrange(3)), r.getrandbits(20), seat(), seat(), f64(r.randrange(-1, 6)), f64(r.uniform(0, 900))])
        elif op == 3:
            body = pack([op, r.randrange(1, 5), f64(r.randrange(9)), f64(r.uniform(0, 900)), r.randrange(2), seat(), f64(r.randrange(3)), r.getrandbits(20)])
        elif op == 4:
            size = r.randrange(60)
            words = [op, r.randrange(1, 5), f64(r.randrange(6)), f64(r.randrange(9)), f64(r.uniform(0, 600)), f64(r.uniform(0, 600)), seat(),
                     f64(r.randrange(3)), r.getrandbits(20), size]
            body = pack(words + [0] * (16 - len(words))) + text(size)
        else:
            rows = r.randrange(21)
            body = pack([op, r.randrange(2), f64(r.randrange(3)), seat(), r.getrandbits(20), rows])
            for _ in range(rows):
                body += pack([seat()] + [f64(r.randrange(40)) for _ in range(5)] + [f64(r.randrange(-1, 101)), f64(r.randrange(-1, 6))])
        return body
    return None


def frames_for(name: str, given: int, count: int) -> list[str]:
    r = random.Random("frames " + name)
    if (module := name.split(".")[0].split(" ")[0]).startswith("chads-") and game_frame(module, r):
        return [game_frame(module, r).hex() for _ in range(count)]
    out = []
    for k in range(count):
        if name.startswith("platform_demo"):
            out.append(k.to_bytes(8, "little").hex())
        elif name.startswith("text_demo"):
            out.append(struct.pack("<QQqdQ", r.randrange(6), r.getrandbits(r.choice((8, 40, 64))), r.getrandbits(r.choice((8, 62))) - 100,
                                   r.uniform(-1e6, 1e6), r.randrange(8)).hex())
        else:
            out.append(bytes(r.randrange(256) for _ in range(r.choice((0, given, r.randint(0, given))))).hex())
    return out


def prepare(name: str, source: bytes, compiler: Path | list[str], folder: Path, k: int, options: dict):
    """Compile twice and project. Returns the two jobs, or a refusal row."""
    code, pe = compile_with(compiler, source)
    wcode, wasm = compile_with(options.get("wasm_compiler", compiler), WASM_TARGET + source)
    if code or wcode:
        return None, None, {"name": name, "native_refusal": [code & 255, code >> 8] if code else None,
                            "wasm_refusal": [wcode & 255, wcode >> 8] if wcode else None}
    program, wasm_path, image_path = folder / f"{k}.exe", folder / f"{k}.wasm", folder / f"{k}.image"
    program.write_bytes(pe)
    wasm_path.write_bytes(wasm)
    if linux_compiler := options.get("linux_compiler"):
        linux_code, elf = compile_with(linux_compiler, source)
        if linux_code or not elf.startswith(b"\x7fELF"):
            raise RuntimeError(f"LINUX_COMPILE:{name}:{linux_code}")
        (folder / f"{k}.elf").write_bytes(elf)
    mbp, sight = projectors()
    text, _ = sight.text_of(pe)
    tail = mbp.read_tail(text)
    where = layout(source, tail)
    bounds = (where["fuel"], where["input"], where["output"])
    image, evidence = sight.project(program, pe, bounds)
    if evidence["wrapper_delta"] == 0 and mbp.project_win64_body(program, pe, bounds)[0] != image:
        raise RuntimeError(f"THE_TWO_PROJECTORS_DIFFER:{name}")
    image_path.write_bytes(image)
    native = evidence.get("native") or {"cells": where["cells"], "host_cell": None, "data_offset": 0, "bindings": [], "data": []}
    if native["cells"] != where["cells"] + (1 if native["bindings"] else 0):
        raise RuntimeError(f"CELL_COUNT:{name}")
    if native["host_cell"] is None and native["bindings"]:
        raise RuntimeError(f"HOST_CELL:{name}")
    index = {a["name"]: i for i, a in enumerate(where["arenas"])}
    data = {d["name"]: d for d in native["data"]}
    binds_text, binds_json = [], []
    for b in native["bindings"]:
        params = "".join("f" if t == "f64" else "u" for t in b["params"])
        reads = (-1, 0, 0)
        if b["reads"]:
            r = b["reads"]
            if r["name"] in data:
                reads = (1, r["offset"], r["bytes"])
                if (r["offset"], r["bytes"], r["stride"]) != (data[r["name"]]["offset"], data[r["name"]]["length"], 1):
                    raise RuntimeError(f"READS_LIST:{name}")
            else:
                reads = (0, r["offset"], r["bytes"])
        writes = index[b["writes"]["name"]] if b["writes"] else -1
        for part in (b["reads"], b["writes"]):
            if part and part["name"] not in data:
                a = where["arenas"][index[part["name"]]]
                stride = 1 if a["types"] == "*" else 8 * len(a["types"])
                if (part["offset"], part["bytes"], part["stride"]) != (a["native"], a["bytes"], stride):
                    raise RuntimeError(f"ARENA_LIST:{name}")
        result = {None: "n", "u64": "u", "f64": "f"}[b["returns"]]
        binds_text.append(f"{b['name']} {int(b['class'] == 'source')} {params or '-'} {result} {reads[0]} {reads[1]} {reads[2]} {writes}")
        binds_json.append({"name": b["name"], "source": b["class"] == "source", "params": list(params), "result": result,
                           "reads": bool(b["reads"]), "writes": writes})
    frames = frames_for(name, where["input"], options.get("frames", 2))
    seed, max_log = options.get("seed", 1) + k, options.get("max_log", 40)
    host = native["host_cell"]
    jobs_text = "\n".join([
        f"job {k} {image_path.as_posix()} {where['fuel']} {where['input']} {where['output']} {native['cells']} "
        f"{-1 if host is None else host} {native['data_offset']} {seed} {max_log} {options.get('table', 'full')}",
        f"arenas {len(where['arenas'])}", *(f"{a['native']} {a['bytes']} {a['types']}" for a in where["arenas"]),
        f"binds {len(binds_text)}", *binds_text, f"frames {len(frames)}", *(f or "-" for f in frames)])
    job_json = {"id": str(k), "wasm": wasm_path.as_posix(), "fuel": where["fuel"], "input": where["input"], "output": where["output"],
                "seed": seed, "max_log": max_log, "table": str(options.get("table", "full")), "layer": options.get("layer", False), "frames": frames,
                "arenas": [{"name": a["name"], "offset": a["wasm"], "bytes": a["bytes"], "types": a["types"]} for a in where["arenas"]],
                "binds": binds_json}
    return jobs_text, job_json, {"name": name, "native": native, "host_calls": native.get("host_calls", 0)}


def prove(items: list[tuple[str, bytes]], compiler: Path | list[str], carrier: Path | list[str], folder: Path, **options) -> list[dict]:
    """Rows: {name, equal, calls, frames, halts} or {name, native_refusal, wasm_refusal}."""
    folder.mkdir(parents=True, exist_ok=True)
    texts, jobs, rows, pending = [], [], [], {}
    for k, (name, source) in enumerate(items):
        try:
            text, job, row = prepare(name, source, compiler, folder, k, options)
        except (RuntimeError, ValueError) as error:        # a projector or list check said no: not equal
            text, job, row = None, None, {"name": name, "equal": False, "differs": ["projection: " + str(error)[:300]],
                                          "calls": 0, "frames": 0, "halts": []}
        rows.append(row)
        if text:
            texts.append(text)
            jobs.append(job)
            pending[str(k)] = row
    if not jobs:
        return rows
    (folder / "jobs.txt").write_text("\n".join(texts) + "\n", encoding="ascii", newline="\n")
    (folder / "jobs.json").write_text(json.dumps(jobs), encoding="utf-8")
    command = carrier if isinstance(carrier, list) else [str(carrier)]
    ran = subprocess.run([*command, str(folder / "jobs.txt"), str(folder / "native.jsonl")], capture_output=True, text=True, timeout=3600)
    if ran.returncode:
        raise RuntimeError(f"CARRIER_FAILED: {ran.returncode & 0xFFFFFFFF:#x} {ran.stderr[-400:]} in {folder}")
    done = subprocess.run(["node", "--stack-size=4000", str(ROOT / "tests/native_reference.mjs"), str(folder / "jobs.json"), str(folder / "wasm.jsonl")],
                          capture_output=True, text=True, timeout=3600)
    if done.returncode:
        raise RuntimeError(f"REFERENCE_FAILED: {done.stderr[-800:]}")
    native = [json.loads(line) for line in (folder / "native.jsonl").read_text(encoding="utf-8").splitlines()]
    wasm = [json.loads(line) for line in (folder / "wasm.jsonl").read_text(encoding="utf-8").splitlines()]
    if [n["id"] for n in native] != [j["id"] for j in jobs] or [w["id"] for w in wasm] != [j["id"] for j in jobs]:
        raise RuntimeError("RESULT_LINES_DIFFER")
    for n, w in zip(native, wasm):
        row = pending[n["id"]]
        keys = ("frames", "calls", "log", "log_sha256", "arenas")
        differs = [key for key in keys if n.get(key) != w.get(key)]
        listed = row.pop("native")
        if w.get("list"):       # the two binding lists: equal but for the places
            strip = lambda b: {**{x: b[x] for x in ("name", "class", "params", "returns")},
                               **{x: b[x] and {y: b[x][y] for y in ("name", "bytes", "stride")} for x in ("reads", "writes")}}
            if ([strip(b) for b in listed["bindings"]] != [strip(b) for b in w["list"]["bindings"]]
                    or [(d["name"], d["length"]) for d in listed["data"]] != [(d["name"], d["length"]) for d in w["list"]["data"]]):
                differs.append("binding list")
        if "error" in w:
            differs.append("wasm error: " + w["error"][:200])
        if n["problems"]:
            differs.append(f"carrier problems {n['problems']}")
        row.update(equal=not differs, calls=n["calls"], frames=len(n["frames"]), halts=[f[0] for f in n["frames"]],
                   log_sha256=n["log_sha256"], native_log_entries=len(n["log"]))
        if differs:
            row["differs"] = differs
            row["native_result"], row["wasm_result"] = n["frames"][:3], w.get("frames", [])[:3]
    return rows


def standalone_equals(items: list[tuple[str, bytes]], folder: Path, *, linux=False) -> dict:
    """The programs prove() left in folder, run by themselves with frame 1's input on standard input,
    against the WebAssembly result (for a platform program: the job's table must be "none")."""
    wasm = [json.loads(line) for line in (folder / "wasm.jsonl").read_text(encoding="utf-8").splitlines()]
    jobs = json.loads((folder / "jobs.json").read_text(encoding="utf-8"))
    out = {"equal": 0, "halted": 0, "over": 0, "differs": []}
    for job, w in zip(jobs, wasm):
        halt, _, text = w["frames"][0]
        program = folder / (str(job["id"]) + (".elf" if linux else ".exe"))
        if linux:
            program.chmod(0o700)
        code, produced = standalone(program, bytes.fromhex(job["frames"][0]))
        if text == "over" or 0 in w["wrapped"]:                                  # returned more than its output capacity: no result to compare
            out["over"] += 1
        elif (code, produced.hex()) == (halt, text):
            out["equal"] += 1
            out["halted"] += halt != 0
        else:
            out["differs"].append([items[int(job["id"])][0], halt, code])
    return out


def standalone(program: Path, data: bytes) -> tuple[int, bytes]:
    ran = subprocess.run([str(program)], input=data, capture_output=True, timeout=60)
    return ran.returncode & 0xFFFFFFFF, ran.stdout


def generate_calls(seed: int, packed: bool = True) -> bytes:
    """A random platform program that runs: indices stay in range, so most runs end without a halt.
    Host calls stand at every depth of an expression (the stack is then at every alignment), with 0 to
    12 parameters, over ordinary arenas, constant bytes and (packed) byte arenas."""
    r = random.Random(f"calls {seed}")
    cells = {f"a{k}": (r.choice((1, 2, 3, 8, 40)), [(f"f{j}", r.choice(("u64", "f64", "u8", "u32", "bool", "f64", "u64")))
                                                 for j in range(r.randint(1, 4))]) for k in range(r.randint(1, 3))}
    bytes_ = {f"p{k}": r.choice((1, 7, 8, 9, 64, 300)) for k in range(r.randint(1, 3))} if packed else {}
    datas = {f"d{k}": bytes(r.randrange(256) for _ in range(r.choice((1, 5, 8, 9, 40, 200)))) for k in range(r.randint(1, 3))}
    readable = list(cells) + list(bytes_) + list(datas)
    binds = []
    for k in range(r.randint(2, 7)):
        returns = r.choice((None, "u64", "u64", "f64"))
        params = [r.choice(("u64", "f64")) for _ in range(r.choice((0, 1, 2, 3, 4, 5, 6, 12)))]
        reads = r.choice(readable) if r.random() < .5 else None
        writes = r.choice(list(cells) + list(bytes_) * 2) if returns == "u64" and r.random() < .6 else None
        binds.append((f"h{k}", params, returns, reads, writes))

    in_main = [False]                  # g does not call itself

    def index(size: int, depth: int) -> str:
        return f"(urem {expr('u64', depth)} (u64 {size}))"

    def literal(kind: str) -> str:
        if kind == "bool":
            return r.choice(("true", "false"))
        if kind == "f64":
            return f"(f64 {r.choice(('0.0', '1.5', '-2.25', '1e10', '0.001'))})"
        return f"({kind} {r.randrange(256)})"

    def expr(kind: str, depth: int) -> str:
        if depth <= 0:
            names = {"u64": ["n", "i"], "f64": ["t"]}.get(kind, [])
            return r.choice(names) if names and r.random() < .7 else literal(kind)
        sub = lambda k: expr(k, depth - 1)
        picks = []
        for name, params, returns, _, _ in binds:
            if returns == kind:
                picks += [lambda name=name, params=params: "(host " + " ".join([name] + [sub(p) for p in params]) + ")"] * 3
        for a, (size, fields) in cells.items():
            for f, q in fields:
                if q == kind:
                    picks.append(lambda a=a, size=size, f=f: f"(get {a} {f} {index(size, depth - 1)})")
        if kind == "u8":
            for a, size in list(bytes_.items()) + [(d, len(v)) for d, v in datas.items()]:
                picks += [lambda a=a, size=size: f"(get {a} byte {index(size, depth - 1)})"] * 2
            picks.append(lambda: f"(cast u8 {sub('u64')})")
        if kind == "u32":
            picks.append(lambda: f"(cast u32 {sub('u64')})")
        if kind == "u64":
            for a, size in list(bytes_.items()) + [(d, len(v)) for d, v in datas.items()]:
                if size >= 8:
                    picks.append(lambda a=a, size=size: f"(getword {a} byte {index(size - 7, depth - 1)})")
            picks += [lambda: f"({r.choice(('add', 'sub', 'mul', 'bxor'))} {sub('u64')} {sub('u64')})", lambda: f"(cast u64 {sub('f64')})",
                      lambda: f"(cast u64 {sub('u8')})"]
            if in_main[0]:
                picks.append(lambda: f"(call g {sub('u64')} {sub('f64')})")
        if kind == "f64":
            picks += [lambda: f"({r.choice(('add', 'sub', 'mul', 'fdiv'))} {sub('f64')} {sub('f64')})", lambda: f"(utof {sub('u64')})"]
        if kind == "bool":
            q = r.choice(("u64", "f64"))
            picks += [lambda: f"(lt {sub(q)} {sub(q)})", lambda: f"(andthen {sub('bool')} (eq {sub(q)} {sub(q)}))"]
        return r.choice(picks)() if picks else literal(kind)

    def statement(depth: int) -> str:
        picks = [lambda: f"(assign n {expr('u64', 3)})", lambda: f"(assign t {expr('f64', 3)})"]
        for name, params, returns, _, _ in binds:
            if returns is None:
                picks += [lambda name=name, params=params: "(host " + " ".join([name] + [expr(p, 2) for p in params]) + ")"] * 2
        for a, (size, fields) in cells.items():
            f, q = r.choice(fields)
            picks.append(lambda a=a, size=size, f=f, q=q: f"(put {a} {f} {index(size, 1)} {expr(q, 2)})")
        for a, size in bytes_.items():
            picks += [lambda a=a, size=size: f"(put {a} byte {index(size, 1)} {expr('u8', 2)})"] * 2
            if size >= 8:
                picks += [lambda a=a, size=size: f"(putword {a} byte {index(size - 7, 1)} {expr('u64', 2)})"] * 2
        if depth:
            picks.append(lambda: f"(if {expr('bool', 2)} {block(depth - 1)} {block(depth - 1)})")
        return r.choice(picks)()

    def block(depth: int) -> str:
        return "(block " + " ".join(statement(depth) for _ in range(r.randint(1, 3))) + ")"

    forms = [f"(arena {a} {size} (record {' '.join(f'({f} {q})' for f, q in fields)}))" for a, (size, fields) in cells.items()]
    forms += [f"(arena {a} {size} (bytes))" for a, size in bytes_.items()]
    forms += [f"(data {d} (hex {v.hex()}))" for d, v in datas.items()]
    r.shuffle(forms)
    for name, params, returns, reads, writes in binds:
        forms.append(f"(bind {name} (class {'source' if returns else 'sink'}) (params {' '.join(f'(q{j} {q})' for j, q in enumerate(params))})"
                     + (f" (returns {returns})" if returns else "") + (f" (reads {reads})" if reads else "")
                     + (f" (writes {writes})" if writes else "") + ")")
    helper = f"(fn g (params (n u64) (t f64)) (locals (i u64)) (returns u64)\n  (block {statement(0)}\n   (return {expr('u64', 1)})))"
    in_main[0] = True
    body = "\n   ".join(statement(1) for _ in range(r.randint(2, 6)))
    return ("(module calls (profile sh2) (entry main) (fuel 3000) (effects platform) (input 16) (output 24)\n " + "\n ".join(forms) +
            "\n " + helper + f"""
 (fn main (params) (locals (n u64) (i u64) (t f64)) (returns u64)
  (block
   (assign n (len input))
   (while {r.randint(1, 9)} (lt i (u64 {r.randint(1, 8)})) (block (assign i (add i (u64 1)))
   {body}))
   (putword output byte (u64 0) n) (putword output byte (u64 8) (cast u64 t)) (putword output byte (u64 16) i)
   (return (u64 24)))))
""").encode("ascii")
