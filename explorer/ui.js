(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const set = (id,value) => { $(id).textContent = value; };
  const encode = text => new TextEncoder().encode(text);
  const P = MosaicPlayground, G = Polyglot;
  const pages = ["Workspace","Semantics","Atlas","Observatory","Targets","Bootstrap"];
  const lessons = [
    ["Function","Run scale with 21. Change the multiplier and run again to see how the same input changes."],
    ["Semantic identity","Compare the Go and Haskell views of scale. A matching ID means both parse to the same checked-integer model."],
    ["Compiler calls","Choose Lower. Follow a call into lowerbody, then use Called by to trace the path back."],
    ["Relocation","Step through the writer. Watch the address references accumulate before the compiler resolves them."],
    ["File signature","Inspect offset zero. Windows starts with 4d 5a, Linux with 7f 45 4c 46 and WebAssembly with 00 61 73 6d."],
    ["Fixed point","Rebuild the writers and compare their SHA-256 values. A native self-rebuild is a separate check."]
  ];
  let page=0, analysis, tessera, linux, observer, products, events=[], cursor=0;
  function element(tag,text) {
    const e=document.createElement(tag);
    if (text!==undefined) e.textContent=text;
    return e;
  }
  function action(fn) {
    return () => {
      set("status","");
      try { const p=fn(); if (p?.catch) return p.catch(report); } catch (e) { report(e); }
    };
  }
  function report(e) { set("status",e.message); }
  function button(parent,label,id,fn) {
    const b=element("button",label);
    b.id=id;
    b.onclick=action(fn);
    $(parent).append(b);
    return b;
  }
  function options(id,items) {
    $(id).replaceChildren(...items.map(([key,label])=>new Option(label,key)));
  }
  function rows(id,parts) {
    $(id).replaceChildren(...parts.map(([k,v])=>{
      const row=element("div");
      row.append(element("span",k),element("b",v));
      return row;
    }));
  }
  function save(name,bytes) {
    const a=element("a");
    a.href=URL.createObjectURL(new Blob([bytes],{type:"application/octet-stream"}));
    a.download=name;
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  }
  async function hash(bytes) {
    return P.hex(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)));
  }
  function show(n) {
    if ([1,3,4].includes(n) && !analysis && !compile()) { show(0); return; }
    page=n;
    pages.forEach((label,i)=>{
      $(label.toLowerCase()).hidden=i!==page;
      const b=$("open-"+label.toLowerCase());
      if (i===n) b.setAttribute("aria-current","page");
      else b.removeAttribute("aria-current");
    });
    set("title",pages[n]);
    set("term",lessons[n][0]);
    set("hint",lessons[n][1]);
    set("context",["Local session","Polyglot","Windows writer","Win64 writer / WebAssembly host","Binary inspection","Reproducibility"][n]);
    if (n===1) semantic();
    if (n===3) observe(cursor);
    if (n===4) targets();
    if (document.activeElement!==document.body) $("title").focus({preventScroll:true});
  }
  pages.forEach((label,i)=>{
    const b=button("nav",label,"open-"+label.toLowerCase(),()=>show(i));
    const number=element("span","0"+(i+1));
    number.setAttribute("aria-hidden","true");
    b.prepend(number);
  });
  const calima = ()=>$("language").value==="Calima";
  function invalidate() {
    analysis=tessera=products=null;
    events=[];cursor=0;
    const n=$("source").value.split("\n").length;
    set("lines",n+" lines");
    set("gutter",Array.from({length:n},(_,i)=>i+1).join("\n"));
    $("gutter").scrollTop=$("source").scrollTop;
    set("argsLabel",calima()?"Arguments / decimal":"Input / hexadecimal bytes");
    set("result","Ready");set("details","Compile or run the current source.");set("stats","");
  }
  function compile() {
    invalidate();
    try {
      const a=P.analyze($("language").value.toLowerCase(),$("source").value);
      if (a.error) throw Error((a.error.line ? "Line "+a.error.line+", column "+a.error.column+"\n" : "")+a.error.message);
      const t=calima()?a.inner:a;
      if (t.refusal) throw Error(Explain.render("Tessera",t.refusal));
      if (!t.js.ok || !t.native.ok || !t.wasm.ok || !t.identical)
        throw Error(t.disagree || t.js.message || t.native.problem || t.wasm.problem || "Compiler outputs disagree.");
      analysis=a;tessera=t;
      set("result","Built");
      set("details","The Tessera compiler and JS target emitted identical WebAssembly.");
      rows("stats",[["WebAssembly",t.wasm.bytes.length+" B"],["Windows x64",t.native.bytes.length+" B"]]);
      return true;
    } catch(e) { set("result","Refused");set("details",e.message);return false; }
  }
  function run() {
    if (!analysis && !compile()) return;
    set("result","Stopped");
    try {
      const r=calima()?P.runCalima(analysis,P.parseArguments($("args").value)):P.run(tessera,P.parseHex($("args").value));
      if (!r.ran) throw Error(r.message);
      set("result",r.halt?"Halt "+r.halt:r.value ?? (r.output.length?P.hex(r.output.slice(0,20)):"OK"));
      set("details",(r.halt?r.meaning:(r.bytes?"Output bytes":r.type || "Hex output"))+
        (r.evaluator?(r.evaluator.agrees?" / Evaluator agrees":" / Evaluator mismatch"):"")+
        (r.output.length?"\n"+P.hex(r.output.slice(0,48))+(r.output.length>48?" ...":""):""));
      rows("stats",[["Halt",r.halt],["Fuel used",r.used],["Output",r.output.length+" B"],["WebAssembly",tessera.wasm.bytes.length+" B"]]);
    } catch(e) { set("details",e.message); }
  }
  const samples = [[4,"Double a number"],[0,"Sum a sequence"],[2,"Signed branch"],[5,"Exact division"],[7,"Nested loops"],[8,"Strict binding"]];
  options("sample",[...samples,["loops","Tessera byte loops"]]);
  function loadSample() {
    if ($("sample").value==="loops") {
      $("language").value="Tessera";$("source").value=kit.loops;$("args").value="01 02 03 00";
      invalidate();run();return;
    }
    const s=G.SAMPLES[$("sample").value];
    $("language").value="Calima";$("source").value=s.src;$("args").value=s.input.join(" ");
    invalidate();run();
  }
  function semantic() {
    set("lowered",tessera.text);
    ["canonical","identity","projected","projectionName"].forEach(id=>set(id,""));
    try {
      if (!calima()) throw Error("A standalone Tessera module has no inferred checked-integer identity.");
      const model=G.parse($("source").value,"Calima");
      const lang=$("projection").value;
      const text=G.project(model,lang);
      const valid=G.editableFor(model).includes(lang) && G.canonical(G.parse(text,lang))===G.canonical(model);
      set("meaning",valid?lang+" reparses to the same checked-integer model.":"This projection is for inspection only.");
      set("identity",G.id(model));
      set("canonical",JSON.stringify(JSON.parse(G.canonical(model)),null,2));
      set("projectionName",lang);
      set("projected",text);
    } catch(e) { set("meaning","Outside the shared scalar profile. "+e.message); }
  }
  options("projection",G.VIEWS.map(v=>[v,v]));
  $("projection").value="Go";
  const source=PG_DATA.compilerSource;
  const defs=[...source.matchAll(/^ \(fn (\w+) /gm)];
  const graph=new Map(defs.map(([_,name],i)=>{
    const code=source.slice(defs[i].index,defs[i+1]?.index).trim();
    const calls=[...new Set([...code.replace(/;[^\n]*/g,"").matchAll(/\(call (\w+)/g)].map(m=>m[1]))];
    return [name,{calls,code,line:source.slice(0,defs[i].index).split("\n").length}];
  }));
  options("function",[...graph.keys()].sort().map(n=>[n,n]));
  set("fnCount",graph.size+" functions");
  function inspectFn(name) {
    $("function").value=name;
    const f=graph.get(name);
    if (!f) throw Error("Unknown compiler function");
    set("fnCode",f.code);$("fnCode").scrollTop=0;
    set("fnLine",name+" / line "+f.line);
    set("concept",phases.find(p=>p[0]===name)?.[2]||"Select a related function to inspect its definition.");
    const parents=[...graph.keys()].filter(k=>graph.get(k).calls.includes(name));
    for (const [key,list] of [["parents",parents],["calls",f.calls]]) {
      set(key,list.length?"":"None");
      list.forEach(n=>button(key,n,key+"-"+n,()=>inspectFn(n)));
    }
    for (const [fn] of phases) $("flow-"+fn).classList.toggle("active",fn===name);
  }
  function flow(id,current) {
    set(id,"");
    for(const [name,label] of phases) {
      if ($(id).children.length) {
        const next=element("span","\u2192");
        next.setAttribute("aria-hidden","true");
        $(id).append(next);
      }
      const b=button(id,label,id+"-"+name,()=>{show(2);inspectFn(name);});
      b.title="Inspect "+name+" in Atlas";
      b.classList.toggle("active",current===name);
    }
  }
  flow("route");flow("flow");inspectFn("main");
  function writer(src) {
    return {target:Sh2WasmF64,compiled:Sh2WasmF64.compile(Bootstrap.raisedHeader(src))};
  }
  function generate(engine,bytes) {
    const r=Bootstrap.compileWith(engine,bytes);
    if (r.halt) throw Error("Writer halted with code "+r.halt+" at byte "+r.offset);
    return r.output;
  }
  function observe(index) {
    if (!events[index]) {
      observer ||= writer(instrument(source,kit.fragment));
      const input=request(tessera.text,index+1);
      const event=eventOf(generate(observer,input),index+1,tessera.text);
      if (event.phase==="pe_header" && event.size!==tessera.native.bytes.length)
        throw Error("Observed size disagrees with the compiled Windows product.");
      events.push(event);
    }
    cursor=index;
    const e=events[cursor];
    const [,label,description]=phases.find(p=>p[0]===e.phase);
    flow("trail",e.phase);
    set("stage","Step "+e.step+" / "+label);
    set("explain",description+" Each new step runs the writer from the beginning to this point.");
    rows("values",[["Nodes",e.nodes],["Functions",e.functions],["Cells",e.cells],["Relocations",e.relocations],["Bytes",e.size]]);
    $("back").disabled=index===0;$("step").disabled=e.phase==="pe_header";
    set("location","Line "+e.line+", column "+e.column);
    const lines=tessera.text.split("\n");
    set("observed","");
    for (let k=Math.max(0,e.line-4);k<Math.min(lines.length,e.line+5);k++) {
      const line=element(k===e.line-1?"mark":"div",(k+1)+"  "+lines[k]);
      $("observed").append(line);
    }
  }
  const platforms=[["win64","Windows x64"],["linux","Linux x64"],["wasm","WebAssembly"]];
  options("target",platforms);
  function targets() {
    if (!products) {
      set("products","");set("hex","");set("digest","");set("map","");
      linux ||= writer(kit.linux);
      products={win64:tessera.native.bytes,wasm:tessera.wasm.bytes,linux:generate(linux,tessera.bytes)};
      for (const [key,label] of platforms) {
        const card=element("article");
        card.append(element("h2",label),element("strong",products[key].length+" B"),element("code",P.hex(products[key].slice(0,8))));
        $("products").append(card);
      }
      $("offset").value=0;
    }
    inspectBytes();
  }
  function inspectBytes() {
    const key=$("target").value;
    const bytes=products[key];
    $("offset").max=bytes.length-1;
    const i=Math.floor(Math.min(Math.max(0,Number($("offset").value)),bytes.length-1));
    $("offset").value=i;
    const hex=[];
    for(let p=i;p<Math.min(i+160,bytes.length);p+=16) {
      const chunk=bytes.slice(p,p+16);
      hex.push(p.toString(16).padStart(6,"0")+"   "+P.hex(chunk).match(/../g).join(" ").padEnd(47)+"   "+P.printable(chunk));
    }
    set("hex",hex.join("\n"));
    const map=key!=="linux" && P.inspect(tessera,key);
    set("map",map?.ok?P.regionAt(map.index,map.entries,i).text:"Source mapping is unavailable for this view.");
    set("digest","Computing SHA-256...");
    hash(bytes).then(h=>{if (products?.[$("target").value]===bytes) set("digest","SHA-256 "+h);}).catch(report);
  }
  async function rebuild() {
    $("rebuild").disabled=true;
    set("proof","Rebuilding...");
    try {
      await new Promise(done=>setTimeout(done,20));
      set("proof","");
      for (const [key,src] of [["win64",source],["linux",kit.linux]]) {
        const engine=key==="win64"?P.realCompiler():(linux ||= writer(src));
        const bytes=generate(engine,encode(src));
        const digest=await hash(bytes);
        const ref=kit.refs[key];
        const match=digest===ref.product && await hash(encode(src))===ref.source && bytes.length===ref.size;
        const div=element("div");
        div.append(element("b",key+" / "+bytes.length+" bytes / "+(match?"Match":"Mismatch")),element("code",digest));
        $("proof").append(div);
      }
    } finally { $("rebuild").disabled=false; }
  }
  set("revision","SRC "+kit.refs.win64.source.slice(0,9));
  set("observerHash","Instrumented writer SHA-256 "+kit.observer);
  $("source").oninput=invalidate;
  $("source").onscroll=()=>{$("gutter").scrollTop=$("source").scrollTop;};
  $("args").oninput=()=>{set("result","Ready");set("details","Run to evaluate the edited input.");set("stats","");};
  $("language").onchange=invalidate;
  $("sample").onchange=action(loadSample);
  $("projection").onchange=action(semantic);
  $("function").onchange=action(()=>inspectFn($("function").value));
  $("target").onchange=action(()=>{$("offset").value=0;inspectBytes();});
  $("offset").onchange=action(inspectBytes);
  const commands={run,compile,rebuild,follow:()=>show(3),back:()=>observe(cursor-1),step:()=>observe(cursor+1),
    restart:()=>{events=[];observe(0);},lesson:()=>show((page+1)%pages.length),
    saveEvent:async()=>{
      const event=events[cursor],input=await hash(tessera.bytes);
      save("compiler-step.json",JSON.stringify({...event,observer:kit.observer,input},null,2));
    },
    download:()=>save("program"+({win64:".exe",linux:"",wasm:".wasm"})[$("target").value],products[$("target").value]),
    appearance:()=>document.querySelector("dialog").showModal(),close:()=>document.querySelector("dialog").close()};
  for (const [id,fn] of Object.entries(commands)) $(id).onclick=action(fn);
  const standard={version:1,name:"Estuary",mode:"system",iconDp:44,
    light:{surface:"#F3F5F6",card:"#FFFFFF",text:"#162834",secondary:"#495E6D",accent:"#09685E",onAccent:"#FFFFFF"},
    dark:{surface:"#10191F",card:"#18262F",text:"#EEF6FA",secondary:"#ADC2CD",accent:"#73DCC6",onAccent:"#092522"}};
  const media=matchMedia("(prefers-color-scheme: dark)");
  let skin=standard;
  function applySkin(s) {
    const dark=s.mode==="dark" || (s.mode==="system" && media.matches);
    const style=document.documentElement.style;
    for(const [k,v] of Object.entries(dark?s.dark:s.light)) style.setProperty("--"+k,v);
    style.colorScheme=dark?"dark":"light";
    style.setProperty("--size",s.iconDp+"px");
    $("mode").value=s.mode;
    set("skinName",s.name);
    skin=s;
    try { localStorage.setItem("mosaic.explorer.v1",JSON.stringify(s)); } catch {}
  }
  function readSkin(text) {
    const fail=()=>{throw Error("Invalid Mosaic skin v1. Check fields, file size and color contrast.");};
    if (encode(text).length>4096) fail();
    const s=JSON.parse(text);
    const fields=(v,model)=>v && Object.keys(v).sort().join("|")===Object.keys(model).sort().join("|");
    if (!fields(s,standard) || s.version!==1 || typeof s.name!=="string" || !/^[a-z0-9][a-z0-9 ._-]{0,31}$/i.test(s.name)
        || !["system","dark","light"].includes(s.mode) || ![40,44,48].includes(s.iconDp)
        || (text.match(/"\s*:/g)||[]).length!==18) fail();
    for (const c of [s.light,s.dark]) {
      if (!fields(c,standard.light)) fail();
      const lum={};
      for (const [k,v] of Object.entries(c)) {
        if (typeof v!=="string" || !/^#[0-9a-f]{6}$/i.test(v)) fail();
        lum[k]=v.slice(1).match(/../g).reduce((n,h,i)=>{
          const x=parseInt(h,16)/255;
          return n+[.2126,.7152,.0722][i]*(x<=.04045?x/12.92:((x+.055)/1.055)**2.4);
        },.05);
      }
      const check=(a,b)=>{if(Math.max(a,b)/Math.min(a,b)<4.5) fail();};
      for(const k of ["text","secondary","accent"]) for(const base of ["surface","card"]) check(lum[k],lum[base]);
      check(lum.accent,lum.onAccent);
    }
    return s;
  }
  $("mode").onchange=()=>applySkin({...skin,mode:$("mode").value});
  $("resetSkin").onclick=()=>applySkin(standard);
  $("skin").onchange=async()=>{
    const file=$("skin").files[0];
    if (!file) return;
    try {
      if (file.size>4096) throw Error("Skins must fit in 4 KiB.");
      applySkin(readSkin(await file.text()));
    } catch(e) {set("skinName",skin.name+" retained. "+e.message);}
    $("skin").value="";
  };
  media.onchange=()=>applySkin(skin);
  try { applySkin(readSkin(localStorage.getItem("mosaic.explorer.v1")||"")); } catch {applySkin(standard);}
  show(0);
  action(loadSample)();
})();
