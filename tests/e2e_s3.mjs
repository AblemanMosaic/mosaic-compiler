// S3 end to end: a platform module made by the r004 compiler EXECUTABLE runs under the generated
// bindings layer, recorded and replayed, and gives what the JS target's module gives.
//
//   node tests/e2e_s3.mjs <module.wasm made by the exe> <its .hlir> <work dir> <report.json>
//
// tools/make_bindings.mjs makes one layer from each module. The scripted platform answers from a
// seed; each module gets the same script. Exit code 0 only when every check holds.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const W = createRequire(import.meta.url)(path.join(ROOT, "wasm", "sh2-wasm-f64.js"));
const [exeWasm, hlir, work, reportPath] = process.argv.slice(2);
const sha256 = b => crypto.createHash("sha256").update(b).digest("hex");
const FRAMES = 200;
const checks = [];
const check = (ok, name) => { checks.push({ name, ok: !!ok }); };

function script(seed) {
  let s = seed >>> 0;
  const below = n => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return Math.floor(s / 4294967296 * n); };
  const told = [];
  let clock = 1000;
  return { told, profile: {
    gfx_upload: (slot, count, verts) => { told.push(["gfx_upload", slot, count, sha256(verts)]); },
    gfx_draw: (first, count, scale) => { told.push(["gfx_draw", first, count, String(scale)]); },
    text_draw: (x, y, n, label) => { told.push(["text_draw", String(x), y, n, sha256(label)]); },
    clock_ms: { signature: "source() -> f64", fn: () => below(15) === 0 ? NaN : (clock += below(40000) / 1000) },
    input_poll: { signature: "source(u64) -> u64 writes", fn: (limit, events) => {
      const count = below(limit + 1), view = new DataView(events.buffer, events.byteOffset, events.byteLength);
      for (let k = 0; k < count; k++) {
        view.setBigUint64(16 * k, BigInt(below(300)), true);
        view.setFloat64(16 * k + 8, (below(2000000) - 1000000) / 1024, true);
      }
      return 16 * count;
    } },
    store_get: (key, label, saved) => { const n = 8 * below(5); for (let k = 0; k < n; k++) saved[k] = below(256); return n; },
  } };
}

async function side(name, bytes, meta) {
  const dir = path.join(work, name);
  fs.mkdirSync(dir, { recursive: true });
  const wasm = path.join(dir, "module.wasm");
  fs.writeFileSync(wasm, bytes);
  const made = spawnSync(process.execPath, [path.join(ROOT, "tools", "make_bindings.mjs"), wasm], { encoding: "utf8" });
  check(made.status === 0, name + ": make_bindings");
  const layerPath = path.join(dir, "module.bindings.mjs");
  const L = await import(pathToFileURL(layerPath).href);
  const play = (mode, log) => {
    const drive = mode === "replay" ? null : script(20261224);
    const p = L.instantiate(new WebAssembly.Module(bytes), drive && drive.profile, { mode, log });
    const x = p.exports, frames = [];
    for (let frame = 0; frame < FRAMES; frame++) {
      new DataView(x.memory.buffer).setBigUint64(0, BigInt(frame), true);
      x.inputLength.value = 8n; x.fuel.value = meta.fuel; x.halt.value = 0;
      let n = 0;
      try { n = Number(x.run()); } catch (error) { if (!x.halt.value) throw error; }
      frames.push([x.halt.value, String(meta.fuel - x.fuel.value),
        Buffer.from(x.memory.buffer, meta.outputBase, n).toString("hex")]);
    }
    if (mode === "replay") p.finish();
    return { frames, memory: sha256(new Uint8Array(x.memory.buffer)), told: drive && drive.told, log: mode === "live" ? null : p.takeLog() };
  };
  const live = play("live"), record = play("record"), replay = play("replay", JSON.parse(JSON.stringify(record.log)));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  check(record.frames.every(f => f[0] === 0), name + ": no halt");
  check(same(live.frames, record.frames) && live.memory === record.memory && same(live.told, record.told), name + ": recording changes nothing");
  check(same(record.frames, replay.frames) && record.memory === replay.memory, name + ": replay gives the same output, halts, fuel and memory");
  check(same(record.log, replay.log), name + ": replay makes the same calls, same seal");
  return { record, layer: sha256(fs.readFileSync(layerPath)), json: sha256(fs.readFileSync(path.join(dir, "module.bindings.json"))) };
}

const js = W.compile(fs.readFileSync(hlir, "latin1"));
const exeBytes = fs.readFileSync(exeWasm);
const a = await side("exe", exeBytes, js), b = await side("js", Buffer.from(js.bytes), js);
check(JSON.stringify(a.record) === JSON.stringify(b.record), "exe and JS target modules: equal frames, memory, sink calls and log");
check(a.layer === b.layer && a.json === b.json, "exe and JS target modules: equal generated files");
check(exeBytes.equals(Buffer.from(js.bytes)), "exe and JS target modules: equal bytes");
const kinds = kind => a.record.log.entries.filter(e => e[0] === kind).length;
const report = { status: checks.every(c => c.ok) ? "PASS" : "FAIL", module: path.basename(hlir), frames: FRAMES,
  exe_module_sha256: sha256(exeBytes), sink_calls: kinds("sink"), source_calls: kinds("source"), log_seal: a.record.log.seal,
  final_memory_sha256: a.record.memory, layer_sha256: a.layer, checks };
fs.writeFileSync(reportPath, JSON.stringify(report, null, 1) + "\n");
console.log(report.status, checks.filter(c => c.ok).length + " of " + checks.length);
process.exitCode = report.status === "PASS" ? 0 : 1;
