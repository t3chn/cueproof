// Consume one tag at a time, then release the large text node immediately.
const cueBundle=(()=>{
  const manifest=__PAYLOAD__;
  const resources=Object.create(null);
  const note=document.getElementById('cuePackState');
  const meter=document.getElementById('cuePackProgress');
  const title=document.getElementById('cuePackTitle');
  const russian=/^ru\b/i.test(navigator.language);
  let chunks=[],last='',total=0,failed=false,complete=false,settle;
  const loaded=new Promise(resolve=>{settle=resolve});
  const boot=document.getElementById('boot');
  title.textContent=russian?'Открываю Cueproof':'Opening Cueproof';
  note.textContent=russian?'Распознавание будет работать без интернета.':'Speech recognition will work offline.';
  performance.mark('cueproof-opening');
  function incomplete(){
    failed=true;
    settle(false);
    boot.classList.remove('reading');
    boot.setAttribute('role','alert');
    meter.hidden=true;
    title.textContent=russian?'Не получилось открыть Cueproof':'Could not open Cueproof';
    note.textContent=russian?'Проверьте, что файл скачался целиком, и откройте его в свежей версии браузера.':
      'Check that the download finished and open the file in a current desktop browser.';
  }
  document.addEventListener('DOMContentLoaded',()=>{
    if(!complete)incomplete();
  },{once:true});
  function save(){
    if(!last)return;
    const type=['review','decode','model'].includes(last)?'text/javascript':'application/octet-stream';
    const file=new Blob(chunks,{type});
    if(resources[last]||file.size!==manifest[last].stored)throw Error('incomplete');
    resources[last]=file;
    chunks=[];last='';
  }
  function chunk(key){
    const tag=document.currentScript,block=tag.previousSibling;
    try{
      if(failed)return;
      const text=block.textContent;
      const value=Uint8Array.fromBase64?Uint8Array.fromBase64(text):(()=>{
        const s=atob(text),v=new Uint8Array(s.length);
        for(let i=0;i<s.length;i++)v[i]=s.charCodeAt(i);
        return v;
      })();
      if(last&&last!==key)save();
      last=key;
      chunks.push(new Blob([value]));
      total+=value.byteLength;
      meter.value=total;
    }catch{incomplete()}
    finally{block?.remove();tag.remove()}
  }
  // Let users pick a file and load tracks while the parser reads the model.
  // No model can run before all chunks, including the closing tag, arrive.
  function prepare(){
    try{save()}catch{incomplete()}
  }
  function ready(){
    if(failed)return;
    boot.classList.add('reading');
    meter.setAttribute('aria-label',russian?'Загружаю речевую модель':'Loading the speech model');
    performance.mark('cueproof-interface');
    requestAnimationFrame(()=>requestAnimationFrame(()=>performance.mark('cueproof-painted')));
  }
  function finish(){
    prepare();
    if(failed||total!==meter.max||Object.keys(manifest).some(k=>!resources[k]))return incomplete();
    complete=true;
    settle(true);
    boot.remove();
    performance.mark('cueproof-ready');
  }
  // WebKit cannot always read a whole composite Blob inside a file: worker.
  // Keep reads bounded even when the archive contains a single large member.
  async function inflate(blob,gzip,output,signal){
    let pos=0,written=0;
    const source=new ReadableStream({async pull(controller){
      signal?.throwIfAborted();
      const next=Math.min(pos+1024*1024,blob.size);
      const chunk=await blob.slice(pos,next).arrayBuffer();
      if(chunk.byteLength!==next-pos)throw Error('short read');
      pos=next;
      controller.enqueue(new Uint8Array(chunk));
      if(pos===blob.size)controller.close();
    }});
    const reader=(gzip?source.pipeThrough(new DecompressionStream('gzip')):source).getReader();
    try{
      while(true){
        signal?.throwIfAborted();
        const {value,done}=await reader.read();
        if(done)break;
        output.set(value,written);
        written+=value.length;
      }
    }finally{await reader.cancel().catch(()=>{})}
    if(written!==output.length)throw Error('incomplete');
  }

  // Each member has its own gzip checksum. Only one member per worker is
  // in flight, and cancellation does not leave workers retaining the model.
  async function parallel(parts,output,count,signal){
    const source=inflate.toString()+`
      self.onmessage=async ({data:{blob,length}})=>{
        try{
          const bytes=new Uint8Array(length);
          await inflate(blob,true,bytes);
          postMessage(bytes,[bytes.buffer]);
        }catch{postMessage(null)}
      };`;
    const url=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
    const workers=[];
    let next=0,completed=0,cancel;
    try{
      await new Promise((resolve,reject)=>{
        cancel=()=>reject(Error('interrupted'));
        signal.addEventListener('abort',cancel,{once:true});
        function send(worker){
          if(next>=parts.length)return;
          const {blob,length,offset}=parts[next++];
          worker.onmessage=({data})=>{
            if(data?.byteLength!==length)return cancel();
            output.set(data,offset);
            if(++completed===parts.length)resolve();
            else send(worker);
          };
          try{worker.postMessage({blob,length})}catch{cancel()}
        }
        for(let i=0;i<count;i++){
          const worker=new Worker(url);
          workers.push(worker);
          worker.onerror=worker.onmessageerror=e=>{e.preventDefault();cancel()};
          send(worker);
        }
      });
    }finally{
      signal.removeEventListener('abort',cancel);
      for(const worker of workers)worker.terminate();
      URL.revokeObjectURL(url);
    }
  }

  async function bytes(key,signal){
    if(key==='giga'&&!await loaded)throw Error('incomplete');
    signal.throwIfAborted();
    const blob=resources[key],entry=manifest[key];
    if(!entry.gzip&&blob.size<=1024*1024)return blob.arrayBuffer();
    const data=new Uint8Array(entry.size);
    if(!entry.blocks){
      await inflate(blob,entry.gzip,data,signal);
      return data.buffer;
    }
    let source=0,dest=0;
    const parts=entry.blocks.map(([stored,length])=>{
      const part={blob:blob.slice(source,source+stored),length,offset:dest};
      source+=stored;dest+=length;
      return part;
    });
    if(source!==blob.size||dest!==data.length)throw Error('incomplete');
    const count=Math.min(parts.length,Math.floor((navigator.hardwareConcurrency||1)/2),4);
    if(count>1&&navigator.deviceMemory>=4){
      try{
        await parallel(parts,data,count,signal);
        return data.buffer;
      }catch{signal.throwIfAborted()}
    }
    for(const {blob,length,offset} of parts)
      await inflate(blob,true,data.subarray(offset,offset+length),signal);
    return data.buffer;
  }
  return {chunk,prepare,finish,ready,resources,bytes};
})();
