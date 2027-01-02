// file: documents have no cross-origin isolation. Independent workers do
// not require shared memory. Keep one warm session for the next scan.
function modelPool(url){
  const slots=[];
  const ram=navigator.deviceMemory||0;
  const cores=navigator.hardwareConcurrency||1;
  const cap=5;
  const unknownLimit=!ram&&cores>=8&&matchMedia('(pointer:fine)').matches?2:1;
  const limit=ram>=16?5:ram>=8?3:ram>=4?2:unknownLimit;
  // With four reported CPUs the fourth worker still reduces wall time
  // on longer files. Memory and recording length remain hard limits.
  const parallel=cores<4?1:Math.max(4,Math.floor(cores/2));
  let width=Math.min(cap,limit,parallel);
  let idle,extras,relay,kernel,loading=Promise.resolve();
  function dispose(i){
    const slot=slots[i];
    if(!slot)return;
    slots[i]=null;
    slot.closed=true;
    slot.worker.onmessage=slot.worker.onerror=slot.worker.onmessageerror=null;
    slot.worker.terminate();
    slot.reject?.(Error('cancelled'));
    slot.reject=null;
  }
  function close(){
    clearTimeout(idle);
    clearTimeout(extras);
    relay=null;
    for(let i=0;i<slots.length;i++)dispose(i);
  }
  // A tab can be suspended or a decoder can fail between two awaits
  // without the caller cancelling the scan. A terminated worker silently
  // ignores postMessage and would otherwise strand the setup queue.
  function check(slot,signal){
    signal.throwIfAborted();
    if(slot.closed)throw Error('cancelled');
  }
  function request(slot,init,samples,release,signal){
    check(slot,signal);
    return new Promise((resolve,reject)=>{
      slot.reject=reject;
      const receive=e=>{
        if(e.data?.ready){
          slot.initialized=true;
          if(!signal.aborted){
            kernel=e.data.kernel;
            // Hand decompressed inputs to the next worker. Drop the last
            // transfer as soon as the entire pool has its own ORT sessions.
            relay=slots.filter(s=>s?.initialized).length<width?e.data:null;
          }
          release?.();
          return;
        }
        slot.worker.onmessage=slot.worker.onerror=slot.worker.onmessageerror=null;
        slot.reject=null;
        if(!e.data?.raw||!e.data?.formatted)return reject(Error('pack'));
        resolve(e.data);
      };
      slot.worker.onmessage=slot.worker.onerror=slot.worker.onmessageerror=receive;
      const transfer=init?[init.ortBinary,init.prep,init.graph,init.giga]:[];
      slot.worker.postMessage({init,samples},[samples.buffer,...transfer]);
    });
  }
  async function evaluate(slot,samples,signal){
    check(slot,signal);
    if(slot.initialized)return request(slot,null,samples,null,signal);
    // Serialize only setup. Do not keep a private 250 MB JS copy per worker.
    const previous=loading;
    let release;
    loading=new Promise(done=>{release=done});
    try{
      await previous;
      check(slot,signal);
      const bytes=(key,field=key)=>relay?.[field]?.byteLength?relay[field]:cueBundle.bytes(key,signal);
      const [ortBinary,prep,graph,giga]=await Promise.all([
        bytes('ort','ortBinary'),bytes('prep'),bytes('graph'),bytes('giga')
      ]);
      check(slot,signal);
      relay=null;
      return await request(slot,{ortBinary,prep,graph,giga,kernel},samples,release,signal);
    }finally{release()}
  }
  async function score(i,samples,signal){
    if(!Number.isInteger(i)||i<0||i>=width)throw Error('slot');
    const slot=slots[i]??={worker:new Worker(url),available:Promise.resolve()};
    const result=slot.available.then(()=>evaluate(slot,samples,signal));
    slot.available=result.then(()=>{},()=>{});
    try{return await result}
    catch(e){
      if(slots[i]===slot){
        dispose(i);
        if(i&&!signal.aborted)width=1;
      }
      throw e;
    }
  }
  function begin(){
    clearTimeout(idle);
    clearTimeout(extras);
    return width;
  }
  function end(error){
    relay=null;
    if(error){close();return}
    const trim=()=>{for(let i=1;i<slots.length;i++)dispose(i)};
    if(ram>=16)extras=setTimeout(trim,10000);
    else trim();
    idle=setTimeout(close,90000);
  }
  window.addEventListener('pagehide',close);
  return {begin,end,score};
}
