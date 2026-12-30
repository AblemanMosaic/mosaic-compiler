// Reproducible standalone HTML. No runtime network or checkout access.
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {build,logicOf} from "../tools/make_playground.mjs";
import {sha256,compileWith,wasmCompiler,SOURCE} from "../tools/bootstrap.mjs";
import {instrument} from "./observer.mjs";
const root = fileURLToPath(new URL("../",import.meta.url));
const read = p => fs.readFileSync(path.join(root,p),"utf8").replace(/\r\n/g,"\n");
const literal = v => JSON.stringify(v).replaceAll("<","\\u003c");
export function bundle() {
  const sources = {win64:SOURCE,linux:"source/growable-compiler-v1.hlir"};
  const refs = {};
  for (const [name,file] of Object.entries(sources)) {
    const src = read(file);
    const r = compileWith(wasmCompiler(root,file),Buffer.from(src));
    if (r.halt) throw Error("Bootstrap failed on " + name);
    refs[name] = {source:sha256(src),product:sha256(r.output),size:r.output.length};
  }
  const fragment = read("explorer/observe.hlir");
  const observer = sha256(instrument(read(SOURCE),fragment));
  const logic = logicOf(build(root).html);
  const code = [logic,read("polyglot/profiles/blake3.js"),read("polyglot/profiles/core.cjs"),
    read("explorer/observer.mjs").replace(/^export /gm,""),
    "const kit="+literal({fragment,observer,refs,linux:read(sources.linux),loops:read("examples/06_loops.hlir")})+";",
    read("explorer/ui.js")].join("\n;\n");
  if (/<\/script/i.test(code)) throw Error("Invalid inline script");
  return read("explorer/page.html").replace("/*styles*/",()=>read("explorer/style.css"))
    .replace("/*script*/",()=>code);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const html = bundle();
  const file = path.join(root,"build/Mosaic-Compiler-Explorer.html");
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,html);
  console.log("Explorer",sha256(html),file);
}
