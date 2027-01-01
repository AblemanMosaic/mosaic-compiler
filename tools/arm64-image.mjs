// The fixed head of an arm64-android library: an ELF64 shared object without imports, its C entry
// mosaic_compile, its JNI entry, and a process entry (stdin to stdout) for Linux and for qemu.
// tools/make-arm64.mjs turns these bytes into constants of the compiler. No assembler or linker.
export function image(spec={}){
 const b=Buffer.alloc(20480), w=(p,v)=>b.writeUInt32LE(v>>>0,p), h=(p,v)=>b.writeUInt16LE(v,p), q=(p,v)=>b.writeBigUInt64LE(BigInt(v),p)
 const code=16384, body=b.length, meta=16000
 const sym=spec.symbols||['mosaic_compile','Java_com_mosaic_genesis_CompilerBridge_compile']
 const soname=spec.soname||'libmosaiccompiler.so'
 const dynstr=['',...sym,soname,''].join('\0')
 const sections=['','.dynstr','.dynsym','.hash','.dynamic','.text','.shstrtab',''].join('\0')
 b.set([127,69,76,70,2,1,1]); h(16,3);h(18,183);w(20,1);q(24,code);q(32,64);q(40,2048)
 ;[64,56,5,64,7,6].forEach((v,i)=>h(52+i*2,v))
 function ph(i,t,flags,off,len,align){
   const p=64+i*56;w(p,t);w(p+4,flags)
   ;[off,off,off,len,len,align].forEach((v,j)=>q(p+8+j*8,v))
 }
 ph(0,1,6,0,code,code);ph(1,1,5,code,0,code)
 ph(2,2,6,1024,112,8);ph(3,0x6474e552,4,0,code,1);ph(4,0x6474e551,6,0,0,16)
 b.write(dynstr,512);b.write(sections,1536)
 ;[[4,864],[5,512],[6,768],[10,dynstr.length],[11,24],[14,dynstr.indexOf(soname)],[0,0]].forEach(([k,v],i)=>{q(1024+16*i,k);q(1032+16*i,v)})
 ;[1,3,1,0,2,0].forEach((v,i)=>w(864+4*i,v))
 function sh(i,n,t,flags,off,len,link,info,align,entsize){
   const p=2048+i*64;w(p,sections.indexOf(n));w(p+4,t)
   ;[flags,flags?off:0,off,len].forEach((v,j)=>q(p+8+8*j,v))
   w(p+40,link);w(p+44,info);q(p+48,align);q(p+56,entsize)
 }
 sh(1,'.dynstr',3,2,512,dynstr.length,0,0,1,0)
 sh(2,'.dynsym',11,2,768,72,1,1,8,24)
 sh(3,'.hash',5,2,864,24,2,0,4,4)
 sh(4,'.dynamic',6,3,1024,112,1,0,8,16)
 sh(5,'.text',1,6,code,0,0,0,4,0)
 sh(6,'.shstrtab',3,0,1536,sections.length,0,0,1,0)
 const labels={},fix=[]
 let at=code
 const mark=k=>{labels[k]=at}, op=x=>{w(at,x);at+=4}
 const mov=(d,s)=>op(0xaa0003e0+s*65536+d),imm=(r,v)=>op(0xd2800000+v*32+r)
 const add=(d,a,c)=>op(0x8b000000+c*65536+a*32+d),sub=(d,a,c)=>op(0xcb000000+c*65536+a*32+d)
 const cmp=(a,c)=>op(0xeb00001f+c*65536+a*32)
 const load=(r,a,offset)=>op(0xf9400000+offset*1024+a*32+r)
 const lit=(r,offset)=>op(0x58000000+(((meta+offset*8-at)/4)&524287)*32+r)
 function branch(k,base=0x14000000,bits=26){fix.push([at,k,base,bits]);op(0)}
 const cond=(k,c)=>branch(k,0x54000000+c,19)
 const syscall=n=>{imm(8,n);op(0xd4000001)}
 function alloc(){imm(0,0);imm(2,3);imm(3,34);op(0x92800004);imm(5,0);syscall(222);op(0xb140041f);cond('allocfail',2)}
 const pair=(i,pop=false)=>op((pop?0xa8c10000:0xa9bf0000)+(i+1)*1024+31*32+i)
 function save(){for(let i=19;i<=29;i+=2)pair(i)}
 function restore(){for(let i=29;i>=19;i-=2)pair(i,true);op(0xd65f03c0)}
 // Direct Linux-compatible test process, independent of Android's app launcher.
 lit(1,0);lit(9,1);add(1,1,9);op(0x91000421);alloc()
 mov(19,0);imm(20,0);lit(21,0);op(0x910006b5)
 mark('read');imm(0,0);add(1,19,20);sub(2,21,20);syscall(63)
 op(0xf100001f);cond('iofail',11);cond('run',0);add(20,20,0);cmp(20,21);cond('read',3);branch('iofail')
 mark('run');mov(0,19);mov(1,20);add(21,19,21);mov(2,21);lit(3,1);branch('compile',0x94000000)
 op(0xf100001f);cond('refused',11);mov(20,0)
 mark('write');branch('done',0xb4000014,19);imm(0,1);mov(1,21);mov(2,20);syscall(64)
 op(0xf100001f);cond('iofail',13);add(21,21,0);sub(20,20,0);branch('write')
 mark('refused');sub(0,31,0);syscall(93)
 mark('iofail');imm(0,2);syscall(93)
 mark('done');imm(0,0);syscall(93)
 mark('compile');save();mov(24,0);mov(20,1);mov(26,2);mov(27,3)
 lit(9,0);cmp(20,9);cond('invalid',8);branch('invalid',0xb4000018,19);branch('invalid',0xb400001a,19)
 lit(1,2)
 // save/restore SP before any native refusal
 imm(0,0);imm(2,3);imm(3,34);op(0x92800004);imm(5,0);syscall(222)
 op(0xb140041f);cond('invalid',2)
 mov(19,0);imm(9,0)
 mark('expand');cmp(9,20);cond('entered',2)
 op(0x38696b0a);op(0xf8297a6a);op(0x91000529);branch('expand')
 mark('entered');lit(21,3);lit(22,4);op(0x910003f7);op(0xd14402f9)
 mark('invoke');branch('body',0x94000000)
 lit(9,1);cmp(0,9);cond('oversize',8);cmp(0,27);cond('oversize',8)
 mov(28,0);lit(9,0);op(0x8b090e69);imm(10,0)
 mark('copy');cmp(10,28);cond('free',2)
 op(0xf86a792b);op(0x382a6b4b);op(0x9100054a);branch('copy')
 mark('oversize');imm(0,3)
 mark('abort');op(0x910002ff);sub(28,31,0)
 mark('free');mov(0,19);lit(1,2);syscall(215);mov(0,28);restore()
 mark('invalid');op(0x92800020);restore()
 mark('allocfail');branch('iofail')
 mark('jni');save();mov(19,0);mov(20,2);mov(21,3);mov(22,4)
 function direct(buffer,index,dest){
   mov(0,19);mov(1,buffer);load(9,19,0);load(9,9,index);op(0xd63f0120);mov(dest,0)
 }
 branch('invalid',0xb4000014,19);branch('invalid',0xb4000016,19)
 direct(20,231,23);direct(22,231,24);direct(20,230,25);direct(22,230,26)
 cmp(21,23);cond('invalid',8);mov(0,25);mov(1,21);mov(2,26);mov(3,24);branch('compile',0x94000000);restore()
 labels.body=body
 for(const [p,k,base,bits] of fix){
   if(!labels[k])throw Error(k)
   w(p,base+(((labels[k]-p)/4)&(2**bits-1))*(bits===26?1:32))
 }
 if(at>body)throw Error('prelude overflow')
 ;['compile','jni'].forEach((key,i)=>{
   const p=792+i*24;w(p,dynstr.indexOf(sym[i]));b[p+4]=18;h(p+6,5);q(p+8,labels[key])
 })
 return {b,labels,meta,code,body,sizes:[64+56+32,64+56+40,2048+5*64+32]}
}
