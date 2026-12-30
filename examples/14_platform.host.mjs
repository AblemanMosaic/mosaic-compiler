// The host of examples/14_platform.hlir: three JavaScript functions the module imports.
//
//   import {makeHost} from "./14_platform.host.mjs";
//   const host = makeHost("hello");
//   const instance = W.instantiate(compiled, host.imports);
//   host.attach(instance);                 // the functions need the instance's memory
//   instance.run(new Uint8Array(0));       // host.calls now lists every call, in order
//
// A u64 argument arrives as a BigInt. For (reads A) and for (writes A) a function gets two more
// arguments after its declared ones: the arena's byte offset in the module's memory and its
// byte length, as plain numbers. A writes source returns the count of bytes it wrote.
export function makeHost(message) {
  const bytes = new TextEncoder().encode(message);
  const calls = [];
  let instance = null;
  let tick = 0;
  const hex = view => Array.from(view, b => b.toString(16).padStart(2, "0")).join("");
  const imports = {mosaic_platform: {
    fetch(limit, offset, length) {
      const count = Math.min(bytes.length, Number(limit), length);
      instance.memory().set(bytes.subarray(0, count), offset);
      calls.push("fetch " + limit + " -> " + count);
      return BigInt(count);
    },
    show(count, offset, length) {
      const view = instance.memory().subarray(offset, offset + Math.min(Number(count), length));
      calls.push("show " + count + " " + hex(view));
    },
    ticks() {
      tick += 1;
      calls.push("ticks -> " + tick);
      return BigInt(tick);
    },
  }};
  return {imports, calls, attach(x) { instance = x; }};
}
