// Compare direct expression ranges against independent projections of each
// arithmetic subtree. The byte-map join also has to preserve the target ranges.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {calimaStage} from "../tools/calima-native-web.mjs";
import {mapOf} from "../tools/sourcemap.mjs";
import * as Calima from "../calima/calima.mjs";
import P from "../polyglot/profiles/core.cjs";
import {prng, randomProgram, write} from "../calima/generate.mjs";
import {expandedHaskell} from "./fixtures/haskell-branches.mjs";

const win = process.platform === "win32";
const languages = {Go:"go", Rust:"rs", C:"c", Python:"py", Haskell:"hs"};
const pilot = calimaStage("calima_pilot"), mapper = calimaStage("profile_origin");
const rng = prng(20270107);
const example = P.parse("function test(x: i32) -> i32:\n    require x > -1 and x <= 10\n"+
  "    effects none\n    var v: i32 = x * -2\n    if v != 0:\n"+
  "        return quotient(v, 2) + -x\n    else:\n        return remainder(x, 3) - x", "Calima");
let views = 0, expressions = 0, commands = 0;
function run(stage, input, label, halt=0) {
  const r = stage.run(Buffer.from(input));
  assert.equal(r.halt, halt, label);
  return Buffer.from(r.output).toString();
}
function expressionList(profile) {
  const out=[];
  function visit(e) {
    if (["int","var","add","sub","mul","div","mod","neg"].includes(e.k)) out.push(e);
    e.args?.forEach(visit);
  }
  function block(stmts) {
    for (const s of stmts) {
      visit(s.e);
      for (const child of [s.body,s.yes,s.no]) if (child) block(child);
    }
  }
  profile.requires.forEach(visit);
  profile.locals.forEach(v=>visit(v.e));
  block(profile.body);
  return out;
}
function spelling(profile, e, lang) {
  if (e.k==="int") return e.v;
  if (e.k==="var") return e.n;
  const one = {...profile, requires:[], locals:[], body:[{k:"return",e}]};
  const projected = P.project(one,lang);
  return lang==="Haskell" ? projected.split("\n").at(-1).trim()
    : projected.match(/\n    return (.+)/)[1].replace(/;$/,"");
}
function check(profile, index, selected=Object.keys(languages)) {
  const cal = P.project(profile,"Calima");
  const encoded = run(pilot,"\x03"+cal,"Calima "+index);
  const records = encoded.trimEnd().split("\n").slice(1).map(line=>{
    const [,p,s,e] = line.split(",").map(Number);
    const before=cal.slice(0,s), col=before.lastIndexOf("\n");
    return ["X"+before.split("\n").length,p-col,s-col,e-col].join("\t")+"\n";
  });
  const list=expressionList(profile);
  assert.equal(records.length,list.length,"expression count "+index);
  const fixture = {};
  for (const lang of selected) {
    const original=P.project(profile,lang);
    if (original.startsWith("-- Restricted:")) continue;
    const input=lang+"\n"+original+"\n\0"+cal+"\0SPANS\n"+records.join("");
    const label=lang+" profile "+index;
    const mapped=run(mapper,input,label);
    const direct=mapped.trimEnd().split("\n").filter(l=>l.startsWith("X"));
    assert.equal(direct.length,records.length,label);
    const src=original.split("\n");
    let last=0;
    const expected = direct.map((record,i)=>{
      const [,,row,point,start,end]=record.split("\t").map(Number);
      const text=src[row-1].slice(start-1,end-1);
      assert.equal(text,spelling(profile,list[i],lang),label+" operand "+i);
      assert.ok(point>=start && point<end,label+" anchor");
      if (!["int","var"].includes(list[i].k) && lang!=="Python")
        assert.ok(src[row-1].startsWith("mosaic_",point-1),label);
      assert.ok(row*4097+start>last,label+" occurrence order");
      last=row*4097+start;
      expressions++;
      return [row,point,row,start,row,end].join(",");
    });
    fixture[lang]={original,expected};
    views++;
  }
  return fixture;
}
const frame="Go\nx\0x\0SPANS\n", entry="X1\t1\t1\t2\n";
for (const invalid of ["X0\t1\t1\t2\n","X1\t0\t1\t2\n","X1\t2\t1\t2\n",
  "X1\t1\t1\t3\n",entry.trimEnd(),entry+entry]) run(mapper,frame+invalid,"invalid span",13);
