// Listen through every extra clip on the original large movie at normal speed.
// A transcript replay bypasses only the ASR invocation. No model requests.
const {session,check}=require('../scripts/desktop-test.cjs');
const {api,marks,spans}=require('./text-clips.cjs');
const {sha}=require('./text-ranker.cjs');
const fs=require('node:fs'),assert=require('node:assert/strict');
const label=process.env.LABEL||'more-playback';
assert.match(label,/^[a-z0-9-]+$/);
const out='target/connectors/'+label,source='target/triage/';
const speechPath=process.env.SPEECH||source+'connfinal-speech.json';
const speechJSON=fs.readFileSync(speechPath,'utf8'),speech=JSON.parse(speechJSON);
assert.equal(sha(JSON.stringify([speech.words,speech.formatted])),require('./2026-12-28-listening.json').wordsSha256);
const movie=source+'voices.mp4';
assert.ok(fs.statSync(movie).size>10e9);
assert.ok(!fs.existsSync(out+'.json'));
const cues=api.readCues(fs.readFileSync(source+'clean-voices.srt','utf8'));
const list=api.inspectSpeech(cues,speech,500,20).findings.filter(f=>api.isDispute(f)&&
  !api.prioritySpeech(f)&&api.classifyText(f,'en').verdict==='check');
assert.equal(list.length,45);
const expected=list.flatMap((f,i)=>spans(f,speech.duration).now.map(({start,end},part)=>({i,part,start,end})));
assert.equal(expected.length,65);
session(async p=>{
  let requests=0;
  p.on('request',r=>{if(/\/listen$|\/connectors\/(?!providers)/.test(r.url()))requests++});
  await p.evaluate(data=>{window.recognize=async()=>JSON.parse(data)},speechJSON);
  await check(p,movie,source+'clean-voices.srt','en',60000);
  const key=p.locator('.filters button').filter({hasText:/Сначала важное/});
  assert.equal(await key.innerText(),'Сначала важное 337');
  for(const [selector,n] of [['#askText',337],['#reviewOthers',1294]]){
    await p.click(selector);
    await p.waitForSelector('.modelItem');
    assert.equal(await p.inputValue('#modelProvider'),'builtin');
    assert.equal(await p.innerText('.modelSummary b'),'Выбрано '+n+' из '+n);
    await p.click('.modelSend');
    await p.waitForSelector('#modelDialog',{state:'detached'});
  }
  const tab=p.locator('.filters button').filter({hasText:/Вне основного списка/});
  assert.equal(await tab.innerText(),'Вне основного списка 45');
  await tab.click();
  const status=await p.innerText('#modelResult');
  assert.equal(await p.locator('#save').isDisabled(),true);
  await p.evaluate(()=>{
    const v=document.querySelector('#film');
    const history=window.extras=[];
    const issues=window.faults=[];
    const text=()=>document.querySelector('#sequenceCount').innerText;
    v.addEventListener('playing',()=>{
      const m=text().match(/^Фрагмент (\d+) \/ (\d+)$/);
      if(!m)return issues.push('No clip count');
      const order=Number(m[1]);
      if(order===history.at(-1)?.order)return;
      const current=document.querySelector('#notes .playingRow');
      const action=current?.querySelector('.playingClip');
      if(!current||!action)return issues.push('No current finding');
      if(v.volume===0||v.muted||v.playbackRate!==1)issues.push('Unexpected player settings');
      const from=Number(document.querySelector('.pager span').textContent.split('–')[0])-1;
      const i=from+[...document.querySelectorAll('#notes .finding')].indexOf(current);
      const part=Math.max(0,[...current.querySelectorAll('.focusClip')].indexOf(action));
      history.push({order,i,part,total:Number(m[2]),start:v.currentTime});
    });
    v.addEventListener('pause',()=>{
      const c=history.at(-1);
      if(c&&!c.end)c.end=v.currentTime;
    });
    v.addEventListener('error',()=>issues.push('Player error'));
    window.started=performance.now();
    document.querySelector('#sequencePlay').click();
  });
  for(const n of [1,15,30,45,60,65]){
    await p.waitForFunction(n=>window.extras.length>=n||window.faults.length||
      document.querySelector('#sequencePlay').getAttribute('aria-pressed')!=='true',n,{timeout:180000,polling:500});
    const point=await p.evaluate(()=>({n:window.extras.length,faults:window.faults,sec:Math.round((performance.now()-window.started)/1000)}));
    assert.deepEqual(point.faults,[]);
    assert.ok(point.n>=n);
    console.log(point);
    if(n===1||n===60)await p.screenshot({path:out+'-'+n+'.png'});
  }
  await p.waitForFunction(()=>document.querySelector('#sequenceCount').innerText.startsWith('Прослушивание закончено'),
    null,{timeout:45000});
  const {elapsedMs,played,faults,paused}=await p.evaluate(()=>({elapsedMs:Math.round(performance.now()-window.started),
    played:window.extras,faults:window.faults,paused:document.querySelector('#film').paused}));
  fs.writeFileSync(out+'-times.json',JSON.stringify(played));
  assert.ok(paused);
  assert.deepEqual(faults,[]);
  assert.equal(requests,0);
  assert.equal(played.length,expected.length);
  assert.equal(await p.innerText('#modelResult'),status);
  assert.ok(await p.locator('#save').isDisabled());
  assert.equal(await key.innerText(),'Сначала важное 337');
  for(const [position,r] of played.entries()){
    const e=expected[position];
    assert.deepEqual([r.order,r.i,r.part,r.total],[position+1,e.i,e.part,expected.length]);
    assert.ok(r.end>r.start);
    assert.ok(Math.abs(r.start-e.start)<.65&&r.end-e.end>-.12&&r.end-e.end<1.1,JSON.stringify([r,e]));
  }
  let words=0;
  for(const [i,f]of list.entries()){
    for(const [a,b]of marks(f)){
      assert.ok(played.some(k=>k.i===i&&k.start*1000<=a&&k.end*1000>=b),'Word outside playback at position '+(i+1));
      words++;
    }
  }
  assert.equal(words,64);
  const result={clips:played.length,rows:list.length,words,requests,elapsedMs,rate:1,timingsSha256:sha(JSON.stringify(played))};
  fs.writeFileSync(out+'.json',JSON.stringify(result)+'\n',{flag:'wx'});
  console.log(result);
}).catch(e=>{console.error(e);process.exitCode=1});
