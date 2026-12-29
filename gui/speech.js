// All model data and decoders come from the local distribution.
async function recognize(file, language, signal, progress) {
  const {Input,ALL_FORMATS,BlobSource,AudioBufferSink}=Mediabunny;
  const input=new Input({formats:ALL_FORMATS,source:new BlobSource(file)});
  let model, pending, failure;
  const words=[];
  function stop(){
    failure=new Error('speech');
    pending?.reject(failure);
    model?.worker.terminate();
  }
  signal.addEventListener('abort',stop,{once:true});
  function wait(action){
    if(failure) throw failure;
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{reject(new Error('timeout'));},90000);
      pending={resolve(){clearTimeout(timer);resolve()},reject(e){clearTimeout(timer);reject(e)}};
      action();
    });
  }
  try {
    const audio=await input.getPrimaryAudioTrack();
    if(!audio) throw new Error('noaudio');
    if(!await audio.canDecode()) throw new Error('codec');
    const duration=await input.computeDuration();
    if(!Number.isFinite(duration)||duration<=0)throw new Error("media");
    const source=new AudioBufferSink(audio);
    const rate=await audio.getSampleRate();
    if(rate<16000) throw new Error('rate');
    signal.throwIfAborted();
    const pack=document.getElementById('pack-'+language).textContent;
    const chunks=[];
    for(let n=0;n<pack.length;n+=1048576){
      const part=pack.slice(n,n+1048576);
      if(Uint8Array.fromBase64)chunks.push(Uint8Array.fromBase64(part));
      else {
        const text=atob(part);
        const bytes=new Uint8Array(text.length);
        for(let k=0;k<text.length;k++) bytes[k]=text.charCodeAt(k);
        chunks.push(bytes);
      }
      if(n%8388608===0)await new Promise(resolve=>setTimeout(resolve,0));
      signal.throwIfAborted();
    }
    const blob=new Blob(chunks);
    chunks.length=0;
    model=new Vosk.Model(blob,-1);
    model.worker.addEventListener('error',stop);
    model.on('error',stop);
    await wait(()=>model.on('load',msg=>msg.result?pending.resolve():stop()));
    const rec=new model.KaldiRecognizer(rate);
    rec.setWords(true);
    rec.on('result',msg=>{
      for(const w of msg.result.result||[])words.push(w);
      pending.resolve();
    });
    rec.on('partialresult',()=>pending.resolve());
    rec.on('error',stop);
    const block=new Float32Array(rate);
    let cursor=0,used=0;
    for await(const {buffer,timestamp} of source.buffers()){
      signal.throwIfAborted();
      if(buffer.sampleRate!==rate) throw new Error('rate');
      const position=Math.round(timestamp*rate);
      const channels=Array.from({length:buffer.numberOfChannels},(_,i)=>buffer.getChannelData(i));
      if(position>cursor+rate*600) throw new Error('gap');
      while(cursor<position+buffer.length){
        const offset=cursor-position;
        const size=Math.min(rate-used,offset<0?-offset:buffer.length-offset);
        block.fill(0,used,used+size);
        if(offset>=0) for(const channel of channels){
          for(let i=0;i<size;i++)block[used+i]+=channel[offset+i]/channels.length;
        }
        used+=size;
        cursor+=size;
        if(used===rate){
          await wait(()=>rec.acceptWaveformFloat(block,rate));
          used=0;
          progress(cursor/rate,duration);
        }
      }
    }
    if(used)await wait(()=>rec.acceptWaveformFloat(block.subarray(0,used),rate));
    await wait(()=>rec.retrieveFinalResult());
    if(!cursor || cursor/rate>duration+3)throw new Error('gap');
    if(!words.length) throw new Error('silent');
    return {words,duration,audioEnd:cursor/rate};
  } finally {
    signal.removeEventListener('abort',stop);
    model?.worker.terminate();

    input.dispose();
  }
}
