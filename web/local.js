// Offline builds have no analytics, model provider or loopback service.
const cueUsage={record(){},example(){},draw(){}};
const desk=(()=>{
  const resources=cueBundle.resources;
  const code={decode:URL.createObjectURL(resources.decode),review:URL.createObjectURL(resources.review)};
  const pool=modelPool(URL.createObjectURL(resources.model));
  function job(script,params,signal,onprogress){
    return new Promise((resolve,reject)=>{
      signal.throwIfAborted();
      const scan=params.action==='scan';
      const worker=new Worker(code[script]);
      const width=scan?pool.begin():1;
      const channel=params.file?new MessageChannel():null;
      let ended=false;
      const finish=(error,result)=>{
        if(ended)return;
        ended=true;
        signal.removeEventListener('abort',abort);
        channel?.port1.close();
        worker.onmessage=worker.onerror=worker.onmessageerror=null;
        worker.terminate();
        if(scan)pool.end(error);
        if(error)reject(new Error(error));else resolve(result);
      };
      const abort=()=>finish('cancelled');
      signal.addEventListener('abort',abort,{once:true});
      worker.onmessage=({data})=>{
        if('progress' in data)onprogress?.(data.progress,data.total,data);
        else finish(data.error,data.result);
      };
      worker.onerror=worker.onmessageerror=()=>finish('worker');
      try{
        if(!channel){worker.postMessage(params);return}
        const {file}=params;
        channel.port1.onmessage=async({data:{id,asset,start,end,slot,samples}})=>{
          if(ended)return;
          try{
            if(samples){
              if(!scan||!(samples instanceof Float32Array)||samples.length>29*16000)throw Error('chunk');
              const buffer=await pool.score(slot,samples,signal);
              if(!ended)channel.port1.postMessage({id,buffer},[buffer.raw.buffer,buffer.formatted.buffer]);
              return;
            }
            let buffer;
            if(asset){
              if(!scan||asset!=='bridge')throw Error('asset');
              buffer=await cueBundle.bytes(asset,signal);
            }else{
              if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||
                end<start||end>file.size||end-start>1024*1024)throw Error('range');
              buffer=await file.slice(start,end).arrayBuffer();
              if(buffer.byteLength!==end-start)throw Error('short');
            }
            if(!ended)channel.port1.postMessage({id,buffer},[buffer]);
          }catch{
            if(ended)return;
            if(samples)channel.port1.postMessage({id,error:'pack'});
            else finish(asset?'pack':'interrupted');
          }
        };
        worker.postMessage({...params,width,file:{name:file.name,size:file.size},port:channel.port2},[channel.port2]);
      }catch{finish('worker')}
    });
  }
  function decode(params,signal,progress){
    return job('decode',{...params,channel:Number($('channel')?.value||'-1')},signal,progress);
  }
  return {standalone:true,sample:lang=>resources[lang],decode,
    review:(params,signal)=>job('review',params,signal)};
})();
function recognize(file,language,signal,progress){
  return desk.decode({file,language,action:'scan',track:Number($('tracks')?.value??-1)},signal,progress);
}
