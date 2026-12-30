"""The r004 and r005 new-form kit: edge programs, seeded random programs and token mutants, for the
comparison of the self-hosted compiler with the JS target (qualify.py). Pure text: no files.

  edge_programs()  (name, source): hand-written cases of data, bind, host, defines, places, names
  divergences()    (name, source, reason): sources the JS target accepts and r004 refuses, because
                   r002's front end decides the old rule they break; NOT equal, listed on purpose
  generate(seed)   a random program that uses the new forms, valid by construction
  mutate(src, seed) one token of src changed, near a new form where it has one
"""
from __future__ import annotations

import random
import re

INT=("u8","u32","u64")
BYTES=[("byte","u8")]      # r005: the one field of (arena NAME N (bytes))
def generate(seed):
    R=random.Random(seed); platform=R.random()<.75
    datas=[f"d{k}" for k in range(R.randint(0 if platform else 1,5))]
    arenas={}
    for k in range(R.randint(0,4)):
        arenas[f"a{k}"]=[(f"f{j}",R.choice(INT+("f64","bool","f64","u64"))) for j in range(R.randint(1,4))]
    B=random.Random(f"bytes {seed}")         # its own numbers: the rest of the program is as in r004
    packed={a for a in arenas if B.random()<.4}
    for a in packed: arenas[a]=BYTES
    binds=[]
    if platform:
        for k in range(R.randint(1,6)):
            src=R.random()<.65; ps=[R.choice(("u64","f64")) for _ in range(R.choice((0,0,1,2,3,8)))]
            ret=R.choice(("u64","f64")) if src else None
            rd=R.choice(list(arenas)+datas) if (arenas or datas) and R.random()<.4 else None
            wr=R.choice(list(arenas)) if arenas and ret=="u64" and R.random()<.5 else None
            binds.append((f"b{k}",ps,ret,rd,wr))
    ordn=[t for n,f in arenas.items() for t in f]
    def data(n):
        def lit():
            o=""
            for _ in range(R.randint(0,30)):
                o+=R.choice(["\\0","\\n",'\\"',"\\\\","\\x%02x"%R.randrange(256),"\\x%02X"%R.randrange(256),";","(",")"," "]+[chr(R.choice([c for c in range(32,127) if c not in(34,92)])) for _ in range(12)])
            return '"'+o+'"'
        if R.random()<.5: return f"(data {n} (bytes {R.choice(['',' ',' ; c ( \" \n '])}{R.choice([' ','']).join([lit() for _ in range(R.randint(0,3))]+[chr(34)+'z'+chr(34)])}))"
        def item():
            h="".join(R.choice("0123456789abcdefABCDEF") for _ in range(2*R.randint(0,40)))
            return f'"{h}"' if R.random()<.4 or not h else h
        return f"(data {n} (hex {' '.join([item() for _ in range(R.randint(0,4))]+['7f'])}))"
    funcs=[]
    for k in range(R.randint(0,3)): funcs.append((f"g{k}",[R.choice(INT+("f64","bool")) for _ in range(R.randint(0,5))],R.choice(INT+("f64","bool"))))
    funcs.append(("main",[],"u64"))
    defs={}
    def lit(t):
        if t=="bool": return R.choice(("true","false"))
        if t=="f64": return R.choice(("(f64 1.5)","(f64 -2.25e3)","(f64bits 4607182418800017408)","(f64 0.0)"))
        return f"({t} {R.choice((0,1,7,63,64,127,128,255) if t=='u8' else (0,1,7,64,128,255,65535,8191))})"
    def ex(t,d,vs,callable_):
        c=[lambda:lit(t)]
        v=[n for n,q in vs.items() if q==t]
        if v: c+= [lambda:R.choice(v)]*3
        x=[n for n,q in defs.items() if q==t]
        if x: c+=[lambda:R.choice(x)]*2
        if d>0:
            E=lambda q:ex(q,d-1,vs,callable_)
            for n,ps,ret,_,_ in binds:
                if ret==t: c+=[lambda n=n,ps=ps:"(host "+" ".join([n]+[E(p) for p in ps])+")"]*3
            for n,ps,ret in callable_:
                if ret==t: c.append(lambda n=n,ps=ps:"(call "+" ".join([n]+[E(p) for p in ps])+")")
            for a,fs in arenas.items():
                for f,q in fs:
                    if q==t: c.append(lambda a=a,f=f:f"(get {a} {f} {E('u64')})")
            if t=="u8": c+=[lambda n=n:f"(get {n} byte {E('u64')})" for n in datas+["input","output"]]
            if t=="u64": c+=[lambda n=n:f"(getword {n} byte {E('u64')})" for n in datas+sorted(packed)]+[lambda n=n:f"(len {n})" for n in datas+["input"]]+[lambda:f"(cast u64 {E('f64')})",lambda:f"(ftoi {E('f64')})",lambda:f"(cast u64 {E('u32')})"]
            if t in INT: c+=[lambda:f"({R.choice(('add','sub','mul','udiv','urem','band','bor','bxor'))} {E(t)} {E(t)})",lambda:f"({R.choice(('shl','lshr'))} {E(t)} {E(t)})",lambda:f"(cast {t} {E('u64')})"]
            if t=="f64": c+=[lambda:f"({R.choice(('add','sub','mul','fdiv'))} {E(t)} {E(t)})",lambda:f"({R.choice(('fsqrt','ffloor','fceil','ftrunc','fround','fabs','fnegate','fsin','fcos'))} {E(t)})",lambda:f"(ffma {E(t)} {E(t)} {E(t)})",lambda:f"({R.choice(('utof','itof'))} {E('u64')})"]
            if t=="bool":
                q=R.choice(INT+("f64",)); c+=[lambda:f"({R.choice(('eq','lt'))} {E(q)} {E(q)})"]*2+[lambda:f"({R.choice(('and','or','andthen','orelse'))} {E(t)} {E(t)})",lambda:f"(not {E(t)})"]
        return R.choice(c)()
    dtext=[]
    for k in range(R.randint(0,3)):
        if binds and any(b[2] for b in binds):
            n,ps,ret,_,_=R.choice([b for b in binds if b[2]])
            dtext.append(f"(define x{k} (host "+" ".join([n]+[ex(p,1,{},[]) for p in ps])+"))"); defs[f"x{k}"]=ret
        elif datas:
            n=R.choice(datas); dtext.append(f"(define x{k} (get {n} byte (u64 {k})))"); defs[f"x{k}"]="u8"
        if R.random()<.5: dtext.append(f"(define k{k} (u64 {k}))"); defs[f"k{k}"]="u64"
    ftext=[]
    for i,(n,ps,ret) in enumerate(funcs):
        vs={f"p{j}":q for j,q in enumerate(ps)}; ls={f"l{j}":R.choice(INT+("f64","bool")) for j in range(R.randint(0,6))}
        vs.update(ls); call=funcs[:i]
        def st(d):
            c=[]
            if vs:
                def asg():
                    v=R.choice(list(vs)); return f"(assign {v} {ex(vs[v],3,vs,call)})"
                c+=[asg]*3
            for b,bp,br,_,_ in binds:
                if br is None: c+=[lambda b=b,bp=bp:"(host "+" ".join([b]+[ex(p,2,vs,call) for p in bp])+")"]*2
            for a,fs in arenas.items():
                f,q=R.choice(fs); c.append(lambda a=a,f=f,q=q:f"(put {a} {f} {ex('u64',2,vs,call)} {ex(q,2,vs,call)})")
                if q=="u8": c.append(lambda a=a,f=f:f"(putword {a} {f} {ex('u64',1,vs,call)} {ex('u64',2,vs,call)})")
            c+=[lambda:f"(putword output byte {ex('u64',1,vs,call)} {ex('u64',2,vs,call)})",lambda:f"(require {ex('bool',2,vs,call)} {R.choice(('','12','31'))})"]
            if d>0: c+=[lambda:f"(if {ex('bool',2,vs,call)} {bl(d-1)} {bl(d-1)})",lambda:f"(while {R.randint(1,300)} {ex('bool',2,vs,call)} {bl(d-1)})"]
            return R.choice(c)()
        def bl(d): return "(block "+" ".join(st(d) for _ in range(R.randint(0,3)))+")"
        body="\n   ".join(st(2) for _ in range(R.randint(1,6)))
        ftext.append(f"(fn {n} (params {' '.join(f'({a} {b})' for a,b in list(vs.items())[:len(ps)])}) (locals {' '.join(f'({a} {b})' for a,b in ls.items())}) (returns {ret})\n  (block {body}\n   (return {ex(ret,3,vs,call)})))")
    # the new forms may stand anywhere after the module's name; the old ones keep r002's order
    head=["(profile sh2)","(entry main)",f"(fuel {R.choice((1,127,128,100000))})",f"(effects {'platform' if platform else 'bounded_stream'})",f"(input {R.choice((1,8,100))})",f"(output {R.choice((1,64,1000))})"]
    decl=[f"(arena {a} {R.choice((1,2,40,300))} (record {' '.join(f'({f} {q})' for f,q in fs)}))" for a,fs in arenas.items()]
    decl=[f"(arena {a} {B.choice((1,7,8,9,40,300,4097))} (bytes))" if a in packed else d for a,d in zip(arenas,decl)]
    for x in dtext: decl.insert(R.randint(0,len(decl)),x)
    allf=head+decl+ftext
    lo=0 if R.random()<.2 else len(head); hi=lambda:len(allf) if R.random()<.3 else max(lo,len(allf)-len(ftext))
    pos=sorted(R.randint(lo,hi()) for _ in datas)
    for n,p in reversed(list(zip(datas,pos))): allf.insert(p,data(n))
    for n,ps,ret,rd,wr in reversed(binds):
        t=f"(bind {n} (class {'source' if ret else 'sink'}) (params {' '.join(f'(p{j} {q})' for j,q in enumerate(ps))})"+(f" (returns {ret})" if ret else "")+(f" (reads {rd})" if rd else "")+(f" (writes {wr})" if wr else "")+")"
        allf.insert(R.randint(lo,len(allf)),t)
    return ("(module m "+"\n ".join(allf)+")\n").encode("ascii")
