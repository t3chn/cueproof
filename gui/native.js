// The fragment is local to the tab and never sent in URLs or referrers.
const desk = (()=>{
  const key=location.hash.slice(1)||history.state?.key||'';
  // Preserve only the handoff flag on reload. Never persist the report or its receipt.
  const offered=history.state?.key===key&&history.state?.usageOffered===true;
  history.replaceState({key,usageOffered:offered},'',location.pathname);
  let build=null;
  // A separate streaming request ends with the tab, including on a forced
  // close where neither sendBeacon nor an unload handler is reliable.
  let view=null;
  async function watch(){
    if(view)return;
    const current=view=new AbortController();
    for(let retry=0;retry<4&&!current.signal.aborted;retry++){
      try{
        const response=await fetch('/watch',{method:'POST',headers:{'X-Cueproof':key},
          credentials:'omit',redirect:'error',signal:current.signal});
        if(!response.ok)break;
        build=Object.freeze({version:response.headers.get('x-cueproof-version'),
          platform:response.headers.get('x-cueproof-platform')});
        const stream=response.body.getReader();
        while(!(await stream.read()).done)retry=0;
      }catch{if(current.signal.aborted)return}
      await new Promise(resolve=>setTimeout(resolve,500));
    }
    if(view===current){
      view=null;
      $('status').textContent=t('Reopen Cueproof to start a new local session.','Откройте Cueproof заново, чтобы начать проверку.');
    }
  }
  watch();
  window.addEventListener('pageshow',watch);
  window.addEventListener('pagehide',()=>{view?.abort();view=null});

  function job(script, params,signal,onprogress){
    return new Promise((resolve,reject)=>{
      signal.throwIfAborted();
      const worker=new Worker('/'+script+'.js');
      const finish=(error,result)=>{
        signal.removeEventListener('abort',abort);
        worker.terminate();
        if(error)reject(new Error(error));
        else resolve(result);
      };
      const abort=()=>finish('cancelled');
      signal.addEventListener('abort',abort,{once:true});
      worker.onmessage=({data})=>{
        if('progress' in data)onprogress?.(data.progress,data.total,data);
        else finish(data.error,data.result);
      };
      worker.onerror=()=>finish('worker');
      try{worker.postMessage(params)}catch{finish('worker')}
    });
  }
  const decode=(params,signal,progress)=>job('decode',{...params,key,
    channel:Number($('channel')?.value||'-1')},signal,progress);
  async function connector(action,body={},signal){
    const response=await fetch('/connectors/'+action,{method:'POST',headers:{
      'X-Cueproof':key,'Content-Type':'application/json'},
      credentials:'omit',redirect:'error',signal,body:JSON.stringify(body)});
    const value=await response.json().catch(()=>null);
    if(!response.ok||!value)throw Error(value?.error||'session');
    return value;
  }
  async function sample(language,signal){
    const stem='satellite-'+language;
    const res=await fetch('/'+stem+'.wav',{signal:signal,credentials:'omit',redirect:'error'});
    if(!res.ok)throw Error('pack');
    return res.blob();
  }
  return {get build(){return build},sample,decode,connector,review:(params,signal)=>job('review',params,signal)};
})();

async function recognize(file,language,signal,progress){
  return desk.decode({file,language,action:'scan',track:Number($('tracks')?.value??-1)},signal,progress);
}
