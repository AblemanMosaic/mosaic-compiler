//   node jni-probe.mjs LIBRARY OUT normal|short|tiny
// Fabricate the two JNI table methods needed for direct buffers. Embed the
// entire unmodified reference at a different base in a disposable CPU driver.
import {image} from './arm64-image.mjs'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const {b,labels,meta,sizes}=image()
const target=fs.readFileSync(process.argv[2])
const base=32768,stub=17408
const file=Buffer.concat([b,Buffer.alloc(base-b.length),target])
const w=(p,v)=>file.writeUInt32LE(v>>>0,p)
target.copy(file,meta,meta,meta+40)
for(const off of sizes)w(off,file.length-16384)
let calls=0
for(let p=labels.run;p<labels.write;p+=4)if(file.readUInt32LE(p)>>>26===37){
 w(p,0x94000000+(stub-p)/4);calls++
}
assert.equal(calls,1)
let at=stub
const op=v=>{w(at,v);at+=4}
const addr=(r,off)=>op(0x910003e0+off*1024+r)
const store=(r,off)=>op(0xf90003e0+off*128+r)
const adr=(r,dest)=>op(0x10000000+((dest-at)/4)*32+r)
op(0xa9bf7bfd); op(0xd12003ff)
store(0,8);store(1,16);store(2,24);store(3,32)
addr(9,64);store(9,0)
adr(9,stub+256);store(9,64+230*8)
adr(9,stub+264);store(9,64+231*8)
addr(0,0);addr(2,8);op(0xaa0103e3);addr(4,24)
if(process.argv[4]==='short')op(0x91000463)
if(process.argv[4]==='tiny')store(31,32)
const entry=Number(target.readBigUInt64LE(824))
assert.equal(entry,labels.jni)
op(0x94000000+(base+entry-at)/4)
op(0x912003ff);op(0xa8c17bfd);op(0xd65f03c0)
at=stub+256;op(0xf9400020);op(0xd65f03c0);op(0xf9400420);op(0xd65f03c0)
assert(file.subarray(base).equals(target))
fs.writeFileSync(process.argv[3],file,{mode:0o700})
