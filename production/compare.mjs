// Independent hosted reference only. The native path never imports this file.
import {wasmCompiler,bootstrapHeader,compileWith,sha256} from '../tools/bootstrap.mjs'
import fs from 'node:fs'
import {gunzipSync} from 'node:zlib'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
const root=fileURLToPath(new URL('../',import.meta.url))
const paths=Object.keys(JSON.parse(gunzipSync(fs.readFileSync(root+'production/model.gz')))).filter(p=>p.endsWith('.hlir')).sort()
assert.equal(paths.length,24)
const observed={}
for(const host of ['win64','linux']){
  const source='source/'+(host==='win64'?'win64-':'')+'growable-compiler-v1.hlir'
  const compiler=wasmCompiler(root,source,bootstrapHeader)
  const modules=wasmCompiler(root,source)
  const table={}
  for(const p of paths){
    const r=compileWith(p.startsWith('source/')?compiler:modules,fs.readFileSync(root+p))
    assert.equal(r.halt,0,p)
    table[p]=sha256(r.output)
  }
  const digest=sha256(JSON.stringify(table))
  console.log(host,table[source],digest)
  const native=JSON.parse(fs.readFileSync(root+'build/recovery-'+host+'.json'))
  observed[host]=native
  assert.equal(table[source],native.compiler)
  assert.equal(digest,native.products)
}
for(const key of ['values','sources','gcd'])assert.equal(observed.win64[key],observed.linux[key])
for(const edition of ['original','alternate']){
  assert.equal(observed.win64.machines[edition][2],observed.linux.machines[edition][2])
}
const inputs={}
for(const p of ['capture.py','check.py','edge.py','former.hlir','laws.json','model.gz','project.py','reader.hlir','rules.py']){
  inputs[p]=sha256(fs.readFileSync(root+'production/'+p))
}
const compact={inputs,...observed}
const record=JSON.stringify(compact,null,2)+'\n'
if(process.argv[2]==='--record')fs.writeFileSync(root+'production/evidence.json',record,{flag:'wx'})
else assert.deepEqual(compact,JSON.parse(fs.readFileSync(root+'production/evidence.json')))
