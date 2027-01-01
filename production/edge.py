"""Offline custody and MoMeCom recipe adapter. No JavaScript or WebAssembly seed."""
import copy, hashlib, importlib.util, json, os, subprocess, sys, types
from pathlib import Path

if not __debug__:
    raise RuntimeError('verification requires assertions')
D = Path(__file__).resolve().parent
ROOT = D.parent
WIN = os.name=='nt'
HOST = 'win64' if WIN else 'linux'
EXT = '.exe' if WIN else ''
SOURCE = 'source/'+('win64-' if WIN else '')+'growable-compiler-v1.hlir'
PRODUCT = {'win64':'cfb5e6558c8dc3e379d88806bfb09846206cfda9bb010a835e703175f06db8cf',
           'linux':'f8c75e0a452455ee6a98fb98cb825bed4d20e849ec08d04edae029476b5d09e6'}
def sha(data):
    return hashlib.sha256(data).hexdigest()
def run(exe, data, *, check=True):
    p = subprocess.run([str(exe)],input=data,capture_output=True,timeout=90,
        creationflags=0x08000000 if WIN else 0)
    if check and (p.returncode or p.stderr or not p.stdout):
        raise ValueError((exe.name,p.returncode,p.stderr[:90]))
    return p.stdout if check else p
def install(folder,name,data):
    file=folder/(name+EXT)
    file.write_bytes(data)
    file.chmod(0o700)
    return file

MACHINES={
    "original.decoder": "c91d860677f2d3cf7f46827c73010bc9080099902c3575248d79c8353e13cd65",
    "original.vm.depth64": "6a3598efa6b981310e5794b41b53a23159686fdae191d4a087f48602a9e7eae8",
    "alternate.decoder": "0ae869921b9373844cfa5d977a60ca24202076b698e66db1e7c1b429d6846efa",
    "alternate.vm.depth64": "1e24d1b239ef41b86eb753a91c8945a132dabe8944456d33ee3d286cf31d9e2e"
}

def load(port):
    rt=port/'runtime'
    for path,pin in {
      'b/seed/seed.py':'bedd3716d1912bad86be35a74af8fcee1cfd9e3dd41cead44fec95d2fd078e37',
      'b/seed/generated-rewrite-validator-v1.json':'d933215c9775613f7ffb528a65932877371569f9c42746b649ee1f6f685e7555',
      'b/seed/native-rewrite-vm-v2.json':'457a16de556bad5ec57e12cf43a00a9b163f356d8337ec6dd39d636a76396237',
      'b/seed/vm-constitution-v1.json':'9dc85f65b1a8315de2c2a4bb603db7bc3c4b44846cc194331d79c7ee1694c015',
      'b2/work/generate.py':'cd7f5ea3e4c61a5b0a49be87b79344d27165deb118c2870d6c8954cf71950ca2',
      'b/b3.py':'401c6bf936ca4d084bda551ee1d2403a90fe5017a027a1a3eef06cfc405e286f',
      'b/bit_oracle.py':'4283c0d01cd9dec4d9dd6e784498b457767120b28f22661e557a66d8456a5229',
      'b/frontier.py':'5330e9a67bba08a023ce41f10e15fc1fda3eaa0fd1c13a7c357da1488a850e4b',
      'b4/work/lowering.py':'3c09f2786952ff9f00dcdbfbdc494dc73c79863aaf1091e8442b96c6c6579bdc',
      'b4/work/lowering-law.json':'a2226d577a6e2649a4098df24a3ecb053bcf9561055affc5d4afe2c8c2dd7e66'
    }.items():
        assert sha((rt/path).read_bytes())==pin,path
    sys.path[:0]=[str(rt/'b'),str(rt/'b4/work')]
    from frontier import Edition
    spec=importlib.util.spec_from_file_location('decoder_generator',rt/'b2/work/generate.py')
    generator=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(generator)
    original=Edition()
    alt=copy.deepcopy(original.spec)
    ops=alt['ops']
    i,j=ops.index('load_const'),ops.index('load_var')
    ops[i],ops[j]=ops[j],ops[i]
    for name,e in [('original',original),('alternate',Edition(alt))]:
        if name=='original':
            vm=e.seed.render(e.tree,e.model['lexical_gaps'])
            mark=b'(output 524288)'
            addition=b' (depth 64)'
        else:
            vm=(' '.join(e.seed.token_stream(e.tree))+'\n').encode()
            mark=b'( output 524288 )'
            addition=b' ( depth 64 )'
        assert vm.count(mark)==1
        vm=vm.replace(mark,mark+addition)
        decoder=generator.generate(e)
        for k,b in [('vm.depth64',vm),('decoder',decoder)]:
            assert sha(b)==MACHINES[name+'.'+k],(name,k)
        yield name,e,decoder,vm

def evaluate(e,pair,recipe,env,reader=None,store=None):
    from frontier import result
    from lowering import Plans,PlanLower
    from bit_oracle import oracle
    wire=PlanLower(e,env,Plans(e)).build(recipe,0)
    frame,_=e.pack(wire)
    assert frame==oracle(wire,e.ops,e.identity)
    decoded=run(pair[0],frame)
    assert decoded==wire
    if store is not None:store.append((frame,sha(wire)))
    reply=run(pair[1],decoded)
    value=result(wire,reply,e)['value']
    if reader:
        native=json.loads(run(reader,wire+reply))
        assert native==value
        return native,frame,reply
    return value,frame,reply

if __name__=='__main__':
    for name,e,dec,vm in load(Path(sys.argv[1])):
        print(name,sha(dec),sha(vm))
