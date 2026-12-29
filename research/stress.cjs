const {session,check}=require('../scripts/desktop-test.cjs');
const {execFileSync}=require('node:child_process');
const fs=require('node:fs');
const assert=require('node:assert/strict');

session(async(p,app)=>{
 const name=process.argv[3]||'talk-1h';
 const prefix='target/stress/'+name;
 const stats=fs.statSync(prefix+'.mp4');
 const voices=name==='voices';
 let requests=0;
 p.on('request',r=>{if(r.url().endsWith('/listen'))requests++});
 const cd=await p.context().browser().newBrowserCDPSession();
 const start=Date.now();
 const points=[];
 let sampling=false;
 async function sample(){
  if(sampling)return;
  sampling=true;
  try{
    const {processInfo}=await cd.send('SystemInfo.getProcessInfo');
    const ids=processInfo.map(x=>x.id);
    const rss=execFileSync('/bin/ps',['-o','pid=,rss=','-p',[app.pid,...ids].join(',')],{encoding:'utf8'});
    let appMiB=0,browserMiB=0;
    for(const row of rss.trim().split('\n')){
      const [pid,kb]=row.trim().split(/\s+/).map(Number);
      if(pid===app.pid)appMiB=kb/1024;else browserMiB+=kb/1024;
    }
    const ui=await p.evaluate(()=>({
      progress:document.querySelector('progress').position,
      status:document.querySelector('#status').innerText,
      lag:window.maxLag,heap:Math.round(performance.memory.usedJSHeapSize/1048576)
    }));
    points.push({sec:+((Date.now()-start)/1000).toFixed(2),appMiB:Math.round(appMiB),browserMiB:Math.round(browserMiB),...ui});
    if(points.length%10===1)console.log(points.at(-1));
  }finally{sampling=false}
 }
 await p.evaluate(()=>{
   let t=performance.now();
   window.maxLag=0;
   setInterval(()=>{const n=performance.now();window.maxLag=Math.max(window.maxLag,Math.round(n-t-100));t=n},100);
 });
 await sample();
 const timer=setInterval(()=>sample().catch(e=>console.error(e.message)),1800);
 try{
   const report=await check(p,prefix+'.mp4',prefix+'.srt',voices?'en':'ru',1800000);
   const elapsed=(Date.now()-start)/1000;
   await sample();
   const summary={name,bytes:stats.size,allocated:stats.blocks*512,elapsed,first:report.slice(0,200),
     peakAppMiB:Math.max(...points.map(s=>s.appMiB)),peakChromeMiB:Math.max(...points.map(s=>s.browserMiB)),
     last:points.at(-1),points};
   fs.writeFileSync(prefix+'-'+(process.env.LABEL||'run')+'.json',JSON.stringify(summary,null,2));
   console.log('finished',elapsed,summary.peakAppMiB,summary.peakChromeMiB,summary.last);
   assert(points.some(s=>s.progress>.8));
   const duration=await p.locator('video').evaluate(v=>v.duration);
   const expectedDuration=voices?fs.statSync('target/corpus/en-vox.pcm').size/32000:Number(name.match(/([0-9]+)h/)[1])*3600;
   assert(Math.abs(duration-expectedDuration)<.15);
   if(voices){
     const cues=JSON.parse(fs.readFileSync('target/corpus/en-vox.json'));
     const rows=p.locator('#notes .finding');
     const filter=re=>p.getByRole('button',{name:re});
     summary.duration=duration;
     summary.total=await p.locator('#summary').innerText();
     summary.filters=await p.locator('#notes .filters button').allInnerTexts();
     summary.requests=requests;
     assert(summary.total.includes('/ 1842'));
     const keyDifferences=filter(/^Сначала важное /);
     summary.defaultPriority=await keyDifferences.getAttribute('aria-pressed')==='true';
     assert.ok(summary.defaultPriority,'The long report should start on its short list');
     await keyDifferences.click();
     assert.ok((await p.locator('#notes').innerText()).includes('73001'));
     const peaks=p.locator('#peaks');
     summary.landmarks=[];
     for(const index of [1,921,1842]){
       const cue=cues[index-1];
       await p.locator('video').evaluate((v,t)=>{v.currentTime=t},cue.begin);
       await p.waitForFunction(t=>{
          const v=document.querySelector('video');
          return Math.abs(v.currentTime-t)<.1&&!v.seeking;
       },cue.begin);
       await peaks.press('Enter');
       const label=await p.locator('.finding:has(.seek:focus)').innerText();
       assert.ok(label.includes('#'+index+' '),label.slice(0,100));
       const planted='7300'+(summary.landmarks.length+1);
       assert.ok(label.includes(planted)&&label.includes('Проверьте число'));
       summary.landmarks.push({index,seconds:cue.begin,planted});
     }
     await p.locator('.seek:focus').click();
     await p.waitForFunction(t=>{
        const video=document.querySelector('video');
        return !video.paused && video.currentTime>t-2 && !video.seeking;
     },cues.at(-1).begin);
     await p.locator('video').evaluate(v=>v.pause());
     await p.screenshot({path:prefix+'-end.png'});
     const recheck=Date.now();
     await p.setInputFiles('#subtitle','target/stress/clean-voices.srt');
     await p.click('#scan');
     await p.waitForSelector('#notes h2');
     summary.recheckMs=Date.now()-recheck;
     summary.newRequests=requests-summary.requests;
     summary.clean=await p.locator('#summary').innerText();
     summary.cleanFilters=await p.locator('#notes .filters button').allInnerTexts();
     assert.equal(summary.newRequests,0);
     assert.ok(summary.clean.includes('/ 1842'));
     assert.ok(await rows.count()>0);
     await p.locator('#notes .pager').first().getByRole('button',{name:'Конец'}).click();
     assert.ok(!(await p.locator('#notes').innerText()).includes('73003'));
     await filter(/^Все /).click();
     await p.locator('#notes .pager').first().getByRole('button',{name:'Конец'}).click();
     assert.ok(!(await p.locator('#notes').innerText()).includes('73003'));
     const audible=p.locator('.finding .wordAudio');
     assert.ok(await audible.count()>0);
     await audible.last().click();
     await p.waitForFunction(t=>{
        const v=document.querySelector('video');
        return !v.paused&&!v.seeking&&v.currentTime>=t-600;
     },duration);
     summary.wordPlayback=await p.locator('video').evaluate(v=>{v.pause();return v.currentTime});
     assert.equal(requests,summary.requests);
     fs.writeFileSync(prefix+'-'+(process.env.LABEL||'run')+'.json',JSON.stringify(summary,null,2));
     console.log('Five-hour audit passed',summary.total,summary.filters,summary.landmarks,summary.recheckMs,'ms replay',summary.newRequests,'new windows');
     if(process.env.SECOND_PASS){
       const target=prefix+'-'+(process.env.LABEL||'run')+'.json';
       // Preserve the first pass measurements before optional work starts.
       summary.points=points.slice();
       const again=Date.now();
       await p.setInputFiles('#subtitle',prefix+'.srt');
       await p.click('#scan');
       await p.waitForSelector('#notes h2');
       assert.equal(requests,summary.requests);
       const reuseMs=Date.now()-again;
       await keyDifferences.click();
       const button=p.locator('#verify');
       const eligible=Number((await button.innerText()).match(/\((\d+)\)/)[1]);
       const before=requests, mark=Date.now(), base=points.length;
       const marked=Number((await keyDifferences.innerText()).match(/\d+/)[0]);
       assert.ok(eligible>0&&eligible<=marked);
       console.log('Starting optional Whisper pass',eligible,'of',marked);
       await button.click();
       await p.waitForFunction(()=>!document.querySelector('#scan').disabled,null,{timeout:1800000});
       const follow=summary.whisper={
         reuseMs,marked,eligible,seconds:(Date.now()-mark)/1000,requests:requests-before,
         finished:await button.isHidden(),
         peakAppMiB:Math.max(0,...points.slice(base).map(s=>s.appMiB)),
         peakChromeMiB:Math.max(0,...points.slice(base).map(s=>s.browserMiB)),
         summary:await p.locator('#summary').innerText(),
         filters:await p.locator('#notes .filters button').allInnerTexts(),
         planted:[],
       };
       fs.writeFileSync(target,JSON.stringify(summary,null,2));
       console.log('Second pass',JSON.stringify(follow));
       assert.ok(follow.finished);
       assert.ok(follow.requests>0&&follow.requests<=eligible);
       await filter(/^Все /).click();
       for(const {index,seconds,planted} of summary.landmarks){
         await p.locator('video').evaluate((v,t)=>{v.currentTime=t},seconds);
         await p.waitForFunction(t=>{
           const v=document.querySelector('video');
           return Math.abs(v.currentTime-t)<.1&&!v.seeking;
         },seconds);
         await peaks.press('Enter');
         const row=p.locator('.finding:has(.seek:focus)');
         assert.ok((await row.innerText()).includes(planted));
         const verdict=await row.locator('.conclusion').allInnerTexts();
         follow.planted.push({index,verdict:verdict[0]||'skipped'});
       }
       const agree=filter(/^Важное по двум моделям /);
       if(await agree.count()){
         await agree.click();
         follow.header=await p.locator('#notes h2').innerText();
         assert.ok(await p.locator('.finding .conclusion').count());
         assert.equal(await agree.getAttribute('aria-pressed'),'true');
       }
       fs.writeFileSync(target,JSON.stringify(summary,null,2));
       console.log('Checked landmarks',JSON.stringify(follow.planted));
     }
     return;
   }
   await p.locator('video').evaluate(v=>{v.currentTime=v.duration-9;});
   await p.waitForFunction(()=>{const v=document.querySelector('video');return v.currentTime>v.duration-10&&!v.seeking});
   const lastPage=p.locator('#notes .pager').first().getByRole('button',{name:'Дальше'});
   let pages=1;
   while(await lastPage.count() && await lastPage.isEnabled()){
     await lastPage.click();
     assert(++pages<=100);
   }
   const last=await p.locator('#notes .finding').allInnerTexts();
   const expected=[
     /дорогие друзья/i,
     /Девятнадцатого июля/i,
     /Совсем другой текст для проверки/i
   ];
   const matches=expected.map(re=>last.find(line=>re.test(line)));
   summary.lastPage=last;
   summary.matches=matches;
   summary.pages=pages;
   summary.total=await p.locator('#summary').innerText();
   summary.duration=duration;
   fs.writeFileSync(prefix+'-'+(process.env.LABEL||'run')+'.json',JSON.stringify(summary,null,2));
   await p.screenshot({path:prefix+'-end.png'});
   console.log(summary.total,pages,matches);
   const hours=Math.round(duration/3600);
   assert(matches[0]?.includes('▶ 0'+(hours-1)+':58:34'));
   assert(matches[1]?.includes('▶ 0'+(hours-1)+':58:48'));
   assert(matches[2]?.includes('▶ 0'+(hours-1)+':59:50'));
   assert(matches[0]?.includes('Речь без субтитров'));
   assert(matches[1]?.includes('синхронизацию'));
   assert(matches[2]?.includes('Слова отличаются'));
 }finally{clearInterval(timer)}
}).catch(e=>{console.error(e);process.exitCode=1});