TOK=re.compile(rb';[^\n]*|"(?:[^"\\\n]|\\[^\n])*"|[()]|[^\s()";]+|\s+')
def mutate(src,seed):
    R=random.Random(seed); t=TOK.findall(src); idx=[i for i,x in enumerate(t) if not x.isspace()]
    if not idx: return src
    pool=[t[i] for i in idx]
    # aim at the new forms: tokens within 12 of data, bind, host, class
    near=[i for i in idx if any(t[j] in(b"data",b"bind",b"host",b"class",b"platform",b"hex",b"bytes") for j in range(max(0,i-14),i+1))]
    i=R.choice(near or idx); k=R.randrange(5)
    if k==0: t[i]=b""
    elif k==1: t[i]=R.choice(pool)
    elif k==2: t[i]=t[i]+b" "+R.choice(pool)
    elif k==3:
        j=R.choice(near or idx); t[i],t[j]=t[j],t[i]
    else:
        x=bytearray(t[i]); x[R.randrange(len(x))]=R.choice(b'"\\;()0aA9z\n '); t[i]=bytes(x)
    return b"".join(t)

def mod(forms, body="(return (u64 0))", effects="bounded_stream", locs="", fns="", name="e", after=""):
    return (f"(module {name} (profile sh2) (entry main) (fuel 1000) (effects {effects}) (input 8) (output 64)\n{forms}\n{fns}\n"
            f" (fn main (params) (locals {locs}) (returns u64) (block {body})){after})\n").encode("latin1")
