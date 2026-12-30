// make_bindings: the binding list comes from the module (proposal r001 section 6, stage S2).
//
//   node tools/make_bindings.mjs <module.wasm> [<out dir>] [--name NAME]
//
// Reads the custom section `mosaic.bindings` that the r004 target writes, and writes
//   <out dir>/NAME.bindings.json   the list, with sha256 = the SHA-256 of the section's payload
//                                  bytes (the canonical list is those bytes, nothing else);
//   <out dir>/NAME.bindings.mjs    GENERATED JavaScript: the list, and the layer that builds the
//                                  import object from a platform profile. Never edited by hand.
// NAME defaults to the .wasm file's name without its extension; the out dir to the .wasm's.
// Both files are a function of the module bytes only (no date, no path), so a build can compare
// them with the hashes it recorded.
//
// Exit code 0 written, 1 the module has no bindings section (a sealed module without data:
// nothing to generate), 2 a malformed module or section.
//
// The section (version 1):
//   u8 version = 1, u8 effects (0 bounded_stream, 1 platform),
//   vec(binding): name, u8 class (0 sink, 1 source), vec(u8 type: 0x7e u64, 0x7c f64),
//                 u8 result (0x40 none, 0x7e u64, 0x7c f64), u8 flags (1 reads, 2 writes),
//                 [reads arena] [writes arena]; an arena = name, offset, bytes, stride
//   vec(data): name, offset, length
// with name = LEB128 length + bytes, numbers unsigned LEB128, vec = LEB128 count + items.
//
// The section (version 2, r009): written only for a module in which some bind has two or more
// regions in (reads ...) or in (writes ...), at most 4 in each. Every other module is version 1.
//   u8 version = 2, u8 effects, vec(binding): name, u8 class, vec(u8 type), u8 result,
//                 vec(reads arena), vec(writes arena)
//   vec(data): name, offset, length
// The JSON of a version 1 section is what it was (schema mosaic.bindings.v1: reads and writes
// are one arena or null). For version 2 the schema is mosaic.bindings.v2 and reads and writes
// are lists of arenas, in the order of the bind form. The host gets the regions in that order:
// every reads region, then every writes region. With two or more writes regions the result of
// the bind is a plain u64, not a count.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

export const SECTION = "mosaic.bindings";
export const MAX_REGIONS = 4;         // regions in one (reads ...) or (writes ...)
const TYPE = { 0x7e: "u64", 0x7c: "f64" };

class Malformed extends Error {}
const need = (condition, detail) => { if (!condition) throw new Malformed("make_bindings: " + detail); };

function reader(bytes, at = 0, end = bytes.length) {
  const r = {
    at, end,
    u8() { need(r.at < end, "truncated"); return bytes[r.at++]; },
    uleb() {
      let value = 0, shift = 1;
      for (let k = 0; k < 5; k++) {
        const b = r.u8();
        value += (b & 127) * shift;
        shift *= 128;
        if (!(b & 128)) { need(k === 0 || b !== 0, "padded LEB128"); return value; }
      }
      throw new Malformed("make_bindings: LEB128 too long");
    },
    name() {
      const n = r.uleb();
      need(r.at + n <= end, "truncated name");
      const text = Buffer.from(bytes.subarray(r.at, r.at + n)).toString("latin1");
      need(/^[\x21-\x7e]+$/.test(text), "name is not printable ASCII");
      r.at += n;
      return text;
    },
  };
  return r;
}

// The payload of the one mosaic.bindings section of a module, or null when it has none.
export function sectionPayload(wasm) {
  need(wasm.length >= 8 && wasm[0] === 0 && wasm[1] === 0x61 && wasm[2] === 0x73 && wasm[3] === 0x6d,
       "not a WebAssembly module");
  const r = reader(wasm, 8);
  let found = null;
  while (r.at < wasm.length) {
    const id = r.u8(), size = r.uleb(), start = r.at;
    need(start + size <= wasm.length, "truncated section");
    if (id === 0) {
      const inner = reader(wasm, start, start + size);
      const n = inner.uleb();
      const name = Buffer.from(wasm.subarray(inner.at, inner.at + n)).toString("latin1");
      if (name === SECTION) {
        need(found === null, "two " + SECTION + " sections");
        found = wasm.subarray(inner.at + n, start + size);
      }
    }
    r.at = start + size;
  }
  return found;
}

