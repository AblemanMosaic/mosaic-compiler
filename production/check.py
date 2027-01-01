"""Local native recovery test. No network, repository edits or product selection."""
import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from project import *
import gzip,struct,shutil
from capture import flatten,capture

def form(exe,model,values):
    tables={k:list(flatten(v)) if '.' in k else v for k,v in values.items()}
    for p,(slots,body,want) in model.items():
        packet=bytearray(b'C'+struct.pack('<BH',int(not p.endswith('.hlir')),len(slots)))
        payload=bytearray()
        for k,i,*mode in slots:
            v=tables[k][i]
            if mode:v=v[0 if mode[0]=='form' else 3]
            v=v.encode()
            packet.extend(struct.pack('<H',len(v))+v)
        code=bytes.fromhex(body)
        j=0
        while j<len(code):
            tag=code[j];payload.append(tag);j+=1
            if tag<2:continue
            num=struct.unpack_from('<H',code,j)[0]
            end=j+2+(num if tag<4 else 0)
            payload.extend(code[j:end]);j=end
            if tag==5:
                k,i,_=slots[num]
                payload.extend(struct.pack('<HH',*map(int,values[k][i][1:3])))
        packet.extend(payload)
        data=run(exe,packet)
        assert want is None or sha(data)==want,p
        yield p,data

def digest(obj):
    return sha(json.dumps(obj,sort_keys=True,separators=(',',':')).encode())

def replay(pair,reader,frames):
    output={};proof={}
    for name,(packet,want) in frames.items():
        wire=run(pair[0],packet)
        assert sha(wire)==want
        reply=run(pair[1],wire)
        output[name]=json.loads(run(reader,wire+reply))
        proof[name]=(sha(packet),sha(reply))
    malformed=run(reader,wire+reply[:-1],check=False)
    assert malformed.returncode and not malformed.stdout
    return output,proof

def cli(base,cc,files):
    shutil.copytree(ROOT/'native',base/'native',ignore=shutil.ignore_patterns('*.hlir','mosaic.*','*.exe'))
    for p,data in files.items():
        f=base/p
        f.parent.mkdir(parents=True,exist_ok=True)
        f.write_bytes(data)
    src=ROOT/'calima/examples/gcd.calima'
    dst=base/'gcd.wasm'
    cmd=(['pwsh.exe','-NoProfile','-NonInteractive','-File',base/'native/mosaic.ps1','build',src,'-Output',dst,'-Target','wasm'] if WIN else
         ['bash',base/'native/mosaic.sh','build',src,'-o',dst,'--target','wasm'])
    r=subprocess.run(cmd,env=dict(os.environ,MOSAIC_NATIVE_COMPILER=str(cc)),cwd=base,capture_output=True,timeout=90,creationflags=0x08000000 if WIN else 0)
    assert r.returncode==0,(r.stdout[-300:],r.stderr[:600])
    h=sha(dst.read_bytes())
    assert h=='e34b300dfbc38cc480907e2207f739cbbcb40112069a98e19b06fde375475b56',h
    return h

def controls(e,pair,reader,former,law,vals,model,files,cc,products):
    observations={}
    for k,p,group,field,v in [
        ('core.mov',SOURCE,'x64','move',138),
        ('core.wvt',SOURCE,'wasm','i64',127),
        ('calima.arithmetic_precedence','native/calima_pilot.hlir','calima','arithmetic',[[3,3,18],[1]]),
        ('loader','native/body_projector.hlir','loader','image_bytes',1572800),
        ('cli','native/mosaic.sh','cli','modes',['compile','check','run','inspect','explain']),
        ('former','production/former.hlir','former','symbol_limit',4095)]:
        trial=copy.deepcopy(law)
        trial[group][field]=v
        change,_=project(e,pair,trial,reader,only={k})
        assert change[k]!=vals[k]
        plan=copy.deepcopy(model[p]);plan[2]=None
        altered=next(form(former,{p:plan},dict(vals,**change)))[1]
        assert altered!=files[p]
        if p.endswith('.hlir'):
            product=sha(run(cc,altered))
            assert product!=products[p]
            observations[k]=product
        else:
            assert b'compile|check|run' in altered
            observations[k]=sha(altered)
        assert next(form(former,{p:model[p]},vals))[1]==files[p]
    return digest(observations)