assert.equal(run(mapper,frame+entry,"valid after refusal"),"1\t1\nX1\t1\t1\t1\t1\t2\n");
assert.equal(run(mapper,frame,"empty after valid"),"1\t1\n");
const stress=check(P.parse(expandedHaskell,"Haskell"),"expanded",["Haskell"]);
assert.equal(stress.Haskell.expected.length,139);
const examples=check(example,"nested");
for (const s of P.SAMPLES) check(P.parse(s.src,"Calima"),s.name);
for (let i=0;i<500;i++) check(P.parse(write(randomProgram(rng,{r001:true}),rng),"Calima"),i);
console.log("RESULT PASS",views,"profile views,",expressions,"expression ranges");
if (!process.argv.includes("--web")) {
  // All five views of this program must preserve the same target ranges.
  // Build each reference once, using the retained Calima and Hosted writers.
  const tessera=Calima.toTessera(Calima.parse(P.project(example,"Calima")));
  const reference=new Map();
  for (const target of ["wasm","win64","linux"]) {
    const map=await mapOf(tessera,target,"node",process.cwd(),true);
    assert.ok(map.entries?.length,target);
    reference.set(target,map.entries.map(e=>[e.kind,e.line,e.from,e.to]));
  }
  const dir=path.resolve("build/profile-spans",process.platform);
  fs.mkdirSync(dir,{recursive:true});
  function inspect(file,target,spans) {
    const args=win ? ["-NoProfile","-ExecutionPolicy","Bypass","-File","native/mosaic.ps1",
      "inspect",file,"-Target",target] : ["native/mosaic.sh","inspect",file,"--target",target];
    if (spans) args.push(win?"-Spans":"--spans");
    const r=spawnSync(win?"powershell.exe":"bash",args,{windowsHide:true,encoding:"utf8",timeout:120000});
    assert.equal(r.status,0,file+" "+target+" "+(r.error?.message||r.stderr));
    const [head,...rows]=r.stdout.trimEnd().split(/\r?\n/).map(l=>l.split("\t"));
    assert.equal(head.length,spans?10:6);
    assert.ok(rows.length && rows.every(r=>r.length===head.length));
    assert.deepEqual(rows.map(r=>[r[0],+r[1],+r.at(-2),+r.at(-1)]),
      reference.get(target),file+" "+target+" target ranges");
    commands++;
    return rows;
  }
  for (const [lang,ext] of Object.entries(languages)) {
    const {original,expected}=examples[lang];
    const file=path.join(dir,"nested test."+ext);
    fs.writeFileSync(file,original+"\n");
    for (const target of ["wasm","win64","linux"]) {
      const rows=inspect(file,target,true);
      const found=new Set();
      for (const r of rows) {
        const [, , , , start, , end]=r.map(Number);
        if (start) {
          assert.equal(r[0],"expression");
          assert.equal(start,end);
          found.add(r.slice(2,8).join(","));
        } else assert.deepEqual(r.slice(4,8),["0","0","0","0"]);
      }
      assert.deepEqual([...found].sort(),[...expected].sort(),lang+" "+target);
      if (target==="wasm") {
        const plain=inspect(file,target,false);
        assert.ok(plain.some(r=>r[2]==="0") && plain.some(r=>Number(r[2])>0));
      }
    }
    console.log("PASS",lang,"Inspect");
  }
  console.log("RESULT PASS",commands,"Native CLI maps on",process.platform);
}
