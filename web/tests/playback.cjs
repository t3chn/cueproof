// Exercise the same fallback a user invokes by clicking a timestamp.
// Observe decoded audio in the browser only. No microphone or system capture.
const path=require('node:path'),assert=require('node:assert/strict');
const {session}=require('./session.cjs');
session(async(p,meta)=>{
  await p.evaluate(()=>{
    window.played=[];
    const start=AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start=function(...args){
      const analyser=this.context.createAnalyser();
      this.connect(analyser);
      const signal=new Float32Array(analyser.fftSize);
      const clip={seconds:this.buffer.duration,rate:this.buffer.sampleRate,peak:0,t0:this.context.currentTime};
      played.push(clip);
      const timer=setInterval(()=>{
        analyser.getFloatTimeDomainData(signal);
        for(const v of signal)clip.peak=Math.max(clip.peak,Math.abs(v));
        clip.clock=this.context.currentTime-clip.t0;
        clip.state=this.context.state;
      },35);
      this.addEventListener('ended',()=>{clearInterval(timer);clip.ended=true},{once:true});
      return start.apply(this,args);
    };
  });
  await p.click('#create');
  meta.playback={};
  for(const key of ['ac3','eac3','dca']){
    await p.setInputFiles('#movie',path.join(process.env.MEDIA,'ru-'+key+'.mka'));
    await p.selectOption('#voice','ru');
    await p.click('#scan');
    await p.waitForSelector('.draftTitle',{timeout:90000});
    assert.match(await p.innerText('#notes'),/спутник/iu);
    const n=await p.evaluate(()=>played.length);
    await p.locator('.draftLine .seek').first().click();
    await p.waitForFunction(i=>played[i]?.peak>0.001&&played[i]?.clock>0.25,n,{timeout:15000});
    const info=meta.playback[key]=await p.evaluate(i=>({
      ...played[i],muted:document.querySelector('#film').muted,
      nativeMediaError:document.querySelector('#film').error?.code||0,
      preview:document.querySelector('#previewInfo').textContent
    }),n);
    assert.equal(info.state,'running');
    assert.equal(info.muted,true);
    assert.ok(info.seconds>4&&info.seconds<7);
    assert.match(info.preview,/выбранная дорожка|selected audio track/i);
    await p.click('#wipe');
    await p.waitForFunction(i=>played[i].ended,n);
    console.log(key,info.seconds,'s',info.rate,'Hz peak',info.peak,'stop OK');
  }
}).catch(e=>{console.error(e.stack.slice(0,650));process.exitCode=1});
