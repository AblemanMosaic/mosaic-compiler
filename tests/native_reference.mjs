// The reference side of the native proof: runs modules as WebAssembly against the scripted platform
// of native/carrier.c (the same rules, the same random numbers) and writes one JSON line a job in the
// carrier's form, so the two files can be compared entry by entry.
//
//   node tests/native_reference.mjs <jobs.json> <out file>
//
// jobs.json: a list of { id, wasm, fuel, input, output, seed, max_log, layer, frames: [hex],
//   arenas: [{ name, offset, bytes, types }], binds: [{ name, source, params, result, reads, writes }] }
//   (arena offsets are the wasm memory's; types is "*" for packed bytes, else one letter a field).
// table: "full", "none" (no host table: the first host call halts with 11) or the index of a null
// entry (the first call of that binding does); a call that would halt so ends the run here with 11.
// layer true: the calls go through the generated bindings layer (tools/make_bindings.mjs) in record
// mode and the log is the layer's own sealed log; otherwise through plain imports, logged here.
import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { generate, describe } from "../tools/make_bindings.mjs";

const [jobsPath, outPath] = process.argv.slice(2);
const sha256 = b => crypto.createHash("sha256").update(b).digest("hex");
const cell = new DataView(new ArrayBuffer(8));
const M64 = (1n << 64n) - 1n;
const toBits = x => { cell.setFloat64(0, x, true); return cell.getBigUint64(0, true); };
const hexF64 = x => x !== x ? "nan" : toBits(x).toString(16).padStart(16, "0");

function platform(job, view) {
  let state = BigInt(job.seed);
  const next = () => { state = (state * 6364136223846793005n + 1442695040888963407n) & M64; return state >> 33n; };
  const someF64 = () => (Number(next()) - 1073741824) / 1024;
  function fill(arena, to, n) {
    if (arena.types === "*") { for (let k = 0; k < n; k++) to[k] = Number(next() & 255n); return; }
    for (let c = 0; 8 * c < n; c++) {
      let v;
      switch (arena.types[c % arena.types.length]) {
        case "c": v = next() & 255n; break;
        case "w": v = next(); break;
        case "b": v = next() & 1n; break;
        case "f": v = toBits(someF64()); break;
        default: v = next(); v = (v << 33n ^ next()) & M64;
      }
      for (let k = 0; k < 8 && 8 * c + k < n; k++) to[8 * c + k] = Number(v >> BigInt(8 * k) & 255n);
    }
  }
  // the answer of a source; `to` is the writes arena's memory
  return (bind, to) => {
    if (bind.writes >= 0) {
      const arena = job.arenas[bind.writes];
      if (next() % 24n === 0n) return BigInt(arena.bytes) + 1n + next() % 9n;
      const n = Number(next() % BigInt(arena.bytes + 1));
      fill(arena, to, n);
      return BigInt(n);
    }
    const r = next() & 7n;
    if (bind.result === "f") return r === 0n ? NaN : r === 1n ? -0 : r === 2n ? 1e300 : someF64();
    return r === 0n ? 0n : r === 1n ? next() : r === 2n ? M64 : next() & 63n;
  };
}

