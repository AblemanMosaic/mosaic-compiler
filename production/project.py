"""Drive the native packed recipes and compare both instruction editions."""
from edge import *
from rules import lower
import tempfile

def project(edition,pair,law,reader=None,store=None,only=None):
    recipes,env=lower(law)
    output={}
    frames={}
    for name,recipe in recipes.items():
        if only is not None and name not in only:continue
        keys=set()
        def collect(node):
            if not isinstance(node,list):return
            if node[0]=='var':keys.add(node[1])
            for child in node[1:]:collect(child)
        collect(recipe)
        records=[]
        value,frame,reply=evaluate(edition,pair,recipe,{k:env[k] for k in sorted(keys)},reader,records)
        if store is not None:store[name]=records[0]
        output[name]=value
        frames[name]=(sha(frame),sha(reply))
    return output,frames

def build(folder,seed,name,dec,vm,port):
    pair=[]
    for kind,src in [('decoder',dec),('vm',vm)]:
        data=run(seed,src)
        if WIN:
            pins={
                "original.decoder": "52dc7d722e41c38856936aa9d8003d7f49d81ab42928f579cc7713c2e3ab7802",
                "original.vm": "e9a318559ed6f22982864905e5934e0d2feb33b538757b0a5052ac86e6cffc3c",
                "alternate.decoder": "d2cb6b835182ed4dababe6ab0b8ae1c7eab097de64f095bd5d9b8831277ec701",
                "alternate.vm": "f4c9ef35e7c49d319089b6fd5d0a084bd35d9596e13ef7461734b9c97bdb9ee1"
            }
            assert sha(data)==pins[name+'.'+kind]
        else:
            pins={'original.decoder':'5651648ce79db8040f033a3541e093738d1aa2c242fddae5bc40358f285e2f62',
                  'original.vm':'aa011da166c1a2189faebe5ca1f23a1d38c382039c92cead22eef2fa3fe5ec86',
                  'alternate.decoder':'cee4f6eeff419b2b62ef6d4023c2298e820dbab394617dca623e3211989d5d50',
                  'alternate.vm':'a40a2e864660e5deb351cc5442aa4fbc2e269d6241a557c455f89737eca9ad74'}
            assert sha(data)==pins[name+'.'+kind]
        pair.append(install(folder,name+'.'+kind,data))
    return pair

if __name__=='__main__':
    port=Path(sys.argv[1])
    seed=Path(sys.argv[2]).resolve()
    assert sha(seed.read_bytes())==PRODUCT[HOST]
    law=json.loads((D/'laws.json').read_bytes())
    with tempfile.TemporaryDirectory() as folder:
        last=None
        for name,e,dec,vm in load(port):
            pair=build(Path(folder),seed,name,dec,vm,port)
            out,frames=project(e,pair,law)
            if last is not None:assert out==last
            last=out
            print(name,len(out),sha(json.dumps(out).encode()),flush=True)
        (ROOT/'build').mkdir(exist_ok=True)
        (ROOT/'build/projection.json').write_text(json.dumps(out))
