// Use only the reproducible local VoxPopuli test movie and subtitle fixtures.
// Capture the public word timings for paired replay. Do not persist media or request headers.
const {session,check}=require('../scripts/desktop-test.cjs');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const tag=process.env.LABEL||'trial', large=process.env.LARGE==='1';
assert.ok(/^[a-z0-9-]+$/.test(tag));
const root='target/triage/', movie=root+(large?'voices':'small')+'.mp4';
const out=root+tag+'-ui.json';
assert.ok(!fs.existsSync(out),'Choose a fresh LABEL');
const median=xs=>[...xs].sort((a,b)=>a-b)[Math.floor(xs.length/2)];
session(async p=>{
  const sample=fs.statSync(movie);
  const voices=JSON.parse(fs.readFileSync('target/corpus/en-vox.json','utf8'));
  assert.equal(voices.length,1842);
  assert.ok(sample.blocks*512>=sample.size*.99);
  if(large)assert.ok(sample.size>10000000000);
  const entry={movie:path.basename(movie),size:sample.size,physicalBytes:sample.blocks*512};
  let requests=0;
  p.on('request',r=>{if(r.url().endsWith('/listen'))requests++});
  await p.evaluate(()=>{
    // Only capture the word list going to the alignment worker.
    const send=Worker.prototype.postMessage;
    window.queueTimes=[];
    window.queueChecks=[];
    Worker.prototype.postMessage=function(x,...args){
      if(x.cues?.length===1842&&x.speech?.duration>18000){
        const start=performance.now();
        window.queueWords=x.speech;
        this.addEventListener('message',e=>{
          if(e.data.result)window.queueTimes.push(Math.round(performance.now()-start));
        },{once:true});
      }
      if(x.action==='verify')this.addEventListener('message',e=>{
        if(e.data.check)window.queueChecks.push(e.data.check);
      });
      return send.call(this,x,...args);
    };
  });
  const filters=async()=>p.locator('#notes .filters button').allInnerTexts();
  const key=p.getByRole('button',{name:/^Сначала важное /});
  const save=()=>fs.writeFileSync(out,JSON.stringify(entry,null,2)+'\n');
  const ticker=setInterval(()=>p.locator('#status').innerText().then(x=>console.log(x.slice(0,95))).catch(()=>{}),30000);
  try{
    const begin=Date.now();
    await check(p,movie,root+'clean-voices.srt','en',1800000);
    entry.elapsedMs=Date.now()-begin;
    entry.requests=requests;
    entry.summary=await p.locator('#summary').innerText();
    entry.filters=await filters();
    entry.startOnKey=await key.getAttribute('aria-pressed')==='true';
    console.log('Original captions',entry.elapsedMs,entry.requests,entry.filters);
    const raw=await p.evaluate(()=>JSON.stringify(window.queueWords));
    const speech=JSON.parse(raw);
    assert.ok(speech.words.length>38000&&speech.formatted.length>37000);
    assert.match(entry.summary,/\/ 1842/);
    entry.duration=speech.duration;
    entry.wordHash=createHash('sha256').update(JSON.stringify([speech.words,speech.formatted])).digest('hex');
    if(process.env.CAPTURE==='1')fs.writeFileSync(root+tag+'-speech.json',raw,{flag:'wx'});
    save();
    assert.equal(entry.requests,1070);
    assert.ok(entry.startOnKey);
    assert.ok(Math.abs(speech.duration-18484.447)<.15);
    await p.screenshot({path:root+tag+'-start.png'});
    const focal=p.locator('.focusClip').first();
    if(process.env.FOCUS==='1'){
      assert.ok(await focal.count());
      entry.listen=await p.locator('.clipTotal').innerText();
      const caption=await focal.innerText();
      const title=await focal.getAttribute('title');
      const [,h,m,s]=title.match(/(\d+):(\d+):(\d+\.\d+)/);
      const expected=Number(h)*3600+Number(m)*60+Number(s);
      const len=Number(caption.match(/(\d+) с/)[1]);
      await focal.click();
      await p.waitForFunction(()=>{const v=document.querySelector('video');return !v.paused&&!v.seeking},null,{timeout:12000});
      const actual=await p.locator('video').evaluate(v=>v.currentTime);
      assert.ok(Math.abs(actual-expected)<.65);
      await p.waitForFunction(()=>document.querySelector('video').paused,null,{timeout:(len+3)*1000});
      const end=await p.locator('video').evaluate(v=>v.currentTime);
      assert.ok(Math.abs(end-expected-len)<1.1);
      entry.clip={caption,expected,actual,end};
      assert.equal(requests,entry.requests);
      await p.locator('#review').scrollIntoViewIfNeeded();
      await p.evaluate(()=>document.getElementById('review').scrollIntoView({block:'start'}));
      await p.screenshot({path:root+tag+'-focus.png'});
      save();
    }
    if(process.env.TAIL==='1'){
      // This source caption ends in "we will". Check that the raw
      // utterance is reachable from the existing line's edit control.
      const at=voices[1637].begin;
      const video=p.locator('video');
      await video.evaluate((v,t)=>{v.currentTime=t},at);
      await p.waitForFunction(t=>{const v=document.querySelector('video');return !v.seeking&&Math.abs(v.currentTime-t)<.1},at);
      await p.locator('#peaks').press('Enter');
      const tail=p.locator('.finding:has(.seek:focus)');
      assert.match(await tail.innerText(),/#1638 ·/);
      assert.match(await tail.innerText(),/конец фразы/);
      assert.match(await tail.innerText(),/lose/);
      const play=tail.locator('.focusClip');
      assert.equal(await play.count(),1);
      await play.click();
      await p.waitForFunction(()=>{const v=document.querySelector('video');return !v.paused&&!v.seeking},null,{timeout:12000});
      const start=await video.evaluate(v=>v.currentTime);
      assert.ok(start<16474.883&&start>16473);
      await p.waitForFunction(()=>document.querySelector('video').paused,null,{timeout:6000});
      const end=await video.evaluate(v=>v.currentTime);
      assert.ok(end>=16475.02&&end<16477);
      entry.ending={index:1638,start,end};
      const row=p.locator('.finding').filter({hasText:/#1638 ·/});
      await row.evaluate(x=>x.scrollIntoView({block:'center'}));
      await p.screenshot({path:root+tag+'-ending.png'});
      assert.equal(requests,entry.requests);
      save();
    }
    if(process.env.CHECKS==='1'){
      const t=Date.now();
      await p.click('#verify');
      await p.waitForFunction(()=>!document.querySelector('#scan').disabled,null,{timeout:1800000});
      const checks=await p.evaluate(()=>JSON.stringify(window.queueChecks));
      entry.whisper={elapsedMs:Date.now()-t,requests:requests-entry.requests,filters:await filters()};
      assert.equal(JSON.parse(checks).length,entry.whisper.requests);
      assert.ok(entry.whisper.requests>0);
      console.log('Rechecked',entry.whisper);
      if(process.env.CAPTURE==='1')fs.writeFileSync(root+tag+'-checks.json',checks,{flag:'wx'});
      save();
    }
    const old=requests;
    entry.warm=[];
    for(let i=0;i<11;i++){
      const edited=i%2===0;
      const base=Date.now();
      await p.setInputFiles('#subtitle',root+(edited?'voices':'clean-voices')+'.srt');
      await p.click('#scan');
      await p.waitForSelector('#notes h2');
      entry.warm.push(Date.now()-base);
      if(i===0)entry.edited=await filters();
      if(i===1&&!entry.whisper)assert.deepEqual(await filters(),entry.filters);
      assert.equal(requests,old);
    }
    entry.warmMedian=median(entry.warm);
    entry.workerMs=await p.evaluate(()=>window.queueTimes);
    assert.equal(entry.workerMs.length,12);
    entry.workerMedian=median(entry.workerMs.slice(1));
    entry.newRequests=requests-old;
    save();
    await key.click();
    entry.markers=[];
    for(const [index,expected] of [[1,'73001'],[921,'73002'],[1842,'73003']]){
      const time=voices[index-1].begin;
      await p.locator('video').evaluate((v,t)=>{v.currentTime=t},time);
      await p.waitForFunction(t=>{const v=document.querySelector('video');return !v.seeking&&Math.abs(v.currentTime-t)<.1},time);
      await p.locator('#peaks').press('Enter');
      const selected=p.locator('.finding:has(.seek:focus)');
      const text=await selected.innerText();
      assert.ok(text.includes('#'+index+' ')&&text.includes(expected)&&text.includes('Проверьте число'));
      entry.markers.push(index);
      if(index===1842){
        await selected.locator('.seek').click();
        await p.waitForFunction(t=>{const v=document.querySelector('video');return !v.paused&&!v.seeking&&v.currentTime>t-2},time);
        entry.playback=await p.locator('video').evaluate(v=>{v.pause();return v.currentTime});
      }
    }
    assert.equal(requests,old);
    await p.screenshot({path:root+tag+'-end.png'});
    save();
    console.log('SRT replay median',entry.warmMedian,'ms, worker',entry.workerMedian,'ms, checks',entry.markers);
  }finally{clearInterval(ticker)}
}).catch(e=>{console.error(e);process.exitCode=1});
