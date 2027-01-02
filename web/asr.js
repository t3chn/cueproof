// file: WebKit workers cannot read a structured-cloned File. A per-job
// MessagePort receives only the requested ranges, never the recording itself.
function attachReader(job){
  const pending=new Map();
  const port=job.port;
  let next=0;
  port.onmessage=({data:{id,buffer,error}})=>{
    const waiting=pending.get(id);
    if(!waiting)return;
    pending.delete(id);
    if(error)waiting.reject(new Error(error));
    else waiting.resolve(buffer);
  };
  const ask=(message,transfer=[])=>new Promise((resolve,reject)=>{
    pending.set(++next,{resolve,reject});
    port.postMessage({...message,id:next},transfer);
  });
  job.readSlice=(start,end)=>ask({start,end});
  job.key={ask,slots:[],next:0,width:job.width};
}

function sourceFor(job,options){
  return new Mediabunny.CustomSource({
    ...options, getSize:()=>job.file.size, prefetchProfile:'fileSystem',
    read:async(start,end)=>{
      if(end-start<=1024*1024)return new Uint8Array(await job.readSlice(start,end));
      let pos=start;
      return new ReadableStream({async pull(controller){
        const next=Math.min(end,pos+1024*1024);
        controller.enqueue(new Uint8Array(await job.readSlice(pos,next)));
        pos=next;
        if(pos===end)controller.close();
      }});
    }
  });
}

// Plan on the same sample boundaries as Desktop. Only the independent model
// evaluations run out of order. Each pending window owns a small Rust context.
async function infer(pcm, config, pool, duration){
  const max=duration>=240?pool.width:duration>=145?4:duration>=83?3:duration>=46?2:1;
  const width=Math.min(pool.width,max);
  // A separate Rust context owns each pending window. A free model worker
  // can start the next one before an earlier result is committed in order.
  // Longer recordings on high-memory machines can cover a slow window
  // without starting a sixth model. Smaller pools retain one lookahead.
  const capacity=width+(width===5?3:1);
  const index=pool.next++%capacity;
  if(!pool.free){
    pool.free=Array.from({length:width},(_,i)=>i);
    pool.waiting=[];
  }
  const start=performance.now();
  if(!pool.module)pool.module=await WebAssembly.compile(await pool.ask({asset:'bridge'}));
  const audio=pool.slots[index]??=new WebAssembly.Instance(pool.module).exports;
  function put(i,samples){
    const dest=audio.reserve(i,samples.length);
    if(!dest)fail('capacity');
    new Float32Array(audio.memory.buffer,dest,samples.length).set(samples);
  }
  put(0,pcm);
  const size=audio.prepare(config.rate,config.skip,Number(config.last),Number(config.language==='en'));
  if(size<0)fail('media');
  const advance=audio.advance(),skip=audio.overlap();
  if(!advance||advance+skip>pcm.length)fail('decode');
  const request=slot=>{
    const samples=new Float32Array(audio.memory.buffer,audio.signal(),size).slice();
    return pool.ask({slot,samples},[samples.buffer]);
  };
  // Observe errors immediately, even if an earlier window is still running.
  async function acquire(){
    const slot=pool.free.length?pool.free.shift():await new Promise(resolve=>pool.waiting.push(resolve));
    try{
      try{return await request(slot)}
      catch(e){if(!slot)throw e;return await request(0)}
    }finally{
      if(pool.waiting.length)pool.waiting.shift()(slot);
      else pool.free.push(slot);
    }
  }
  const pending=size?acquire().catch(()=>null):null;
  async function complete(){
    if(pending){
      const scores=await pending;
      if(!scores)fail('pack');
      put(1,scores.raw);
      put(2,scores.formatted);
    }
    const n=audio.finish();
    if(!n)fail('pack');
    const data=JSON.parse(new TextDecoder().decode(new Uint8Array(audio.memory.buffer,audio.output(),n)));
    data.elapsed_ms=Math.round(performance.now()-start);
    return data;
  }
  return {advance,skip,capacity,complete};
}
