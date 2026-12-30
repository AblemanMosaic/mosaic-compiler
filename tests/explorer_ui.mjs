// Headless browser integration. The test script is only in a temporary copy.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {spawnSync} from "node:child_process";
import {pathToFileURL} from "node:url";
import {bundle} from "../explorer/build.mjs";
import {sha256} from "../tools/bootstrap.mjs";
import {compilerEngine} from "../tools/compiler-engine.mjs";
import assert from "node:assert/strict";
function tour(skin) {
  const $ = id=>document.getElementById(id);
  const text = id=>$(id).textContent;
  const click = id=>$(id).click();
  let checks=0;
  const scenes=[];
  function capture() {
    const buttons=[...document.querySelectorAll("button")].filter(b=>b.offsetWidth>0);
    const ids=buttons.map(b=>b.id);
    check(ids.every(Boolean) && new Set(ids).size===ids.length,"unique operation IDs");
    scenes.push(buttons.map(b=>{
      const {x,y,width,height}=b.getBoundingClientRect();
      return [b.id,+b.disabled,...[x,y,width,height].map(Math.round)];
    }));
  }
  function check(ok,name) {
    if (!ok) throw Error(name+" / "+text("status")+" / "+text("details"));
    checks++;
  }
  async function probe() {
    check(!window.loadError,window.loadError);
    check(text("result")==="42","initial run");
    capture();
    check(document.documentElement.scrollWidth<=innerWidth,"viewport");
    $("source").value=$("source").value.replace("* 2","* 3");
    $("source").oninput();click("run");
    check(text("result")==="63","edited run");
    click("open-semantics");
    capture();
    const id=text("identity");
    check(id.length>30,"identity");
    for(const view of $("projection").options) {
      $("projection").value=view.value;$("projection").onchange();
      check(text("identity")===id && text("meaning").includes("reparses"),view.value);
    }
    click("open-atlas");click("flow-lowerfn");
    capture();
    check(text("fnCode").startsWith("(fn lowerfn"),"atlas definition");
    click("calls-lowerbody");
    check(text("parents").includes("lowerfn"),"atlas return edge");
    click("open-observatory");
    capture();
    check(text("stage").includes("Scan"),"scan");
    click("step");click("back");check(text("stage").includes("Scan"),"back");
    for(let i=0;i<20 && !$("step").disabled;i++) click("step");
    check(text("stage").includes("Package") && $("step").disabled,"packaging");
    capture();
    click("restart");check(text("stage").includes("Scan"),"restart");
    click("open-targets");
    capture();
    for(const [k,v] of [["win64","4d 5a"],["linux","7f 45 4c 46"],["wasm","00 61 73 6d"]]) {
      $("target").value=k;$("target").onchange();
      check(text("hex").includes(v),k);
    }
    click("appearance");
    $("mode").value="dark";$("mode").onchange();
    check(document.documentElement.style.colorScheme==="dark","dark");
    async function importSkin(raw) {
      const files=new DataTransfer();
      files.items.add(new File([raw],"skin.json"));
      $("skin").files=files.files;
      await $("skin").onchange();
    }
    await importSkin(skin);
    check(text("skinName")===JSON.parse(skin).name,"skin import "+text("skinName"));
    await importSkin(skin.replace("{",'{"version":1,'));
    check(text("skinName").includes("retained"),"duplicate key");
    click("resetSkin");click("close");
    click("open-workspace");
    $("source").value="function wrong";$("source").oninput();click("compile");
    check(text("result")==="Refused" && text("details").includes("Line 1"),"refusal");
    click("open-targets");
    check(!$("workspace").hidden,"refused source cannot view old products");
    $("sample").value="loops";$("sample").onchange();
    check(text("result")==="000101020202","Tessera run");
    click("open-bootstrap");capture();
    await $("rebuild").onclick();
    check((text("proof").match(/Match/g)||[]).length===2,"bootstrap "+text("proof"));
    document.body.dataset.scenes=btoa(JSON.stringify(scenes));
    return checks;
  }
  probe().then(n=>document.body.dataset.probe="PASS "+n).catch(e=>document.body.dataset.probe="FAIL "+e.message);
}
const browser=[process.env.PLAYGROUND_BROWSER,"C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/usr/bin/chromium","/usr/bin/google-chrome"].find(p=>p && fs.existsSync(p));
if (!browser) throw Error("Set PLAYGROUND_BROWSER to a Chromium executable");
const html=bundle();
const skin=process.argv[2]?fs.readFileSync(process.argv[2],"utf8"):JSON.stringify({
  name:"Sample",version:1,mode:"system",iconDp:44,
  ...Object.fromEntries(["light","dark"].map(mode=>[mode,{surface:"#ffffff",card:"#ffffff",
    accent:"#113355",onAccent:"#ffffff",text:"#222222",secondary:"#333333"}]))});
