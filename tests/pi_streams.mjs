// Run from the repository root after bootstrap. No ARM assembler or linker.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync,readFileSync,chmodSync} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
const tmp=mkdtempSync(path.resolve('build','pi-streams-'));
const host=process.platform==='win32'?'win64':process.platform==='linux'&&process.arch==='x64'?'linux':null;
const qemu=process.env.MOSAIC_QEMU_AARCH64;
function run(exe,args,input){
 const result=spawnSync(exe,args,{input,timeout:60000});
 if(result.error)throw result.error;
 assert.equal(result.status,0,result.stderr.toString());
 return result.stdout;
}
function compile(name,target){
 const out=path.join(tmp,name+'-'+target+(target==='win64'?'.exe':''));
 run(process.execPath,['tools/mosaic.mjs','build','examples/pi/pi_'+name+'.hlir',
     '--engine','compare','--target',target,'-o',out]);
 chmodSync(out,0o755);
 return out;
}
try {
 const pixels=Buffer.alloc(5120),ref=Buffer.alloc(640);
 for(let i=0;i<pixels.length;i++)pixels[i]=(i*71+(i>>4)*13)&255;
 for(let i=0;i<320;i++){
  const p=i*16;
  ref.writeUInt16LE(((pixels[p+2]>>3)<<11)|((pixels[p+1]>>2)<<5)|(pixels[p]>>3),i*2);
 }
 for(const [name,input,expected] of [['display',pixels,ref],
     ['keys',Buffer.from('abcdefghMOSaiCOS'),Buffer.from('MOSaiCOS')]]){
  const file=compile(name,'arm64-linux');
  const elf=readFileSync(file);
  assert.equal(elf.readUInt16LE(18),183);
  if(host)assert.deepEqual(run(compile(name,host),[],input),expected);
  if(qemu)assert.deepEqual(run(qemu,[file],input),expected);
  console.log(name,createHash('sha256').update(elf).digest('hex'),host||'cross-only',qemu?'qemu-user':'no qemu-user');
 }
 const mod=new WebAssembly.Module(readFileSync(compile('display','wasm')));
 for(const size of [5120,5119]){
  const e=new WebAssembly.Instance(mod).exports;
  const bytes=new Uint8Array(e.memory.buffer);
  bytes.set(pixels);e.inputLength.value=BigInt(size);
  if(size===5120){
   assert.equal(e.run(),640n);
   assert.deepEqual(Buffer.from(bytes.slice(5120,5760)),ref);
  }else{
   assert.throws(()=>e.run(),WebAssembly.RuntimeError);
   assert.equal(e.halt.value,12);
  }
 }
 console.log('RESULT PASS pi_streams');
}finally{
 rmSync(tmp,{recursive:true,force:true});
}
