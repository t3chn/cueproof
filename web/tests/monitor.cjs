// A GitHub runner can have no physical sound card. Record the player stream
// itself in that case. Never use the microphone or system capture.
async function meter(page,selector){
  return page.locator(selector).evaluate(async film=>{
    if(typeof film.mozCaptureStream!=='function'&&typeof film.captureStream!=='function')
      throw Error('This browser has no media element capture');
    const captured=film.mozCaptureStream?.()||film.captureStream();
    let busy=false,start;
    const session={};
    window.meter=session;
    session.arm=()=>{
      if(busy)throw Error('Already recording');
      busy=true;
      start=film.currentTime;
      const track=captured.getAudioTracks()[0];
      if(!track)throw Error('No audio from the test player');
      const stream=new MediaStream([track]);
      const type=['audio/ogg;codecs=opus','audio/webm;codecs=opus'].find(t=>MediaRecorder.isTypeSupported(t));
      const recorder=new MediaRecorder(stream,{mimeType:type});
      const chunks=[];
      const done=new Promise((resolve,reject)=>{
        recorder.ondataavailable=e=>chunks.push(e.data);
        recorder.onerror=e=>reject(e.error);
        recorder.onstop=()=>resolve(new Blob(chunks,{type}));
      });
      recorder.start();
      session.finish=async()=>{
        recorder.stop();
        const file=await done;
        busy=false;
        const audio=await new OfflineAudioContext(1,48000,48000).decodeAudioData(await file.arrayBuffer());
        const pcm=audio.getChannelData(0);
        let peak=0,power=0;
        for(const v of pcm){peak=Math.max(peak,Math.abs(v));power+=v*v}
        return {type,bytes:file.size,frames:pcm.length,rate:audio.sampleRate,start,end:film.currentTime,
          peak,rms:Math.sqrt(power/pcm.length),error:film.error?.message||null};
      };
    };
    film.muted=true;
    return {tracks:captured.getAudioTracks().length};
  });
}

async function prepare(page){
  if(process.env.CUEPROOF_PLAYER_SINK!=='capture')return null;
  if(process.env.FAMILY!=='firefox'||process.argv[2]!=='--web')
    throw Error('The test recorder is limited to Firefox Web fixtures');
  await page.waitForFunction(()=>document.querySelector('#film').readyState>=1);
  const input=await meter(page,'#film');
  if(input.tracks!==1)throw Error('Expected one audio track on the fixture');
  return {
    arm:()=>page.evaluate(()=>window.meter.arm()),
    finish:async()=>{
      const sound=await page.evaluate(async()=>{
        const el=document.querySelector('#film');
        const start=el.currentTime;
        await new Promise((resolve,reject)=>{
          const limit=performance.now()+4000;
          function next(){
            if(el.currentTime>=start+.74||el.paused){resolve();return}
            if(performance.now()>limit){reject(Error('Player did not advance'));return}
            setTimeout(next,32);
          }
          next();
        });
        return window.meter.finish();
      });
      console.log('QA SINK',JSON.stringify(sound));
      if(!(sound.frames>=9600&&sound.rate===48000&&sound.peak>.02&&sound.rms>.002&&!sound.error))
        throw Error('Missing or silent player output');
    }
  };
}
module.exports={prepare};