export function decodePayload(payload) {
  const r = reader(payload);
  const version = r.u8();
  need(version === 1 || version === 2, "unknown section version");
  const effectsByte = r.u8();
  need(effectsByte === 0 || effectsByte === 1, "effects byte");
  const arena = () => ({ name: r.name(), offset: r.uleb(), bytes: r.uleb(), stride: r.uleb() });
  const type = () => { const t = TYPE[r.u8()]; need(t, "parameter type"); return t; };
  const bindings = [];
  let multi = false;
  for (let n = r.uleb(); n > 0; n--) {
    const name = r.name();
    const classByte = r.u8();
    need(classByte === 0 || classByte === 1, "class byte");
    const params = [];
    for (let k = r.uleb(); k > 0; k--) params.push(type());
    const resultByte = r.u8();
    need(resultByte === 0x40 || TYPE[resultByte], "result type");
    let reads, writes;
    if (version === 1) {
      const flags = r.u8();
      need(flags <= 3, "flags");
      reads = flags & 1 ? arena() : null;
      writes = flags & 2 ? arena() : null;
    } else {
      const list = what => {
        const n = r.uleb(), out = [];
        need(n <= MAX_REGIONS, what + " of " + name + ": more than " + MAX_REGIONS + " regions");
        for (let k = 0; k < n; k++) {
          const a = arena();
          need(!out.some(x => x.name === a.name), what + " of " + name + ": " + a.name + " twice");
          out.push(a);
        }
        return out;
      };
      reads = list("reads");
      writes = list("writes");
      multi = multi || reads.length > 1 || writes.length > 1;
    }
    const binding = { name, class: classByte ? "source" : "sink", params,
                      returns: resultByte === 0x40 ? null : TYPE[resultByte], reads, writes };
    need(!bindings.some(b => b.name === name), "duplicate binding " + name);
    // the compiler's own rules, so a hand-made section cannot ask the layer for anything else
    const noWrites = version === 1 ? writes === null : writes.length === 0;
    if (binding.class === "sink") need(binding.returns === null && noWrites, "sink " + name + " returns or writes");
    else need(binding.returns !== null && (noWrites || binding.returns === "u64"), "source " + name + " result");
    bindings.push(binding);
  }
  const data = [];
  for (let n = r.uleb(); n > 0; n--) data.push({ name: r.name(), offset: r.uleb(), length: r.uleb() });
  need(r.at === payload.length, "bytes after the list");
  need(effectsByte === 1 ? bindings.length > 0 : bindings.length === 0, "effects and bindings disagree");
  if (version === 2) {
    // the compiler writes version 2 only when it has to, and writes takes no data form
    need(multi, "a version 2 section without a bind of two or more regions in a list");
    for (const b of bindings) for (const a of b.writes) need(!data.some(d => d.name === a.name), "writes of " + b.name + ": data " + a.name);
  }
  return { version, effects: effectsByte ? "platform" : "bounded_stream", bindings, data };
}

// "sink(u64,f64) reads", "source() -> u64 writes": what a profile entry may declare and what
// profile/*.md lists. Arena names are the module's business and are not part of it. With two
// or more regions in a list the count follows: "source() -> u64 reads 2 writes 3".
export function signatureOf(b) {
  const part = (word, list) => {
    const n = Array.isArray(list) ? list.length : list ? 1 : 0;
    return n === 0 ? "" : n === 1 ? " " + word : " " + word + " " + n;
  };
  return b.class + "(" + b.params.join(",") + ")" + (b.returns ? " -> " + b.returns : "") +
         part("reads", b.reads) + part("writes", b.writes);
}

export function describe(wasm) {
  const payload = sectionPayload(wasm);
  if (payload === null) return null;
  const list = decodePayload(payload);
  for (const b of list.bindings) b.signature = signatureOf(b);
  return { schema: "mosaic.bindings.v" + list.version, section: SECTION,
           sha256: crypto.createHash("sha256").update(payload).digest("hex"),
           sha256_of: "the section payload bytes", payload_bytes: payload.length,
           import_namespace: "mosaic_platform", ...list };
}

export function generate(wasm, name) {
  const info = describe(wasm);
  if (info === null) return null;
  const here = path.dirname(fileURLToPath(import.meta.url));
  const template = fs.readFileSync(path.join(here, "bindings_layer.template.mjs"), "utf8");
  const marker = "/*@@BINDINGS@@*/ null";
  need(template.split(marker).length === 2, "layer template marker");
  const json = JSON.stringify(info, null, 1) + "\n";
  const layer = "// GENERATED by tools/make_bindings.mjs from the mosaic.bindings section of module \"" + name +
    "\"\n// (section sha256 " + info.sha256 + "). Do not edit: change the module or the tool.\n" +
    template.replace(marker, () => JSON.stringify(info, null, 1));
  return { info, json, layer };
}

function main(argv) {
  const args = [];
  let name = null;
  for (let k = 0; k < argv.length; k++) {
    if (argv[k] === "--name") name = argv[++k];
    else args.push(argv[k]);
  }
  if (args.length < 1 || args.length > 2) {
    console.error("usage: node make_bindings.mjs <module.wasm> [<out dir>] [--name NAME]");
    return 2;
  }
  const wasmPath = args[0];
  const outDir = args[1] || path.dirname(wasmPath);
  name = name || path.basename(wasmPath).replace(/\.wasm$/i, "");
  let made;
  try {
    made = generate(new Uint8Array(fs.readFileSync(wasmPath)), name);
  } catch (error) {
    if (!(error instanceof Malformed)) throw error;
    console.error(error.message);
    return 2;
  }
  if (made === null) {
    console.error("make_bindings: " + wasmPath + " has no " + SECTION + " section (a sealed module without data)");
    return 1;
  }
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, name + ".bindings.json"), made.json);
  fs.writeFileSync(path.join(outDir, name + ".bindings.mjs"), made.layer);
  console.log("make_bindings " + name + ": " + made.info.effects + ", " + made.info.bindings.length +
              " bindings, " + made.info.data.length + " data, sha256 " + made.info.sha256);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = main(process.argv.slice(2));
