// Measure one uninterrupted pass through the actual player at normal speed.
// Only the capture of the public five-hour speech recognition is reused.
const {session,check}=require('../scripts/desktop-test.cjs');
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const root='target/triage/';
const tag=process.env.LABEL||'playthrough';
assert.match(tag,/^[a-z0-9-]+$/);
const read=file=>fs.readFileSync(file,'utf8');
const out=root+tag;
const api=new Function(read('gui/alignment.js')+'\n'+read('gui/verification.js')+
  '\nreturn {readCues,inspectSpeech,prioritySpeech,playbackWindow,focusClips}')();
const speechText=read(process.env.SPEECH||root+'finalguard-speech.json');
const speech=JSON.parse(speechText);
const rows=api.readCues(read(root+'clean-voices.srt'));
const list=api.inspectSpeech(rows,speech,500,20).findings.filter(api.prioritySpeech);
const all=list.flatMap((finding,index)=>{
  const clips=api.focusClips(finding,speech.duration);
  if(!clips.length)clips.push(api.playbackWindow(finding,speech.duration));
  return clips.map((c,part)=>({index,part,...c}));
});
const brief=x=>Math.round(x*1000)/1000;
const expected=brief(all.reduce((s,c)=>s+c.end-c.start,0));
assert.ok(!fs.existsSync(out+'.json'),'Choose a fresh LABEL');
session(async p=>{
  let requests=0;
  p.on('request',r=>{if(r.url().endsWith('/listen'))requests++});
  await p.evaluate(data=>{window.recognize=async()=>JSON.parse(data)},speechText);
  await check(p,root+'voices.mp4',root+'clean-voices.srt','en',60000);
  const heading=await p.locator('#notes h2').innerText();
  assert.ok(heading.startsWith('Сначала важное: '+list.length+' из'));
  const before=await p.locator('#summary').innerText();
  await p.evaluate(()=>{
    const v=document.querySelector('#film');
    const getCount=()=>document.querySelector('#sequenceCount').innerText;
    const runs=window.playedClips=[];
    const failures=window.playIssues=[];
    v.addEventListener('playing',()=>{
      const match=getCount().match(/^Фрагмент (\d+) \/ (\d+)$/);
      if(!match){failures.push('Playing outside queue');return}
      const at=Number(match[1]);
      if(v.muted||v.volume===0||v.playbackRate!==1)failures.push('Unexpected playback settings');
      const row=document.querySelector('#notes .playingRow');
      const clip=row?.querySelector('.playingClip');
      if(!clip||document.querySelectorAll('.playingClip').length!==1)failures.push('No unique highlighted clip');
      if(at===runs.at(-1)?.at)return; // The player can resume after buffering.
      const page=Number(document.querySelector('.pager span').innerText.split('–')[0]);
      const position=[...document.querySelectorAll('#notes .finding')].indexOf(row);
      const part=Math.max(0,[...row.querySelectorAll('.focusClip')].indexOf(clip));
      runs.push({at,total:Number(match[2]),index:page-1+position,part,start:v.currentTime,wall:performance.now()});
    });
    v.addEventListener('pause',()=>{
      const row=runs.at(-1);
      if(row&&!row.end){row.end=v.currentTime;row.stop=performance.now()}
    });
    v.addEventListener('error',()=>failures.push('Media error'));
    document.querySelector('#sequencePlay').addEventListener('click',()=>{
      window.listenStart=performance.now();
    },{capture:true,once:true});
    const observer=new MutationObserver(()=>{
      if(getCount().startsWith('Прослушивание закончено')){
        window.listenEnd=performance.now();
        observer.disconnect();
      }
    });
    observer.observe(document.querySelector('#notes'),{subtree:true,childList:true});
  });
  await p.click('#sequencePlay');
  for(const n of [2,...Array.from({length:Math.floor((all.length-1)/30)},(_,i)=>(i+1)*30),all.length]){
    try{
      await p.waitForFunction(n=>window.playedClips.length>=n||window.playIssues.length||
        document.querySelector('#sequencePlay').getAttribute('aria-pressed')==='false',n,{timeout:240000,polling:500});
      const state=await p.evaluate(()=>({
        at:window.playedClips.length,issues:window.playIssues,
        seconds:Math.round((performance.now()-window.listenStart)/1000),
        counter:document.querySelector('#sequenceCount').innerText
      }));
      console.log(state.counter,state.seconds+' s');
      assert.deepEqual(state.issues,[]);
      assert.ok(state.at>=n,'Playback stopped before clip '+n);
      if(n===2||n===60)await p.screenshot({path:out+'-'+n+'.png'});
    }catch(error){
      fs.writeFileSync(out+'-stopped.json',JSON.stringify(await p.evaluate(()=>window.playedClips)));
      throw error;
    }
  }
  await p.waitForFunction(()=>window.listenEnd>0,null,{timeout:60000});
  const data=await p.evaluate(()=>({elapsedMs:Math.round(window.listenEnd-window.listenStart),
    runs:window.playedClips,issues:window.playIssues,paused:document.querySelector('#film').paused}));
  fs.writeFileSync(out+'-times.json',JSON.stringify(data.runs));
  assert.ok(data.paused);
  assert.deepEqual(data.issues,[]);
  assert.equal(data.runs.length,all.length);
  assert.equal(requests,0);
  assert.equal(await p.locator('#notes h2').innerText(),heading);
  assert.equal(await p.locator('#summary').innerText(),before);
  assert.equal(await p.locator('.playingClip,.playingRow').count(),0);
  assert.equal(await p.locator('#sequencePlay').getAttribute('aria-pressed'),'false');
  const duration=data.runs.reduce((s,c)=>s+c.end-c.start,0);
  const startOffsets=[],endOffsets=[];
  for(const [i,r] of data.runs.entries()){
    const ref=all[i];
    assert.equal(r.at,i+1);
    assert.equal(r.total,all.length);
    assert.equal(r.index,ref.index);
    assert.equal(r.part,ref.part);
    assert.ok(r.end>r.start&&r.stop>r.wall,'Incomplete playback of clip '+r.at);
    startOffsets.push(r.start-ref.start);
    endOffsets.push(r.end-ref.end);
  }
  const extent=v=>[brief(Math.min(...v)),brief(Math.max(...v))];
  const stats={audioSeconds:expected,playedSeconds:brief(duration),elapsedMs:data.elapsedMs,
    clips:all.length,rows:list.length,rate:1,requests,startOffset:extent(startOffsets),endOffset:extent(endOffsets),
    timingsSha256:createHash('sha256').update(JSON.stringify(data.runs)).digest('hex')};
  console.log(JSON.stringify(stats));
  assert.ok(startOffsets.every(x=>Math.abs(x)<.65),'Unexpected seek error');
  assert.ok(endOffsets.every(x=>x>-.12&&x<1.1),'Unexpected stop error');
  fs.writeFileSync(out+'.json',JSON.stringify(stats,null,2)+'\n',{flag:'wx'});
}).catch(e=>{console.error(e);process.exitCode=1});
