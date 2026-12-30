// Host adapter. Only the Mosaic-built observer runs. The user's module is data.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {spawnSync} from "node:child_process";
import {compilerEngine,nativeHostTarget} from "../tools/compiler-engine.mjs";
import {sha256} from "../tools/bootstrap.mjs";
import {instrument,request,eventOf} from "./observer.mjs";

const root = fileURLToPath(new URL("../",import.meta.url));
const read = file => fs.readFileSync(path.join(root,file),"utf8");
export function withObserver(test) {
  const engine = compilerEngine(root,nativeHostTarget(),"native");
  const folder = fs.mkdtempSync(path.join(os.tmpdir(),"mosaic-explorer-"));
  try {
    const source = instrument(read("source/win64-growable-compiler-v1.hlir"),read("explorer/observe.hlir"));
    const product = engine.run(Buffer.from(source));
    if (product.halt) throw Error("Observer build refused at " + product.offset);
    const exe = path.join(folder, process.platform==="win32" ? "observe.exe" : "observe");
    fs.writeFileSync(exe,product.output,{mode:0o700});
    return test((text,step) => {
      const input = request(text,step);
      const result = spawnSync(exe,[],{input,windowsHide:true,timeout:60000,maxBuffer:65536});
      if (result.error) throw result.error;
      if (result.status !== 0) throw Error("Observer stopped at step " + step + ", status " + result.status);
      return eventOf(result.stdout,step,text);
    },source);
  } finally {
    engine.dispose();
    fs.rmSync(folder,{recursive:true,force:true});
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 4) throw Error("usage: node explorer/native.mjs MODULE.hlir STEP");
  const text = fs.readFileSync(process.argv[2],"utf8");
  console.log(JSON.stringify(withObserver((run,source) => ({
    ...run(text,Number(process.argv[3])),observer:sha256(source),input:sha256(text)
  }))));
}
