"""Import release syntax once. Lift the two SDK editions in memory during bootstrap."""
from edge import *
import re, gzip, struct, collections

def flatten(v):
    if isinstance(v,list):
        yield '('
        for x in v:yield from flatten(x)
        yield ')'
    else:yield v

lexer=re.compile(rb';[^\r\n]*|[ \t\r\n]+|"(?:\\.|[^"\\])*"|[()]|[^()"; \t\r\n]+')
stats=collections.Counter();hits=collections.Counter()
def capture(path,values,src=None):
    if src is None:src=(ROOT/path).read_bytes()
    host=not path.endswith('.hlir')
    slots={}
    buf=bytearray()
    def short(n):buf.extend(struct.pack('<H',n))
    def emit(t,b):
        for i in range(0,len(b),65535):
            s=b[i:i+65535]
            buf.append(t); short(len(s));buf.extend(s)
    def bind(k,i):
        buf.append(4);short(slots.setdefault((k,i),len(slots)))
    if host:
        key='loader' if path.endswith('.h') else 'cli'
        pos=0
        for m in re.finditer(rb"(?<![\w.-])(?:"+b'|'.join(v.encode() for v in values[key])+rb")(?![\w.-])",src):
            if key=='loader' and b'MOSAIC_MAX_BINDINGS' not in src[max(0,m.start()-30):m.start()]:continue
            emit(2,src[pos:m.start()]); bind(key,values[key].index(m[0].decode()));pos=m.end()
        emit(2,src[pos:])
    else:
        raw=lexer.findall(src)
        assert b''.join(raw)==src,path
        tokens=[x.decode() for x in raw if x.strip() and not x.startswith(b';')]
        depth=0; refs={}; parents=[]
        ops={row[0]:(k,i) for k,rows in values.items() if k.startswith('op') for i,row in enumerate(rows)}
        packed={values[k][i][3]:(k,i) for k,i in ops.values() if len(values[k][i][0])>1}
        for j,t in enumerate(tokens):
            if t=='(':
                depth+=1
                head=tokens[j+1]
                if not parents or parents[-1] not in ('record','locals','params'):
                    k,i=ops[head]
                    refs[j+1]=(k,i,'form')
                parents.append(head)
                if depth==2 and tokens[j+1]=='fn':
                    f=tokens[j+2]
                    stats[path]+=1
                    for group in (['core'] if path.startswith('source/') else ['projector','validator','maker','calima','python','u8','u64']):
                        k=group+'.'+f
                        if k not in values:continue
                        xs=list(flatten(values[k]))
                        if tokens[j:j+len(xs)]==xs:
                            refs.update({j+i:(k,i) for i in range(2,len(xs))})
                            hits[k]+=1
                            break
                    else:
                        if path.startswith('source/') and k in values:
                            raise ValueError((path,k,'does not match its law'))
            elif t==')':
                depth-=1;parents.pop()
            elif path.endswith('vm.hlir') and t==values['vm'][0] and tokens[j-1]=='depth':
                refs[j]=('vm',0)
            elif j not in refs and path.startswith('source/') and t in packed and tokens[j-1]=='u64':
                refs[j]=(*packed[t],'packed')
            elif j not in refs and path.startswith('native/body_') and t in values['loader'][:3]:refs[j]=('loader',values['loader'].index(t))
            elif path=='production/former.hlir' and t in values['former'] and (t!='256' or tokens[j-3]=='depthv'):refs[j]=('former',values['former'].index(t))
        assert not depth
        j=0
        for x in raw:
            if not x.strip() or x.startswith(b';'):emit(3,x);continue
            if x in (b'(',b')'):buf.append(int(x==b')'))
            elif j in refs:
                ref=refs[j]
                if len(ref)==2:bind(*ref)
                else:
                    k,i,mode=ref
                    if mode=='form':
                        buf.append(5);short(slots.setdefault((k,i,mode),len(slots)))
                    else:
                        buf.append(4);short(slots.setdefault((k,i,mode),len(slots)))
            else:emit(2,x)
            j+=1
    return [list(slots),buf.hex(),sha(src)]

if __name__=='__main__':
    stats=collections.Counter();hits=collections.Counter()
    vals=json.loads((ROOT/'build/projection.json').read_bytes())
    paths=sorted(p.relative_to(ROOT).as_posix() for folder in ('source','native','production') for p in (ROOT/folder).glob('*.hlir') if not p.name.startswith(('armv7-','riscv32-','riscv64-','xtensa-','esp32-','pico2-','thumb-','arm64-','softfloat-','f64-library')))
    paths+=['native/mosaic-loader.h','native/mosaic.sh','native/mosaic.ps1','tools/mosaic.mjs']
    model={p:capture(p,vals) for p in paths}
    assert sum(hits.values())==73 and all(hits[k] for k in vals if '.' in k),hits
    print(hits,sum(hits.values()),sum(stats.values()))
    (D/'model.gz').write_bytes(gzip.compress(json.dumps(model,separators=(',',':')).encode(),mtime=0))