const temporary=fs.mkdtempSync(path.join(os.tmpdir(),"explorer-ui-"));
function projection(file,scenes) {
  const input=fs.readFileSync(file);
  assert.equal(sha256(input),"320b939c4d3dcbca2918b9a11ffa5852a9ee14390067e6e580cbe7f5ec3d2c10");
  const engine=compilerEngine(process.cwd(),"win64","native");
  const product=engine.run(input);
  engine.dispose();
  assert.equal(sha256(product.output),"39df68ca54a5efd05104e13910960841be5cb764ca713cca86196bebb443e11d");
  const exe=path.join(temporary,"projection.exe");
  fs.writeFileSync(exe,product.output);
  let total=0;
  for (const controls of scenes) {
    assert.ok(controls.length && controls.length<=42);
    const frame=Buffer.alloc(1024);
    frame[2]=controls.length;
    const offers=Buffer.from([1,controls.length]);
    const expected=[frame,offers];
    controls.forEach(([id,disabled,...bounds],k)=>{
      assert.ok(bounds[2]>0 && bounds[3]>0,id);
      const p=8+k*17;
      frame[p]=4;frame[p+6]=k+1;frame[p+16]=disabled;
      bounds.forEach((v,i)=>frame.writeUInt16LE(v,p+8+i*2));
      expected.push(Buffer.from([k+1,4,disabled,0]),frame.subarray(p+8,p+16));
      total++;
    });
    const result=spawnSync(exe,[],{windowsHide:true,timeout:10000,input:frame});
    assert.equal(result.status,0);
    assert.equal(result.stdout.length,2048);
    const wire=Buffer.concat(expected);
    assert.ok(result.stdout.subarray(0,wire.length).equals(wire));
  }
  console.log("RESULT PASS HeadlessRunner projection",scenes.length,"scenes,",total,"buttons");
}
try {
  const file=path.join(temporary,"test.html");
  fs.writeFileSync(file,html.replace("<script>",'<script>window.onerror=m=>{window.loadError=m}</script><script>')
    .replace("</html>",()=>"<script>("+tour+")("+JSON.stringify(skin).replaceAll("<","\\u003c")+")</script></html>"));
  const r=spawnSync(browser,["--headless=new","--disable-gpu","--no-first-run","--disable-sync","--disable-extensions",
    "--disable-background-networking","--disable-component-update","--user-data-dir="+path.join(temporary,"profile"),
    "--window-size=1250,900","--virtual-time-budget=60000","--dump-dom",pathToFileURL(file).href],
    {encoding:"utf8",windowsHide:true,timeout:150000,maxBuffer:1<<25});
  const result=r.stdout?.match(/<body[^>]*data-probe="([^"]*)"/)?.[1];
  if (!result?.startsWith("PASS")) throw Error(result || r.error || "Browser tour did not finish: "+r.stderr?.slice(-200));
  console.log("RESULT",result,"Explorer browser checks",sha256(html));
  if (process.argv[3]) projection(process.argv[3],JSON.parse(Buffer.from(
    r.stdout.match(/data-scenes="([^"]+)"/)[1],"base64").toString()));
} finally {fs.rmSync(temporary,{recursive:true,force:true,maxRetries:3});}
