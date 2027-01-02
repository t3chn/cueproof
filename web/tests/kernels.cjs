// Differential tests against a scalar dot product and an independent gather.
// Exercise awkward strides, row/column subranges, rail values, per-column
// zero points, repeated execution and refusal without destination writes.
const fs=require("node:fs"),assert=require("node:assert/strict"),path=require("node:path");
let seed=1;
function rand(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed>>>12}
function fixture(ex,k,n,m,edge,{s=0,r=0,pad=0,per=1,zero=201}={}){
  const {memory,gemm}=ex;
  const lda=k+pad,ldb=n+s+pad,ldc=n+s+pad*2,L=m+r+1;
  const a=1024*1024,b=a+Math.ceil(L*lda/64)*64,c=b+Math.ceil(k*ldb/64)*64,z=c+L*ldc*4,tmp=Math.ceil((z+ldb)/64)*64;
  const extra=Math.ceil((tmp+37184-memory.buffer.byteLength)/65536);
  if(extra>0)memory.grow(extra);
  const byte=new Uint8Array(memory.buffer),int=new Int32Array(memory.buffer);
  const shape=64,data=128;
  int.set([L,n+s,k,0x100],shape/4);
  int.set([a,lda,zero,b,ldb,z,per?256:0,c,ldc,0],data/4);
  byte.fill(0,z,z+ldb);
  byte.fill(0xb2,tmp+36928,tmp+37184);
  const extremes=[0,1,2,127,128,129,254,255,65,64,193,192,191,63,62];
  for(let i=a;i<b;i++)byte[i]=edge?extremes[rand()%extremes.length]:rand();
  for(let i=b;i<c;i++)byte[i]=edge?extremes[rand()%extremes.length]:rand()%1000===0?rand():rand()%101-50;
  int.fill(-119,c/4,z/4);
  return {
    run:()=>gemm(shape,data,r,m,s,n,tmp),
    verify(){
      for(let i=0;i<L;i++)for(let j=0;j<ldc;j++){
        let v=-119;
        if(i>=r&&i<r+m&&j>=s&&j<s+n){
          v=0;
          for(let h=0;h<k;h++)v+=(byte[a+i*lda+h]-zero)*(byte[b+h*ldb+j]<<24>>24);
        }
        let actual=int[c/4+i*ldc+j];
        if(actual!==v)throw Error(JSON.stringify({i,j,k,m,n,edge,pad,zero,expected:v,actual}));
      }
      assert(byte.subarray(tmp+36928,tmp+37184).every(x=>x===0xb2));
    },
    fallback(){
      const offsets=[shape+12,shape+13,shape+14,data+24,z+(per?s:0)];
      if(per&&n>1)offsets.push(z+s+n-1);
      for(const i of offsets){
        const before=byte.slice(c,z);
        byte[i]^=1;
        assert.equal(this.run(),0);byte[i]^=1;
        assert.deepEqual(byte.subarray(c,z),before);
        this.verify();
      }
    }
  }
}
function check(kernel){
 const ex=new WebAssembly.Instance(new WebAssembly.Module(kernel)).exports;
 let count=0;
 for(const [k,n,m] of [[128,16,1],[128,32,3],[384,144,6],[512,176,17],[768,64,24],[4096,48,5],
                         [256,272,10],[384,528,11],[1024,320,7]]){
   for(const zero of [0,127,128,255]){
     const t=fixture(ex,k,n,m,true,{s:5,r:2,pad:3,per:zero%2,zero});
     assert.equal(t.run(),1);
     t.verify();
     if(m===1)t.fallback();
     count++;
   }
 }
 console.log('cases',count);
 assert.equal(count,36);
 const t=fixture(ex,128,16,7,true);
 assert.equal(t.run(),1);
 t.fallback();
 for(const [k,n] of [[9,16],[144,32],[960,768],[128,4],[4224,16]]){
   assert.equal(fixture(ex,k,n,1,false).run(),0);
 }
 const exact=fixture(ex,256,256,19,false);
 assert.equal(exact.run(),1);exact.verify();
 assert.equal(exact.run(),1);exact.verify();
 const late=fixture(ex,128,288,10,false,{s:5,pad:1,per:1});
 assert.equal(late.run(),1);late.verify();late.fallback();
}

const root=path.resolve(process.argv[2]||'target/web-kernels');
for(const name of ['gemm','narrow','wide']){
 console.log('Matrix kernel',name);
 check(fs.readFileSync(path.join(root,name+'.wasm')));
}
const {memory,gather}=new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(path.join(root,'gather.wasm')))).exports;
memory.grow(2);
const a=memory.buffer, b=new Uint8Array(a), u=new Uint32Array(a),s=new BigInt64Array(a);
const state=1048576,idx=state+1024,src=state+8192,dst=state+65536, first=state+128,last=state+132, arg=state+256;
u[(state+4)/4]=arg;
for(let i=0;i<10;i++)u[arg/4+i]=arg+128+8*i;
function set(i,x){s[(arg+128)/8+i]=BigInt(x)}
for(let i=0;i<8192;i++)u[src/4+i]=Math.imul(0x1cb9,i)+101;
set(3,idx);set(7,dst);set(9,src);
let cases=0;
for(const cols of [7,72,116]){
  const inner=cols*2+1;
  const total=inner*25;
  set(0,inner);set(1,(cols+6)*4);set(2,(inner+5)*4);set(4,cols);set(5,4);set(6,0);
  for(let i=0;i<inner;i++)s[idx/8+i]=BigInt((i%cols)*(i%2?1:-1));
  for(let start of [0,2,43,147]){
   b.fill(0,dst,dst+32768);
   u[first/4]=start;u[last/4]=total-2;
   assert.equal(gather(state,first,last),1);
   const out=new Uint32Array(8192);
   for(let i=start;i<total-2;i++){
    const n=Math.trunc(i/inner),j=i%inner;
    const order=Number(s[idx/8+j]);
    out[n*(inner+5)+j]=u[src/4+n*(cols+6)+(order<0?order+cols:order)];
   }
   assert.deepEqual(new Uint32Array(a,dst,8192),out);cases++;
   set(5,8);assert.equal(gather(state,first,last),0);set(5,4);
   set(6,1);assert.equal(gather(state,first,last),0);set(6,0);
   for(const [field,value] of [[3,idx],[7,dst],[9,src]]){
     set(field,value+1);
     assert.equal(gather(state,first,last),0);
     set(field,value);
   }
   assert.deepEqual(new Uint32Array(a,dst,8192),out);
  }
}
console.log('Gather selection and fallback',cases);
