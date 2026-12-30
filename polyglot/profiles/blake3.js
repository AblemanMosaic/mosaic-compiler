/* Unkeyed BLAKE3-256, portable reference implementation for local identities.
 * No external dependencies; not a cryptographic authority or signature implementation. */
(function(root){'use strict';
const IV=Uint32Array.from([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
const PERM=[2,6,3,10,7,0,4,13,1,11,12,5,9,14,15,8];
const START=1,END=2,PARENT=4,ROOT=8;
const rot=(x,n)=>(x>>>n)|(x<<(32-n));
function compress(cv,words,counter,len,flags){const v=new Uint32Array(16);v.set(cv);v.set(IV.slice(0,4),8);v[12]=counter>>>0;v[13]=Math.floor(counter/4294967296)>>>0;v[14]=len;v[15]=flags;let m=Array.from(words);
function g(a,b,c,d,x,y){v[a]=(v[a]+v[b]+x)>>>0;v[d]=rot(v[d]^v[a],16);v[c]=(v[c]+v[d])>>>0;v[b]=rot(v[b]^v[c],12);v[a]=(v[a]+v[b]+y)>>>0;v[d]=rot(v[d]^v[a],8);v[c]=(v[c]+v[d])>>>0;v[b]=rot(v[b]^v[c],7);}
for(let r=0;r<7;r++){g(0,4,8,12,m[0],m[1]);g(1,5,9,13,m[2],m[3]);g(2,6,10,14,m[4],m[5]);g(3,7,11,15,m[6],m[7]);g(0,5,10,15,m[8],m[9]);g(1,6,11,12,m[10],m[11]);g(2,7,8,13,m[12],m[13]);g(3,4,9,14,m[14],m[15]);m=PERM.map(i=>m[i]);}for(let i=0;i<8;i++){v[i]^=v[i+8];v[i+8]^=cv[i];}return v;}
function words(bytes){const w=new Uint32Array(16);for(let i=0;i<bytes.length;i++)w[i>>>2]|=bytes[i]<<((i&3)*8);return w;}
function output(cv,w,c,l,f){return {cv,w,c,l,f};}function chaining(o){return compress(o.cv,o.w,o.c,o.l,o.f).slice(0,8);}
function chunk(bytes,c){let cv=IV;const blocks=Math.max(1,Math.ceil(bytes.length/64));for(let i=0;i<blocks;i++){const b=bytes.subarray(i*64,(i+1)*64);const o=output(cv,words(b),c,b.length,(i===0?START:0)|(i===blocks-1?END:0));if(i===blocks-1)return o;cv=chaining(o);}}
function parent(a,b){const w=new Uint32Array(16);w.set(a);w.set(b,8);return output(IV,w,0,64,PARENT);}
function hash(input){const bytes=typeof input==='string'?new TextEncoder().encode(input):new Uint8Array(input);const n=Math.max(1,Math.ceil(bytes.length/1024));const stack=[];for(let i=0;i<n-1;i++){let cv=chaining(chunk(bytes.subarray(i*1024,(i+1)*1024),i));let total=i+1;while(total%2===0){cv=chaining(parent(stack.pop(),cv));total/=2;}stack.push(cv);}let o=chunk(bytes.subarray((n-1)*1024),n-1);while(stack.length)o=parent(stack.pop(),chaining(o));const result=compress(o.cv,o.w,0,o.l,o.f|ROOT);let hex='';for(let i=0;i<32;i++)hex+=((result[i>>>2]>>>((i&3)*8))&255).toString(16).padStart(2,'0');return hex;}
if(typeof module!=='undefined'&&module.exports)module.exports=hash;else root.blake3=hash;
})(globalThis);
