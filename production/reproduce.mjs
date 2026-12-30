// Build the host seed from public sources, then run the native recovery test.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {wasmCompiler,bootstrapHeader,compileWith,sha256} from '../tools/bootstrap.mjs'
const root=fileURLToPath(new URL('../',import.meta.url))
const win=process.platform==='win32'
assert(process.arch==='x64' && (win || process.platform==='linux'))
const host=win?'win64':'linux'
const source='source/'+(win?'win64-':'')+'growable-compiler-v1.hlir'
const sdk=path.resolve(process.argv[2] || path.join(root,'../mosaic-meta-compiler'))
const expected=JSON.parse(fs.readFileSync(root+'production/evidence.json'))
for(const [name,pin] of Object.entries(expected.inputs))
  assert.equal(sha256(fs.readFileSync(root+'production/'+name)),pin,name)
const python=win?'python':'python3'
const run=args=>execFileSync(python,['-I','-B',...args],{cwd:root,stdio:'inherit',windowsHide:true})
const work=fs.mkdtempSync(path.join(os.tmpdir(),'mosaic-'))
try{
  const clean=path.join(work,'sdk')
  const sums=fs.readFileSync(path.join(sdk,'SHA256SUMS'))
  assert.equal(sha256(sums),'207ecb02428b66669a7c2d80ae3edddc5b3e10f34c6e28c2fa14768bb029b7f0')
  for(const row of sums.toString().trim().split('\n')){
    const [hash,name]=row.split('  ')
    const bytes=fs.readFileSync(path.join(sdk,name))
    assert.equal(sha256(bytes),hash,name)
    fs.mkdirSync(path.dirname(path.join(clean,name)),{recursive:true})
    fs.writeFileSync(path.join(clean,name),bytes)
  }
  const seed=path.join(work,win?'seed.exe':'seed')
  const result=compileWith(wasmCompiler(root,source,bootstrapHeader),fs.readFileSync(root+source))
  assert.equal(result.halt,0)
  assert.equal(sha256(result.output),expected[host].compiler)
  fs.writeFileSync(seed,result.output,{mode:0o700})
  run(['production/check.py',clean,seed])
  const observed=JSON.parse(fs.readFileSync(root+'build/recovery-'+host+'.json'))
  assert.deepEqual(observed,expected[host])
  console.log(host,'verified from source',observed.compiler)
}finally{
  fs.rmSync(work,{recursive:true,force:true})
}