P="platform"
SRC="(bind q (class source) (params) (returns u64))"
def edge_programs():
    e=[]
    def a(n,s): e.append((n,s))
    # literals and the scanner
    for n,c in {
      "adjacent": '(bytes"a""b")', "adjacent_hex": '(hex 1a"2b"3c)', "hex_glued":'(hex"1a"2b)', "hex_upper":'(hex AB CdEf 00FF)',
      "hex_digits_only":'(hex 00112233445566778899)', "comment_in_list":'(bytes "a" ; "x" ) (\n "b")', "comment_glued":'(hex 1a;zz "\n2b)',
      "semicolon":'(bytes ";")', "parens":'(bytes ")(((")', "escapes":'(bytes "\\0\\n\\"\\\\\\x00\\xfF\\xAb")', "backslash_end":'(bytes "\\\\")',
      "empty_and_not":'(bytes "" "a" "")', "hex_empty_only":'(hex "")', "hex_none":'(hex)', "bytes_none":'(bytes)', "x_short":'(bytes "\\x1")',
      "x_bad":'(bytes "\\xg0")', "x_at_end":'(bytes "\\x")', "esc_upper":'(bytes "\\N")', "esc_quote_only":'(bytes "\\")', "tilde":'(bytes " ~")',
      "del":'(bytes "\x7f")', "high":'(bytes "\xe9")', "tab":'(bytes "\t")', "cr":'(bytes "a\r")', "hex_0x":'(hex 0x12)', "hex_minus":'(hex -1)',
      "hex_dot":'(hex 1.0e)', "hex_1e":'(hex 1e5d)', "hex_e":'(hex e1)', "hex_list":'(hex (00))', "hex_g":'(hex 0g)', "hex_brace":'(hex {})',
      "hex_long":'(hex '+"0123456789abcdef"*20+')', "hex_us":'(hex 0_)', "hex_space":'(hex "1a 2b")', "hex_odd_pair":'(hex 1 2)', "head_upper":'(Bytes "a")',
      "head_list":'((bytes) "a")', "content_empty":'()', "content_word":'bytes', "content_lit":'"a"', "word_in_bytes":'(bytes a "b")', "num_in_bytes":'(bytes 12)',
      "long":'(bytes "'+"abcdefgh"*2000+'")', "nested":'(bytes "a" (bytes "b"))', "quote_mid":'(bytes a"b")', "eof_quote":'(bytes "a'}.items():
        a("lit_"+n, mod(f"(data d {c})","(return (len d))"))
    a("lit_eof", b'(module e (data d (bytes "abc')
    a("lit_eof_backslash", b'(module e (data d (bytes "abc\\')
    a("quote_in_comment", mod('; "one\n(data d (bytes "a")) ; "two" "\n'))
    for n,f in {"glued_name":'(data d"x")', "name_only":"(data d)", "bare":"(data)", "no_name":'(data (bytes "a"))', "lit_after":'(data d (bytes "a") "b")',
      "lit_head":'("data" d (bytes "a"))', "deep_data":'(foo (data d (bytes "a")))', "arena_quote":'(arena x 4 (record "a"))', "module_quote":'"a"'}.items(): a("shape_"+n, mod(f))
    # names
    for w in ("len","get","fsin","fcos","ffma","true","host","data","bytes","u64","module","record","12","0","fn","input","output","main","e","a_1"):
        a("data_name_"+w, mod(f'(data {w} (bytes "abc"))', f"(put output byte (u64 0) (get {w} byte (u64 1))) (return (len {w}))"))
        a("bind_name_"+w, mod(f"(bind {w} (class sink) (params ({w} f64)))", f"(host {w} (f64 1.5)) (return (u64 0))",P))
        a("bind_word_unused_"+w, mod(f"(bind z (class sink) (params ({w} u64)))",effects=P))
    a("long_names", mod(f'(data {"n"*200} (bytes "abc"))(bind {"b"*130} (class sink) (params) (reads {"n"*200}))', f'(host {"b"*130}) (return (len {"n"*200}))',P))
    # places
    D='(data d (bytes "12345678x"))'; D2='(data d2 (hex ff))'; A="(arena a 3 (record (x u64) (y f64)))"; A2="(arena a2 2 (record (z u8)))"
    use="(put a x (u64 0) (len d)) (put a2 z (u64 1) (get d2 byte (u64 0))) (putword output byte (u64 0) (getword d byte (u64 1))) (return (u64 8))"
    for n,f in {"daad":D+A+A2+D2,"adda":A+D+D2+A2,"aadd":A+A2+D+D2,"ddaa":D+D2+A+A2,"adad":A+D+A2+D2}.items(): a("place_"+n, mod(f,use))
    a("place_after", mod(A,use,after=D+A2 if False else D+D2,fns="").replace(A.encode(),(A+A2).encode()))
    a("place_between", mod(A+A2,use,fns=D+"(fn g (params) (locals) (returns u64) (block (return (len d2))))"+D2))
    a("place_before_profile", mod(A+A2,use).replace(b"(profile",D.encode()+b"(profile").replace(b"(fuel",D2.encode()+b"(fuel"))
    a("place_before_input", mod(A+A2,use).replace(b"(input",D.encode()+b"(input").replace(b"(output 64",D2.encode()+b"(output 64"))
    a("place_before_name", mod(A+A2+D2,use).replace(b"(module e",b"(module "+D.encode()+b" e"))
    a("place_bind_first", mod("","(return (host q))",P).replace(b"(profile",SRC.encode()+b"(profile"))
    a("place_bind_last", mod("(define n (host q))","(return n)",P,after=SRC))
    a("place_define_between", mod("(define k (u64 1))"+D+"(define j (len d))"+A,"(return (add k j))"))
    # binds
    for n,f in {"class_extra":"(bind q (class source x) (params) (returns u64))","class_list":"(bind q (class (source)) (params) (returns u64))","class_missing":"(bind q (params) (returns u64))",
      "params_word":"(bind q (class source) params (returns u64))","param_word":"(bind q (class source) (params a) (returns u64))","param_three":"(bind q (class source) (params (a u64 u64)) (returns u64))",
      "param_list_name":"(bind q (class source) (params ((a) u64)) (returns u64))","param_empty":"(bind q (class source) (params ()) (returns u64))","returns_empty":"(bind q (class source) (params) (returns))",
      "returns_two":"(bind q (class source) (params) (returns u64 u64))","returns_list":"(bind q (class source) (params) (returns (u64)))","returns_word":"(bind q (class source) (params) returns)",
      "returns_u32":"(bind q (class source) (params) (returns u32))","writes_f64":"(arena a 1 (record (x u64)))(bind q (class source) (params) (returns f64) (writes a))",
      "reads_list":"(bind q (class source) (params) (returns u64) (reads (a)))","extra":"(bind q (class source) (params) (returns u64) (u64 1))","extra_word":"(bind q (class source) (params) (returns u64) x)",
      "name_list":"(bind (q) (class source) (params) (returns u64))","empty":"(bind)","name_only":"(bind q)","dup_unused":SRC+SRC,"writes_two":"(arena a 1 (record (x u64)))(bind q (class source) (params) (returns u64) (writes a) (reads a))",
      "same_as_fn":"(bind main (class source) (params) (returns u64))"+SRC,"same_as_arena":"(arena q 1 (record (x u64)))"+SRC}.items(): a("bind_"+n, mod(f,effects=P))
    a("bind_many_params", mod("(bind s (class sink) (params "+" ".join(f"(p{k} {'f64' if k%3==0 else 'u64'})" for k in range(150))+"))","(host s "+" ".join("(f64 1.0)" if k%3==0 else f"(u64 {k})" for k in range(150))+") (return (u64 0))",P))
    a("bind_many", mod("\n".join(f"(bind b{k} (class source) (params (p u64)) (returns f64))" for k in range(300)),"(assign t (add (host b0 (u64 1)) (add (host b127 (u64 2)) (host b299 (u64 3))))) (assign t (fsin (ffma t t t))) (return (call g))",P,"(t f64)","(fn g (params) (locals) (returns u64) (block (return (u64 5))))"))
    a("data_many", mod("\n".join(f"(data d{k} (hex {'00'*(k%19+1)}))" for k in range(300)),"(return (add (len d0) (cast u64 (get d299 byte (u64 2)))))"))
    a("bind_no_effect", mod(SRC)); a("effects_list", mod(SRC,effects="(platform)"))
    # host: places and shapes
    for n,b in {"no_name":"(host) (return (u64 0))","list_name":"(host (q)) (return (u64 0))","in_cond":"(while 5 (lt (host q) (u64 1)) (block (require (eq (host q) (u64 0)) 12) (require (eq (host q) (u64 0))))) (return (u64 0))",
      "in_if":"(if (orelse (eq (host q) (u64 1)) (andthen (eq (host q) (u64 2)) (lt (host q) (host q)))) (block (assign n (host q))) (block (return (host q)))) (return n)",
      "in_index":"(putword output byte (host q) (host q)) (put output byte (host q) (cast u8 (host q))) (return (getword input byte (host q)))",
      "in_shift":"(return (shl (udiv (host q) (host q)) (host q)))","in_args":"(return (call two (host q) (host q)))","in_float":"(assign t (add (utof (host q)) (itof (host q)))) (return (ftoi (fsqrt (mul t (utof (host q))))))",
      "after_return":"(return (u64 0)) (host q)","dropped":"(host q) (return (u64 0))","as_last":"(host q)","unary":"(if (not (eq (host q) (u64 0))) (block (assign n (u64 1))) (block)) (return n)","cap":"(return (cap q))"}.items():
        a("host_"+n, mod(SRC,b,P,"(n u64) (t f64)","(fn two (params (x u64) (y u64)) (locals) (returns u64) (block (return (add x y))))"))
    W="(arena a 9 (record (x u64) (y f64)))(data d (bytes \"abc\"))(bind r (class source) (params (k u64) (v f64)) (returns u64) (reads d) (writes a))(bind f (class source) (params) (returns f64) (reads a))(bind k (class sink) (params (v f64) (n u64)) (reads d))"
    a("host_all", mod(W,"(assign n (host r (host r n t) (add (host f) (host f)))) (host k (host f) (host r n (host f))) (put a y (host r n t) (host f)) (return n)",P,"(n u64) (t f64)"))
    a("host_bool_arg", mod(W,"(host k (host f) true) (return (u64 0))",P)); a("host_swapped", mod(W,"(host k (u64 1) (f64 1.0)) (return (u64 0))",P))
    # defines
    for n,(f,b) in {"capture":("(define c (host r i (f64 1.0)))","(assign i (add c (call g i i))) (return c)"),"nested":("(define x (host r (host r (u64 1) t2) t2))(define t2 (host f))","(return (add x x))"),
      "cycle":("(define x (host r x (f64 1.0)))","(return x)"),"cycle_two":("(define x (host r y (f64 1.0)))(define y (host r x (f64 1.0)))","(return x)"),"cycle_unused":("(define x (host r x (f64 1.0)))","(return i)"),
      "in_expr":("(define x (add (u64 1) (host r (u64 2) (f64 1.0))))","(return (mul x x))"),"unused_bad":("(define x (host nosuch 1 2 fsin))","(return i)"),"used_bad":("(define x (host nosuch))","(return x)"),
      "len":("(define x (len d))","(return x)"),"get":("(define x (get d byte i))","(return (cast u64 x))"),"getword":("(define x (getword d byte (len d)))","(return x)"),"sink":("(define x (host k (f64 1.0) (u64 1)))","(return x)"),
      "types":("(define x (host f))","(if (lt x x) (block (assign i (cast u64 (add x x)))) (block)) (return (cast u64 x))"),"nested_get":("(define x (lt (get d byte (u64 0)) (u8 5)))","(if x (block (return i)) (block)) (return (u64 9))"),
      "lit_beside":("(define one (u64 1))(define x (host r one (f64 1.0)))(define half (f64 0.5))","(put a y one (add half (host f))) (return (add x one))"),"statement":("(define x (host k (f64 1.0) (u64 1)))","x (return i)"),
      "shadow":("(define x (host r (u64 1) (f64 1.0)))","(return x)")}.items():
        a("define_"+n, mod(W+f,b,P,"(i u64)"+(" (x u64)" if n=="shadow" else ""),"(fn g (params (z u64) (i u64)) (locals) (returns u64) (block (return "+("c" if n=="capture" else "i")+")))"))
    a("define_unbound_sealed", mod("(define x (host nosuch fcos))"))
    chain=[f"(define c{k} (host r c{k+1} (f64 1.0)))" for k in range(200)]+["(define c200 (host r (u64 1) (f64 1.0)))"]
    a("define_chain_200", mod(W+"".join(chain),"(return c0)",P))
    # r005: writable byte arenas
    Q="(arena b 12 (bytes))"; q="(putword b byte (u64 1) (u64 72623859790382856)) (put b byte (u64 11) (u8 9)) (putword output byte (u64 0) (getword b byte (u64 4))) (put output byte (u64 8) (get b byte (u64 2))) (return (u64 9))"
    a("bytes_use", mod(Q,q)); a("bytes_no_use", mod(Q))
    for n,f in {"one":"(arena b 1 (bytes))","zero":"(arena b 0 (bytes))","max":"(arena b 16777216 (bytes))","over":"(arena b 16777217 (bytes))","old_max":"(arena b 2097168 (bytes))","old_over":"(arena b 2097169 (bytes))",
      "leading_zero":"(arena b 012 (bytes))","hex_size":"(arena b 0x10 (bytes))","minus":"(arena b -1 (bytes))","exp":"(arena b 1e3 (bytes))","dot":"(arena b 8.0 (bytes))","huge":"(arena b 99999999999999999999 (bytes))","word_size":"(arena b n (bytes))","list_size":"(arena b (8) (bytes))","no_size":"(arena b (bytes))",
      "word":"(arena b 8 bytes)","text":'(arena b 8 (bytes "abc"))',"extra_item":"(arena b 8 (bytes u8))","extra_list":"(arena b 8 (bytes) (bytes))","extra_word":"(arena b 8 (bytes) x)","empty":"(arena b 8 ())","hex":"(arena b 8 (hex))","list_head":"(arena b 8 ((bytes)))","upper":"(arena b 8 (Bytes))",
      "quoted_head":'(arena b 8 ("bytes"))',"quoted_name":'(arena "b" 8 (bytes))',"list_name":"(arena (b) 8 (bytes))","twice":Q+Q,"twice_record":Q+"(arena b 1 (record (x u64)))","twice_data":Q+'(data b (bytes "a"))',"two_big":"(arena b 16777216 (bytes))(arena c 9000000 (bytes))","glued":"(arena b 8(bytes))","comment":"(arena b 8 (bytes ; c\n))"}.items():
        a("bytes_"+n, mod(f)); a("bytes_put_"+n, mod(f,"(put b byte (u64 0) (u8 1)) (return (cast u64 (get b byte (u64 0))))"))
    for w in ("bytes","input","output","main","e","a_1"):
        a("bytes_name_"+w, mod(f"(arena {w} 8 (bytes))",f"(put {w} byte (u64 1) (u8 7)) (return (cast u64 (get {w} byte (u64 1))))"))
    for n,b in {"len":"(return (len b))","cap":"(return (cap b))","field":"(return (cast u64 (get b x (u64 0))))","index_u8":"(return (cast u64 (get b byte (u8 0))))","put_u64":"(put b byte (u64 0) (u64 0)) (return (u64 0))","put_bool":"(put b byte (u64 0) true) (return (u64 0))",
      "putword_u8":"(putword b byte (u64 0) (u8 0)) (return (u64 0))","halt_get":"(return (cast u64 (get b byte (u64 12))))","halt_put":"(put b byte (u64 12) (u8 1)) (return (u64 0))","halt_getword":"(return (getword b byte (u64 5)))","halt_putword":"(putword b byte (u64 5) (u64 1)) (return (u64 0))",
      "halt_wrap":"(putword b byte (u64 18446744073709551609) (u64 1)) (return (u64 0))","halt_top":"(return (getword b byte (u64 18446744073709551615)))","halt_order":"(putword b byte (u64 5) (udiv (u64 1) (u64 0))) (return (u64 0))","value_halts":"(putword b byte (u64 4) (udiv (u64 1) (u64 0))) (return (u64 0))","field_byte_on_record":"(put r byte (u64 0) (u8 1)) (return (cast u64 (get r byte (u64 0))))"}.items():
        a("bytes_"+n, mod(Q+"(arena r 2 (record (byte u8) (z u64)))",b))
    a("bytes_halt_one", mod("(arena b 1 (bytes))","(return (getword b byte (u64 0)))"))
    H=Q+"(arena c 9 (record (x u64)))(arena d 3 (bytes))(bind r (class source) (params (k u64)) (returns u64) (reads d) (writes b))(bind w (class sink) (params) (reads b))(bind s (class source) (params) (returns u64) (reads b) (writes b))(bind o (class source) (params) (returns u64) (reads c) (writes d))"
    a("bytes_host", mod(H,"(assign n (host r (host o))) (host w) (put d byte (u64 2) (get b byte (u64 11))) (put c x (u64 8) (host s)) (putword b byte (u64 3) n) (host w) (return n)",P,"(n u64)"))
    a("bytes_host_unused", mod(H,effects=P)); a("bytes_bind_first", mod("(bind w (class sink) (params) (reads b))"+Q,"(host w) (return (u64 0))",P)); a("bytes_f64_writes", mod(Q+"(bind w (class source) (params) (returns f64) (writes b))",effects=P))
    for n,f in {"between":D+Q+D2+A,"last":A+D+D2+Q,"first":Q+D+A+D2}.items(): a("bytes_place_"+n, mod(f,"(put a x (u64 2) (len d)) "+q))
    a("bytes_place_only", mod(Q+A+A2,q))
    a("bytes_not_sh2", mod(Q,q).replace(b"(profile sh2)",b"")); a("bytes_not_sh2_big", mod("(arena b 65537 (bytes))").replace(b"(profile sh2)",b"")); a("bytes_not_sh2_max", mod("(arena b 65536 (bytes))").replace(b"(profile sh2)",b""))
    a("bytes_native_compiler", mod(Q,q,name="native_compiler"))
    # old forms on the new things
    for n,b in {"cap_data":"(return (cap d))","put_after":"(put d byte (u64 0) (get d byte (u64 0))) (return (u64 0))","get_f":"(return (cast u64 (get d x (u64 0))))","get_u8_index":"(return (cast u64 (get d byte (u8 0))))","unknown":"(return (len zz))","call_data":"(return (call d))","len_input":"(return (add (len input) (len d)))"}.items():
        a("data_"+n, mod(W,b,P))
    return e

