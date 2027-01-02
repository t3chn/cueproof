// Retain the original checked ORT Web module for unsupported engines.
// The fastest exact path varies across CPUs, even within the same family.
const acceleration = __CUEPROOF_KERNELS__;

function kernelBytes(text){
  if(Uint8Array.fromBase64)return Uint8Array.fromBase64(text);
  return Uint8Array.from(atob(text),c=>c.charCodeAt(0));
}

// Exercise both the five-row tile and a tail. Include -128 and 127 and
// values on both sides of the seven-bit packing boundary.
function exactDots(probe){
  const bytes=kernelBytes(probe);
  if(!WebAssembly.validate(bytes))return false;
  const {memory,gemm}=new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
  const u8=new Uint8Array(memory.buffer),i32=new Int32Array(memory.buffer);
  const m=6,k=128,n=16,za=181;
  const a=1024,b=4096,c=8192;
  i32.set([m,n,k,256],16);
  i32.set([a,k,za,b,n,512,256,c,n,0],32);
  const edges=[0,255,128,127,192,191,63,64,1,254,129,65,190];
  for(let i=0;i<m*k;i++)u8[a+i]=edges[(i*7+Math.floor(i/k))%edges.length];
  for(let j=0;j<k*n;j++)u8[b+j]=edges[(j*3+Math.floor(j/n))%edges.length];
  if(gemm(64,128,0,m,0,n,16384)!==1)return false;
  for(let i=0;i<m;i++)for(let j=0;j<n;j++){
    let sum=0;
    for(let h=0;h<k;h++)sum+=(u8[a+i*k+h]-za)*(u8[b+h*n+j]<<24>>24);
    if(i32[c/4+i*n+j]!==sum)return false;
  }
  return {gemm,memory};
}

// Time only a small synthetic multiplication. No media, device identifiers,
// persisted decisions or additional model initialization. The first worker
// shares the selected name with its siblings for the lifetime of this tab.
function trial({gemm,memory}){
  const bytes=new Uint8Array(memory.buffer),words=new Int32Array(memory.buffer);
  const m=180,n=512,k=768,a=1024,b=143360,c=540672,tmp=917504;
  words.set([m,n,k,256],16);
  words.set([a,k,131,b,n,512,256,c,n,0],32);
  for(let i=0;i<4096;i++){
    bytes[a+i]=i*23;
    bytes[b+i]=i===137?127:i===2341?-128:(i*7%89)-44;
  }
  for(let j=4096;j<k*m;j+=4096)bytes.copyWithin(a+j,a,a+4096);
  for(let j=4096;j<k*n;j+=4096)bytes.copyWithin(b+j,b,b+4096);
  return ()=>{
    if(gemm(64,128,0,m,0,n,tmp)!==1)throw Error('kernel');
  };
}

function bestKernel(preferred){
  const usable=[];
  for(const [name,variant] of Object.entries(acceleration)){
    if(preferred&&name!==preferred)continue;
    const instance=exactDots(variant.probe);
    if(!instance)continue;
    if(preferred)return name;
    usable.push({name,run:trial(instance),samples:[]});
  }
  if(usable.length<2)return usable[0]?.name;
  for(const {run} of usable)run();
  const start=performance.now();
  for(let i=0;i<3;i++){
    for(const {run,samples} of usable){
      const t=performance.now();
      run();
      samples.push(performance.now()-t);
    }
    if(i===0&&performance.now()-start>60)break;
    usable.reverse();
  }
  // Favor the existing MLAS loop when the timings are indistinguishable.
  // Some x86 processors implement a relaxed byte dot as several instructions.
  const original=usable.find(v=>v.name==='mlas');
  let best=usable.find(v=>v.name==='gemm')||usable[0];
  const median=v=>v.samples.sort((a,b)=>a-b)[Math.floor(v.samples.length/2)];
  for(const test of usable)if(median(test)<median(best)*.94)best=test;
  if(original&&median(best)>=median(original)*.9)return original.name;
  return best.name;
}

async function runtimeFor(stock,enabled=true,preferred){
  const original={bytes:stock,kernel:'stock'};
  if(!enabled||!acceleration||!globalThis.crypto?.subtle||preferred==='stock')return original;
  const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),
    b=>b.toString(16).padStart(2,'0')).join('');
  if(await hash(stock)!==acceleration.gemm.stock)throw Error('pack');
  try{
    const kernel=bestKernel(preferred);
    if(!kernel)return original;
    const overlay=acceleration[kernel];
    const src=new Uint8Array(stock),dst=new Uint8Array(overlay.size);
    let input=0,output=0;
    for(const [offset,dropped,insert] of overlay.edits){
      const part=kernelBytes(insert);
      dst.set(src.subarray(input,offset),output);
      output+=offset-input;
      dst.set(part,output);
      output+=part.length;
      input=offset+dropped;
    }
    dst.set(src.subarray(input),output);
    if(await hash(dst)===overlay.fast&&WebAssembly.validate(dst))return {bytes:dst.buffer,kernel};
  }catch{
    // The stock bytes passed the integrity check. They remain the fallback.
  }
  return original;
}