def check(tmp,port,seed,dest=None):
    model=json.loads(gzip.decompress((D/'model.gz').read_bytes()))
    law=json.loads((D/'laws.json').read_bytes())
    raw=seed.read_bytes()
    assert sha(raw)==PRODUCT[HOST]
    cc=install(tmp,'seed',raw)
    src=(D/'former.hlir').read_bytes()
    assert sha(src)==model['production/former.hlir'][2]
    former=install(tmp,'former',run(cc,src))
    reader_source=(D/'reader.hlir').read_bytes()
    assert sha(reader_source)==model['production/reader.hlir'][2]
    reader=install(tmp,'reader',run(cc,reader_source))
    state={}
    engines=list(load(port))
    packets={}
    for i in range(2):
        base=tmp/str(i)
        base.mkdir()
        same=None
        frames={}
        for name,e,dec,vm in engines:
            pair=build(base,cc,name,dec,vm,port)
            if i:
                vals,proof=replay(pair,reader,packets[name])
            else:
                packets[name]={}
                vals,proof=project(e,pair,law,reader,packets[name])
            assert vals['vm']==['64','8']
            if same is not None:assert same==vals
            same=vals
            frames[name]=[sha(x.read_bytes()) for x in pair]+[digest(proof)]
            print(i,name,len(vals),flush=True)
        files=dict(form(former,model,vals))
        for p,data in files.items():
            if not p.startswith('production/'):
                assert data==(ROOT/p).read_bytes(),p
        products={p:sha(run(cc,data)) for p,data in files.items() if p.endswith('.hlir')}
        rebuilt=run(cc,files[SOURCE])
        assert rebuilt==raw
        cc=install(base,'compiler',rebuilt)
        new=run(cc,files['production/former.hlir'])
        assert new==former.read_bytes()
        former=install(base,'former',new)
        new_reader=run(cc,files['production/reader.hlir'])
        assert new_reader==reader.read_bytes()
        reader=install(base,'reader',new_reader)
        if not i:
            plans={name+kind+'.hlir':capture(name+kind+'.hlir',vals,b)
                   for name,e,d,v in engines for kind,b in [('decoder',d),('vm',v)]}
        before={(name,kind):sha(b) for name,e,d,v in engines for kind,b in [('decoder',d),('vm',v)]}
        regenerated=dict(form(former,plans,vals))
        assert all(sha(regenerated[n+k+'.hlir'])==h for (n,k),h in before.items())
        engines=[(name,e,regenerated[name+'decoder.hlir'],regenerated[name+'vm.hlir']) for name,e,_,_ in engines]
        result=dict(compiler=sha(rebuilt),former=sha(new),machines=frames,values=digest(vals),sources=digest({p:sha(b) for p,b in files.items()}),products=digest(products))
        result['reader']=sha(new_reader)
        if i:assert result==state
        state=result
    for bad in (b'C\0\0\0\1',b'C\0\0\0\0',b'C\0\0\0\0\4\0\0\1',b'C\1\0\0\0',b'C\0\0\0\2\3\0x',
                b'C\0\1\0\3\0add\0\5\0\0\2\0\2\0\1'):
        r=run(former,bad,check=False)
        assert r.returncode and not r.stdout
    state['controls']=controls(e,pair,reader,former,law,vals,model,files,cc,products)
    trial=copy.deepcopy(law)
    trial['space'][2]=12
    recipes,env=lower(trial)
    k='core.space'
    changed,_,_=evaluate(e,pair,recipes[k],{x:y for x,y in env.items() if x.startswith('space')},reader)
    mod=copy.deepcopy(model[SOURCE])
    mod[2]=None
    test=dict(vals);test[k]=changed
    altered=next(form(former,{SOURCE:mod},test))[1]
    state['trial']=sha(run(cc,altered))
    assert state['trial']==('b417e0704feba2e8436161c9a3eeec24f69b7293fc319aaaba1e86cea55311de' if WIN else '1dae7a8bd1817bee0ae67e15ea4fa7d403f1611154b1b10437d420082e966a1d'),state['trial']
    assert run(cc,next(form(former,{SOURCE:model[SOURCE]},vals))[1])==raw
    state['gcd']=cli(tmp,cc,files)
    if dest is not None:
        dest.mkdir()
        for p,b in files.items():
            target=(dest/p).resolve()
            assert dest.resolve() in target.parents
            target.parent.mkdir(exist_ok=True,parents=True)
            target.write_bytes(b)
        install(dest,'mosaic-compiler-'+HOST,cc.read_bytes())
    return state

if __name__=='__main__':
    with tempfile.TemporaryDirectory() as folder:
        assert len(sys.argv) in (3,4)
        state=check(Path(folder),Path(sys.argv[1]).resolve(),Path(sys.argv[2]),Path(sys.argv[3]) if len(sys.argv)==4 else None)
        (ROOT/'build').mkdir(exist_ok=True)
        (ROOT/'build'/('recovery-'+HOST+'.json')).write_text(json.dumps(state,indent=2))
        print(HOST,digest(state))