def divergences():
    G="(bind q (class source) (params (p u64)) (returns u64))"
    return [
      ("effects_extra_word", mod(G,effects="platform x"), "(effects X) takes exactly one word (r002's form rule)"),
      ("define_extra_item", mod(G+"(define x (host q (u64 1)) junk)","(return x)",P), "(define NAME VALUE) takes exactly one value (r002)"),
      ("define_names_a_host_define", mod(G+"(define x (host q (u64 1)))(define y (add x (u64 1)))","(return y)",P), "a define that itself holds no new form must hold a literal (r002)"),
      ("define_alias", mod(G+"(define x (host q (u64 1)))(define y x)","(return y)",P), "as above"),
      ("data_name_uppercase", mod('(data Rows (bytes "a"))'), "a word starts with a-z, a digit or - and goes on with a-z 0-9 _ (r002's scanner)"),
      ("data_name_underscore", mod('(data _x (bytes "a"))'), "as above"),
      ("data_name_dash", mod('(data a-b (bytes "a"))'), "as above"),
      ("data_name_digit_letter", mod('(data 1abc (bytes "a"))'), "as above (a word that starts with a digit is a number)"),
      ("bind_name_uppercase", mod("(bind drawArrays (class sink) (params))",effects=P), "as above: import names are lower case"),
      ("bind_parameter_uppercase", mod("(bind s (class sink) (params (X u64)))",effects=P), "as above"),
      ("unused_host_define_bad_number", mod(G+"(define x (host q (u64 7f)))","(return (u64 0))",P), "as above: the scanner reads unused text too"),
      ("len_extra_item", mod('(data d (bytes "a"))',"(return (len d x))"), "(len A) takes one name (r002)"),
      ("get_extra_item", mod('(data d (bytes "a"))',"(return (cast u64 (get d byte (u64 0) x)))"), "(get A F I) takes three items (r002)"),
      ("cast_from_bool", mod(G,"(return (cast u64 (eq (host q (u64 1)) (u64 0))))",P), "no cast from bool (r002)"),
      ("require_code_40", mod(G,"(require (eq (host q (u64 1)) (u64 0)) 40) (return (u64 0))",P), "require codes are 12 to 31 (r002); so (require c 11) is refused too"),
      ("require_code_11", mod(G,"(require (eq (host q (u64 1)) (u64 0)) 11) (return (u64 0))",P), "as above"),
      ("functions_before_options", mod("").replace(b"(fuel",G.encode()+b"(input 8)(fuel").replace(b"(input 8) (output",b"(output").replace(b"bounded_stream",b"platform"), "the header's old forms come in one order (r002)"),
      *((f"bytes_name_{w}", mod(f"(arena {w} 8 (bytes))",f"(put {w} byte (u64 1) (u8 7)) (return (cast u64 (get {w} byte (u64 1))))"), "an arena's name is no word of the language and starts with a letter (r002, any arena)") for w in ("len","get","fsin","true","u64","record","12","fn")),
      ("bytes_get_as_u64", mod("(arena b 12 (bytes))","(return (get b byte (u64 0)))"), "the type of a returned value (r002)"),
      ("bytes_place_after", mod("",after="(arena b 12 (bytes))"), "arenas stand before the functions (r002); only data and bind may stand anywhere"),
      ("bytes_define", mod("(arena b 12 (bytes))(define x (get b byte (u64 3)))","(return (cast u64 x))"), "a define that holds no new form must hold a literal (r002); a get of an arena is an old form"),
      ("vertical_tab", mod('(data d\x0b(bytes "a"))'), "white space is space, tab, line feed, carriage return (r002)"),
      ("non_ascii_comment", mod('(data d (bytes "a")) ; \xe9'), "a source is ASCII, comments too (r002)"),
    ]

