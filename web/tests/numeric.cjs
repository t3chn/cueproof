// Inspect the actual packaged worker before the CTC decoder can hide a
// numerical difference. No profiler or modified worker code is involved.
const {session}=require('./session.cjs');
const assert=require('node:assert/strict');

session(async(p,meta)=>{
  meta.numeric=await p.evaluate(async()=>{
    const url=URL.createObjectURL(cueBundle.resources.model);
    const signal=new AbortController().signal;
    const buffers=['ortBinary','prep','graph','giga'];
    const inputs={};
    for(const key of buffers)inputs[key]=await cueBundle.bytes(key==='ortBinary'?'ort':key,signal);
    const length=buffers.map(k=>inputs[k].byteLength);
    const hash=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),
        b=>b.toString(16).padStart(2,'0')).join('');
    async function example(lang){
      const wav=await cueBundle.resources[lang].arrayBuffer();
      const v=new DataView(wav);
      if(v.getUint16(20,true)!==1||v.getUint16(22,true)!==1||
         v.getUint32(24,true)!==16000||v.getUint16(34,true)!==16)throw Error('Expected PCM 16k mono');
      for(let at=12;at+8<=wav.byteLength;){
        const n=v.getUint32(at+4,true);
        if(v.getUint32(at)===0x64617461)
          return Float32Array.from(new Int16Array(wav,at+8,n/2),x=>x/32768);
        at+=8+n+(n%2);
      }
      throw Error('No RIFF data');
    }
    const ru=await example('ru'),en=await example('en');
    const joined=new Float32Array(16*16000);
    for(let i=0,pos=0;pos<joined.length;i++){
      const part=i%2===0?ru:en;
      joined.set(part.subarray(0,joined.length-pos),pos);
      pos+=part.length+2571;
    }
    const results=[];
    try{
      for(const kernel of ['stock','gemm','narrow','wide','mlas']){
        const worker=new Worker(url);
        let init={...inputs,kernel};
        let selected;
        const scores=[];
        try{
          for(const samples of [ru.slice(),en.slice(),joined.slice()]){
            const t=performance.now();
            const n=samples.length;
            const {raw,formatted}=await new Promise((resolve,reject)=>{
              const stop=setTimeout(()=>reject(Error('Timed out on '+kernel)),90000);
              worker.onerror=worker.onmessageerror=()=>{clearTimeout(stop);reject(Error('Worker failed'))};
              worker.onmessage=({data})=>{
                if(data.ready){
                  selected=data.kernel;
                  for(const k of buffers)inputs[k]=data[k];
                  return;
                }
                clearTimeout(stop);
                if(!data.raw||!data.formatted)return reject(Error('Model failed'));
                resolve(data);
              };
              worker.postMessage({init,samples},[samples.buffer,...(init?buffers.map(k=>init[k]):[])]);
              init=null;
            });
            if(buffers.some((k,i)=>inputs[k]?.byteLength!==length[i]))throw Error('Incomplete model handoff');
            if(!raw.length||!formatted.length||!raw.every(Number.isFinite)||!formatted.every(Number.isFinite))
              throw Error('Invalid scores');
            scores.push({n,ms:Math.round(performance.now()-t),floats:raw.length+formatted.length,
              raw:await hash(raw),formatted:await hash(formatted)});
          }
          results.push({kernel,selected,scores});
        }finally{worker.terminate()}
      }
    }finally{URL.revokeObjectURL(url)}
    return results;
  });
  const ref=meta.numeric[0];
  const scoreOnly=rows=>rows.map(({ms,...score})=>score);
  assert.equal(ref.selected,'stock');
  assert.ok(ref.scores.every(row=>row.floats>0));
  assert.notEqual(ref.scores[0].raw,ref.scores[1].raw);
  for(const row of meta.numeric){
    assert.equal(row.selected,row.kernel);
    assert.deepEqual(scoreOnly(row.scores),scoreOnly(ref.scores));
    console.log('QA NUMERIC',JSON.stringify({kernel:row.kernel,exact:true,scores:row.scores}));
  }
}).catch(e=>{console.error(e.stack?.slice(0,700));process.exitCode=1});
