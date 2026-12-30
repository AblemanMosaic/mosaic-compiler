// Build with the host Mosaic executable. The strict target supplies the
// independent byte comparison and the WebAssembly test harness.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {defaultNativeCompiler} from "../tools/compiler-engine.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const compiler = process.argv[2] ? path.resolve(process.argv[2]) : defaultNativeCompiler(root);
export const W = createRequire(import.meta.url)("../wasm/sh2-wasm-f64-strict.js");

export function mosaic(source) {
  const result = spawnSync(compiler, [], {input: source, maxBuffer: 1 << 24,
    windowsHide: true, timeout: 30000});
  if (result.error) throw result.error;
  assert.notEqual(result.status, null, result.signal);
  return result;
}

export function windowWasm(source) {
  const built = mosaic("(target wasm)\n" + source);
  assert.equal(built.status, 0, "Mosaic window WebAssembly build");
  const reference = W.compile(source);
  assert.ok(built.stdout.equals(Buffer.from(reference.bytes)), "window WebAssembly bytes differ");
  return {...reference, bytes: built.stdout, module: new WebAssembly.Module(built.stdout)};
}

// Capture the actual WebAssembly import traffic and feed the replies to the
// same counter logic compiled as a sealed Native program. The replay uses
// its own input and fuel limits. Real effects have private display tests.
export function counterReplay(source) {
  const compiled = windowWasm(source);
  const adapter = fs.readFileSync(path.join(root, "tests/fixtures/window-replay.hlir.inc"), "ascii");
  // At most 256 rounds of wait, poll, fill and label plus open, initial
  // fill and label, and close. Each frame occupies 112 bytes.
  const replay = source.replace("(effects system) (input 1)", "(effects bounded_stream) (input 115136)")
    .replace("(fuel 1000000)", "(fuel 6000000)")
    .replace(/\(bind console_read[\s\S]*?(?=\(fn redraw)/, adapter)
    .replaceAll("(host window_io)", "(call replay)");
  assert.ok(replay.includes("(effects bounded_stream)") && replay.includes(adapter));
  assert.doesNotMatch(replay, /\((?:host|bind) /);
  const made = mosaic(replay);
  assert.equal(made.status, 0, "compile sealed counter replay");
  const dir = path.join(root, "build/window-replay", process.platform);
  fs.mkdirSync(dir, {recursive: true});
  const file = path.join(dir, path.basename(process.argv[1], ".mjs") + (process.platform === "win32" ? ".exe" : ""));
  fs.writeFileSync(file, made.stdout, {mode: 0o700});
  function verify(input, halt, output) {
    const run = spawnSync(file, [], {input, windowsHide: true, timeout: 15000});
    if (run.error) throw run.error;
    assert.equal(run.status, halt, "Native counter replay");
    assert.deepEqual(run.stdout, output);
    assert.equal(run.stderr.length, 0);
  }
  let controls = false;
  return imports => {
    const frames = [];
    const platform = imports.mosaic_platform;
    const instance = W.instantiate(compiled, {mosaic_platform: {...platform,
      window_io(command, size, event, length) {
        assert.equal(size, 2608);
        assert.equal(length, 48);
        const bytes = instance.memory();
        const frame = Buffer.alloc(112);
        frame.set(bytes.subarray(command, command + 56));
        assert.ok(bytes.subarray(command + 56, command + size).every(n => n === 0));
        const reply = platform.window_io(command, size, event, length);
        frame.writeBigUInt64LE(reply, 56);
        frame.set(bytes.subarray(event, event + length), 64);
        frames.push(frame);
        return reply;
      },
    }});
    return {memory: instance.memory, run(input) {
      frames.length = 0;
      const result = instance.run(input);
      const tape = Buffer.concat(frames);
      verify(tape, result.halt, Buffer.from(result.output));
      if (!controls) {
        const changed = Buffer.from(tape);
        changed[8] ^= 1;
        verify(changed, 30, Buffer.alloc(0));
        verify(tape.subarray(0, -1), 30, Buffer.alloc(0));
        verify(Buffer.concat([tape, frames[0]]), 30, Buffer.alloc(0));
        controls = true;
      }
      return result;
    }};
  };
}
