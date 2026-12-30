import assert from "node:assert/strict";
import {withObserver} from "../explorer/native.mjs";
import {request,eventOf} from "../explorer/observer.mjs";
import W from "../wasm/sh2-wasm-f64-strict.js";
import {raisedHeader,wasmCompiler,compileWith} from "../tools/bootstrap.mjs";
import * as C from "../calima/calima.mjs";
import P from "../polyglot/profiles/core.cjs";
import {fileURLToPath} from "node:url";

const compiler = wasmCompiler(fileURLToPath(new URL("../",import.meta.url)));
const scale = P.SAMPLES[4].src;
const other = "function main() -> i32:\n    effects none\n    return scale(7)";
let total = 0;
withObserver((run,source)=>{
  const observer = W.compile(raisedHeader(source));
  for (const text of [scale,scale+"\n"+other]) {
    const src = "; observation test\r\n"+C.toTessera(C.check(C.parse(text)));
    const n = src.match(/\(fn\s/g).length;
    const product = compileWith(compiler,Buffer.from(src));
    assert.equal(product.halt,0);
    const seq = ["scan",...Array(n).fill("declarefn"),"runtime",...Array(n).fill("lowerfn"),
      "resource_check","resolve_relocs","pe_header"];
    for (const [i,phase] of seq.entries()) {
      const step = i+1;
      const r = W.instantiate(observer).run(request(src,step));
      assert.equal(r.halt,0);
      const event = eventOf(r.output,step,src);
      assert.deepEqual(run(src,step),event);
      assert.equal(event.phase,phase);
      assert.ok(src.slice(event.offset).startsWith(["declarefn","lowerfn"].includes(phase)?"fn ":"module "));
      assert.equal(event.line,src.slice(0,event.offset).split("\n").length);
      if (phase === "pe_header") assert.equal(event.size,product.output.length);
      total++;
    }
    assert.throws(()=>run(src,seq.length+1),/stopped/);
  }
});
assert.throws(()=>request("(target wasm)\n(module a)",1));
assert.throws(()=>request("(module a)",0));
assert.throws(()=>eventOf(new Uint8Array(36),1,""));
console.log("RESULT PASS",total,"Native and WebAssembly observation steps on",process.platform);