async function run(job) {
  const bytes = fs.readFileSync(job.wasm);
  const module = new WebAssembly.Module(bytes);
  const log = [], logHash = crypto.createHash("sha256");
  let calls = 0, memory = null, x;
  const trace = [];
  const record = (index, bind, args, read, written, value) => {
    const scalar = bind.params.map((kind, k) =>
      (kind === "f" ? toBits(args[k]) : BigInt.asUintN(64, args[k])).toString());
    const result = bind.result === "f" ? toBits(value).toString()
      : bind.source ? BigInt.asUintN(64, value).toString() : "0";
    trace.at(-1).push([index, scalar, read, written, result]);
  };
  const note = entry => {
    const text = JSON.stringify(entry);
    logHash.update(text + "\n");
    if (calls < job.max_log) log.push(entry);
    calls++;
  };
  const answer = platform(job);
  let layer = null;
  if (job.layer) {
    const made = generate(new Uint8Array(bytes), job.id);
    const file = job.wasm.replace(/\.wasm$/, ".bindings.mjs");
    fs.writeFileSync(file, made.layer);
    const L = await import(pathToFileURL(path.resolve(file)).href);
    const profile = {};
    job.binds.forEach((bind, k) => {
      profile[bind.name] = { bigint: true, signature: made.info.bindings[k].signature,
        fn: (...args) => {
          let at = bind.params.length;
          const read = bind.reads ? Buffer.from(args[at++]).toString("hex") : null;
          const to = bind.writes >= 0 ? args[at] : null;
          const value = bind.source ? answer(bind, to) : undefined;
          const written = to && BigInt.asUintN(64, value) <= BigInt(to.length)
            ? Buffer.from(to.subarray(0, Number(value))).toString("hex") : null;
          record(k, bind, args, read, written, value);
          return value;
        } };
    });
    layer = L.instantiate(module, profile, { mode: "record", requireSignatures: true });
    x = layer.exports;
  } else {
    const table = {};
    for (const [index, bind] of job.binds.entries()) table[bind.name] = (...raw) => {
      if (job.table === "none" || job.table === String(index)) { x.halt.value = 11; throw new Error("no host function"); }
      const args = bind.params.map((t, k) => t === "f" ? hexF64(raw[k]) : BigInt.asUintN(64, raw[k]).toString());
      let at = bind.params.length, digest = null;
      let read = null;
      if (bind.reads) {
        const source = memory.subarray(raw[at], raw[at] + raw[at + 1]);
        digest = sha256(source); read = Buffer.from(source).toString("hex"); at += 2;
      }
      if (!bind.source) {
        record(index, bind, raw, read, null, undefined);
        note(["sink", bind.name, args, digest]); return undefined;
      }
      const to = bind.writes >= 0 ? memory.subarray(raw[at], raw[at] + raw[at + 1]) : null;
      const value = answer(bind, to);
      const wrote = to && value <= BigInt(to.length) ? Buffer.from(to.subarray(0, Number(value))).toString("hex") : null;
      record(index, bind, raw, read, wrote, value);
      note(["source", bind.name, args, digest, bind.result === "f" ? hexF64(value) : value.toString(), wrote]);
      return value;
    };
    x = new WebAssembly.Instance(module, { mosaic_platform: table }).exports;
  }
  memory = new Uint8Array(x.memory.buffer);
  const frames = [], wrapped = [];
  for (const hex of job.frames) {
    trace.push([]);
    const input = Buffer.from(hex, "hex");
    memory.set(input, 0);
    x.inputLength.value = BigInt(input.length); x.fuel.value = BigInt(job.fuel); x.halt.value = 0;
    let n = 0n, halt = 0;
    try { n = BigInt.asUintN(64, x.run()); } catch (error) { halt = x.halt.value; if (!halt) throw error; }
    // The bridge gives a run's result as one number, minus the code for a halt: a run that returns
    // 2^64 - k with k from 1 to 31 reads as halt k there (since r002), so it is read the same way here.
    if (!halt && n >= (1n << 64n) - 31n) { halt = Number((1n << 64n) - n); wrapped.push(frames.length); }
    const text = halt ? "" : n > BigInt(job.output) ? "over"
      : Buffer.from(memory.subarray(job.input, job.input + Number(n))).toString("hex");
    frames.push([halt, x.fuel.value.toString(), text]);
  }
  if (layer) {
    const sealed = layer.takeLog();
    if (sealed.seal.length !== 64) throw new Error("log not sealed");
    sealed.entries.forEach(note);
  }
  const info = describe(new Uint8Array(bytes));
  return { id: job.id, log, frames, wrapped, calls, log_sha256: logHash.digest("hex"), trace,
           arenas: job.arenas.map(a => sha256(memory.subarray(a.offset, a.offset + a.bytes))),
           list: info && { effects: info.effects, bindings: info.bindings, data: info.data } };
}

const jobs = JSON.parse(fs.readFileSync(jobsPath, "utf8"));
const lines = [];
for (const job of jobs) {
  try { lines.push(JSON.stringify(await run(job))); }
  catch (error) { lines.push(JSON.stringify({ id: job.id, error: String(error && error.stack || error).slice(0, 600) })); }
}
fs.writeFileSync(outPath, lines.join("\n") + "\n");
