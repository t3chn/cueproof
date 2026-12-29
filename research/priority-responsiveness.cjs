// An extra local Chrome pass with seeks during recognition. Exclude this
// instrumented run from the sequential comparison of clean startup times.
const {session,check}=require('../scripts/desktop-test.cjs');
const {execFileSync}=require('node:child_process');
const fs=require('node:fs'),assert=require('node:assert/strict');
const root='target/triage/';
const label=process.env.LABEL||'responsiveness';
assert.match(label,/^[a-z0-9-]+$/);
const dest=root+label+'.json';
assert.ok(!fs.existsSync(dest),'Choose a fresh LABEL');
session(async (p,app)=>{
  let requests=0;
  p.on('request',r=>{if(r.url().endsWith('/listen'))requests++});
  const cdp=await p.context().browser().newBrowserCDPSession();
  const samples=[],landmarks=[],stats=fs.statSync(root+'voices.mp4');
  assert.ok(stats.size>=10000000000&&stats.blocks*512>stats.size*.99);
  const places=JSON.parse(fs.readFileSync('target/corpus/en-vox.json','utf8'));
  const tests=[[.05,1],[.45,921],[.85,1842]];
  await p.evaluate(()=>{
    const late=[],long=[];
    let t=performance.now();
    const clock=setInterval(()=>{
      const now=performance.now();
      late.push(Math.max(0,Math.round(now-t-100)));
      t=now;
    },100);
    const observer=new PerformanceObserver(list=>{
      for(const entry of list.getEntries())long.push(Math.round(entry.duration));
    });
    observer.observe({type:'longtask'});
    window.readTiming=()=>{
      clearInterval(clock);
      observer.disconnect();
      late.sort((a,b)=>a-b);
      return {ticks:late.length,p99:late[Math.ceil(late.length*.99)-1],max:late.at(-1),
          longTasksMs:long,foreground:document.visibilityState==='visible'};
    };
  });
  const begin=Date.now();
  async function sample(){
    const {processInfo}=await cdp.send('SystemInfo.getProcessInfo');
    const ids=[app.pid,...processInfo.map(x=>x.id)];
    // Only the app and this launch of Chrome. Avoid listing other processes.
    const list=execFileSync('/bin/ps',['-o','pid=,rss=','-p',ids.join(',')],{encoding:'utf8'});
    let appKiB=0,chromeKiB=0;
    for(const line of list.trim().split('\n')){
      const [id,rss]=line.trim().split(/\s+/).map(Number);
      if(id===app.pid)appKiB=rss;
      else chromeKiB+=rss;
    }
    assert.ok(appKiB>0&&chromeKiB>0);
    const position=await p.locator('#progress').evaluate(el=>el.hidden?-1:el.position);
    samples.push({ms:Date.now()-begin,appMiB:Math.round(appKiB/1024),chromeMiB:Math.round(chromeKiB/1024),position});
    if(samples.length%30===1)console.log(samples.at(-1));
    const test=tests[landmarks.length];
    if(!test||position<test[0]||position>=1)return;
    const index=test[1];
    const at=places[index-1].begin+.3;
    const reading=await p.locator('#film').evaluate(async(video,target)=>{
      if(!video.getClientRects().length||document.hidden)throw Error('Player is hidden');
      const t0=performance.now();
      const timeout=new Promise((_,reject)=>setTimeout(()=>reject(Error('Playback timed out')),10000));
      const done=(async()=>{
        video.muted=true;
        const seek=new Promise(resolve=>video.addEventListener('seeked',()=>resolve(performance.now()),{once:true}));
        video.currentTime=target;
        const t1=await seek;
        await video.play();
        const start=performance.now();
        const frame=await new Promise(resolve=>video.requestVideoFrameCallback((_,v)=>resolve(v.mediaTime)));
        const display=performance.now();
        await new Promise(resolve=>setTimeout(resolve,650));
        video.pause();
        return {seekMs:Math.round(t1-t0),playMs:Math.round(start-t0),frameMs:Math.round(display-t0),
                frame,end:video.currentTime,stillScanning:!document.querySelector('#progress').hidden};
      })();
      return Promise.race([done,timeout]);
    },at);
    assert.ok(Math.abs(reading.frame-at)<.6&&reading.end>at+.25&&reading.stillScanning);
    landmarks.push({index,at,position,...reading});
    console.log('While listening',landmarks.at(-1));
  }
  await sample();
  let pending=null,error;
  const timer=setInterval(()=>{
    if(!pending&&!error)pending=sample().catch(e=>{error=e}).finally(()=>{pending=null});
  },1800);
  try{
    await check(p,root+'voices.mp4',root+'clean-voices.srt','en',1500000);
  }finally{
    clearInterval(timer);
    await pending;
  }
  if(error)throw error;
  const elapsedMs=Date.now()-begin;
  await sample();
  const appTiming=await p.evaluate(()=>window.readTiming());
  const filters=await p.locator('#notes .filters button').allInnerTexts();
  assert.equal(requests,1070);
  assert.equal(filters[1],'Сначала важное 337');
  assert.ok(appTiming.foreground&&appTiming.ticks>500);
  assert.deepEqual(landmarks.map(x=>x.index),[1,921,1842]);
  const peaks={peakAppMiB:Math.max(...samples.map(x=>x.appMiB)),peakChromeMiB:Math.max(...samples.map(x=>x.chromeMiB))};
  const result={elapsedMs,requests,filters,landmarks,appTiming,...peaks,samples};
  fs.writeFileSync(dest,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  console.log({elapsedMs,requests,peaks,ticks:appTiming.ticks,p99:appTiming.p99,max:appTiming.max});
}).catch(e=>{console.error(e);process.exitCode=1});
