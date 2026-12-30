"""Semantic templates for the MMC040 packed evaluator, shared across SH2 consumers."""
from functools import reduce

def lower(l):
    data={}
    def value(k,n):
        assert k not in data or data[k]==str(n)
        data[k]=str(n)
        return ('slot',k)
    def word(n):return ['u64',n]
    def ret(x):return ['return',x]
    def block(*xs):return ['block',*xs]
    def case(p,*steps):return ['if',p,block(*steps),block()]
    def eq(x,y):return ['eq',x,word(y)]
    def require(x,*args):return ['require',x,*args]
    def call(name,*args):return ['call',name,*args]
    def emit(name,*args):return ['assign','discard',call(name,*args)]
    def fn(name,args,body,kind='u64',locals=(),width='u64'):
        return ['fn',name,['params',*[[x,width] for x in args]],['locals',*[[x,'u64'] for x in locals]],['returns',kind],block(*body)]
    result={}
    def put(group,node):result[group+'.'+node[1]]=node
    def fold(xs):return reduce(lambda a,b:['or',b,a],reversed(xs))
    def pred(name,expr):put('core',fn(name,['c'],[ret(expr)],'bool'))
    pred('space',reduce(lambda a,b:['or',a,b],[eq('c',value('space'+str(i),v)) for i,v in enumerate(l['space'])]))
    for key,name in [('digits','digit'),('letters','letter')]:
        lo,hi=l[key]
        pred(name,['and',['not',['lt','c',word(value(key+'min',lo))]],['lt','c',word(value(key+'end',hi+1))]])
    types=l['types']
    assert len(types)==len(set(types.values()))
    ids={t:value('type'+t,i) for t,i in types.items()}
    def tag(t):return value('tag'+t,int.from_bytes(t.encode(),'little'))
    def any_left(xs):return reduce(lambda a,b:['or',a,b],xs)
    pred('delim',any_left([call('space','c')]+[eq('c',value('delimiter'+str(i),ord(c))) for i,c in enumerate('();')]))
    put('core',fn('r6op',['op'],[ret(any_left([eq('op',tag(t)) for t in l['signed_or_checked']]))],'bool'))
    def choose(x,k,v):return case(eq(x,k),ret(word(v)))
    body=[['assign','k',call('tag','n')]]
    body.extend(choose('k',tag(t),ids[t]) for t in types if t!='bool')
    body.extend([require(eq('k',tag('bool')),'15'),ret(word(ids['bool']))])
    put('core',fn('typ',['n'],body,locals=['k']))
    for name in ['width','maxval']:
        ts=[t for t in l['integer_order'] if t.startswith('u') or name=='width']
        def measurement(t):
            n=int(t[1:])
            return n if name=='width' else (1<<n)-1
        top=max(map(measurement,ts))
        tests=[choose('t',ids[t],value(name+t,measurement(t))) for t in ts if measurement(t)!=top]
        rest=fold([eq('t',ids[t]) for t in ts if measurement(t)==top])
        put('core',fn(name,['t'],tests+[require(rest),ret(word(value(name+'last',top)))]))
    put('core',fn('wvt',['t'],[choose('t',ids['f64'],value('wasmfloat',l['wasm']['f64'])),ret(word(value('wasmint',l['wasm']['i64'])))]))
    regs=l['sysv']
    assert len(regs)==6 and regs[5]==regs[4]+1
    put('core',fn('reg_arg',['i'],[choose('i',str(i),value('arg'+str(i),r)) for i,r in enumerate(regs[:4])]+
        [require(['lt','i',word(value('regcount',len(regs)))]),ret(['add','i',word(value('bias',regs[4]-4))])]))
    x=l['x64']
    def op(k):return word(value(k,x[k]))
    done=ret(word('0'))
    def ins(name,args,*steps):put('core',fn(name,args,[*steps,done],locals=['discard']))
    ins('mov',['d','s'],case(['not',['eq','d','s']],emit('rr',op('move'),'d','s',word('1'))))
    ins('zero',['r'],emit('rr',op('xor'),'r','r',word('0')))
    size=1<<x['register_bits']
    def low(r):return ['band',r,word(value('regmask',size-1))]
    def high(r):return ['lshr',r,op('register_bits')]
    def bor(*args):return reduce(lambda a,b:['bor',a,b],args)
    mod=bor(op('direct'),['mul',low('s'),word(value('scale',size))],low('d'))
    ins('rr',['op','d','s','w'],emit('rex','w','s','d'),emit('b','op'),emit('b',mod))
    for key in ['push','pop']:
        ins(key,['r'],emit('rex',word('0'),word('0'),'r'),emit('b',['add',op(key),low('r')]))
    ins('mulreg',['d','s'],emit('rex',word('1'),'d','s'),
        *[emit('b',word(value('imul'+str(i),b))) for i,b in enumerate(x['imul'])],
        emit('b',bor(op('direct'),bor(['mul',low('d'),word(value('scale',size))],low('s')))))
    rex=bor(op('rex'),['mul','w',op('wide')],['mul',high('r'),op('extension')],high('base'))
    put('core',fn('rex',['w','r','base'],[['assign','v',rex],case(['not',['eq','v',op('rex')]],emit('b','v')),done],locals=['v','discard']))
    for width in ['u8','u64']:
        def num(v):return [width,v]
        def between(k):
            lo,hi=l[k]
            return ['and',['not',['lt','ch',num(value(k+'min',lo))]],['not',['lt',num(value(k+'max',hi)),'ch']]]
        under=['eq','ch',num(value('underscore',l['underscore']))]
        small,big,digit=between('letters'),between('capitals'),between('digits')
        def lexical(group,name,parts):
            put(group,fn(name,['ch'],[ret(fold(parts))],'bool',width=width))
        lexical(width,'digit',[digit])
        if width=='u64':
            lexical(width,'letter',[big,small])
            lexical(width,'ident_char',[small,digit,under])
            lexical(width,'whitespace',[['eq','ch',num(value('word'+str(i),v))] for i,v in enumerate(l['words'])])
        else:
            lexical(width,'name_char',[small,digit,under])
            lexical('python','name_char',[big,small,digit,under])
            lexical(width,'decimal_byte',[digit])
            lexical(width,'name_byte',[under,small,digit])
    cal=l['calima']
    names=cal['types']
    assert set(names)==set(types)-{'bool'} and names[-1]=='f64'
    ids={t:value('cal'+t,i) for i,t in enumerate(names,1)}
    def name(t):return value('word'+t,'word_'+t)
    def length(t):return ['len',name(t)]
    def write(t):return ret(call('part',name(t),word('0'),length(t),'at'))
    for key,arg in [('read_type','at'),('conversion_target','cursor')]:
        steps=[case(call('same',arg,name(t),length(t)),ret(word(ids[t]))) for t in names]
        if key=='read_type':steps.append(require('false','13'))
        put('calima',fn(key,[arg],steps+[done]))
    put('calima',fn('emit_type_id',['type_id','at'],[case(eq('type_id',ids[t]),write(t)) for t in names[:-1]]+[write(names[-1])]))
    current=['get','type_state','id',word('0')]
    save=['put','type_state','id',word('0'),'type_id']
    concrete=['not',eq('type_id',ids['f64'])]
    unify=block(case(['and',eq(current,ids['f64']),concrete],save),case(concrete,require(['eq',current,'type_id'],'13')))
    put('calima',fn('use_type',['type_id'],[['if',eq(current,'0'),block(save),unify],done]))
    put('calima',fn('emit_type',['at'],[ret(call('emit_type_id',current,'at'))]))
    for key,arg in [('arithmetic','kind'),('bool','operator')]:
        steps=[]
        for rank,*codes in cal[key]:
            r=ret(word(value(key+'rank'+str(rank),rank)))
            steps.append(case(fold([eq(arg,value(key+'op'+str(c),c)) for c in codes]),r) if codes else r)
        put('calima',fn(key+'_precedence',[arg],steps))
    put('u8',fn('type_length',['type_id'],[choose('type_id',ids['u8'],value('lenbyte',len('u8'))),ret(word(value('lenwide',len('u64'))))]))
    loader=l['loader']
    desc=loader['descriptor_words']*l['vm']['word_bytes']
    for width,read in [(1,'get'),(4,'get32'),(8,'getword')]:
        name='raw'+str(width*8)
        def fetch(offset):
            expr=[read,'input','byte',offset]
            return ret(expr if width==8 else ['cast','u64',expr])
        addr=['add',word(value('descriptor',desc)),'at']
        put('projector',fn(name,['at'],[fetch(addr)]))
        end=['len','input']
        span=word(value('bytes'+name,width))
        bound=['lt','at',end] if width==1 else ['andthen',['not',['lt',end,span]],['not',['lt',['sub',end,span],'at']]]
        put('validator',fn(name,['at'],[case(bound,fetch('at')),done]))
    def get(field):return ['get','listing',field,word('0')]
    def set_field(field,v):return ['put','listing',field,word('0'),v]
    put('validator',fn('take8',[],[['assign','at',get('at')],
        case(['not',['lt','at',get('end')]],set_field('valid','false'),done),
        set_field('at',['add','at',word('1')]),ret(call('raw8','at'))],locals=['at']))
    def byte(at):return ['cast','u64',['get','input','byte',at]]
    put('maker',fn('short',['i'],[ret(['add',byte('i'),['mul',word(value('bytebase',1<<8)),byte(['add','i',word('1')])]])]))
    size=word(value('wordbytes',l['vm']['word_bytes']))
    put('maker',fn('word',['p'],[require(['not',['lt',['len','input'],['add','p',size]]]),
        ['while',size[1],['lt','i',size],block(
            ['assign','v',['bor','v',['shl',byte(['add','p','i']),['mul','i',word(value('bitsperbyte',8))]]]],
            ['assign','i',['add','i',word('1')]])],ret('v')],locals=['i','v']))
    result['loader']=[value('descriptor',desc),value('image',loader['image_bytes']),value('frame',desc+loader['image_bytes']),value('bindings',loader['max_bindings'])]
    result['cli']=[value(k,l['cli'][k]) for k in ['profiles','modular','scheme']]+[value('mode'+str(i),v) for i,v in enumerate(l['cli']['modes'])]
    result['former']=[value(k,v) for k,v in l['former'].items()]
    result['vm']=[value('depthvm',l['vm']['call_depth']),value('wordbytes',l['vm']['word_bytes'])]
    for i,(op,arity) in enumerate(l['forms'].items()):
        lo,hi=arity if isinstance(arity,list) else (arity,arity)
        assert 0<=lo<=hi<=65535
        key='op'+str(i//16)
        result.setdefault(key,[]).append([value('token'+op,op),value('min'+op,lo),value('max'+op,hi),value('packed'+op,int.from_bytes(op.encode(),'little'))])
    def compile_node(x):
        if type(x)==tuple:return ['var',x[1]]
        if type(x)==list:return ['node',*map(compile_node,x)]
        return ['const',x]
    return {k:compile_node(v) for k,v in result.items()},data
