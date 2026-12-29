// Optional local Whisper follow-up. Replay the original first pass, then run
// actual audio inference on the same 47 undecided lines in the packed app.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {session,check}=require('../scripts/desktop-test.cjs');
const {sha}=require('./text-ranker.cjs');
const {film}=require('./codex-film.cjs');
const fixture=require('./2026-12-28-connectors.json').fixture;
const root='target/triage/',cache='target/session-29/candidate/bench/';
const track=root+'small.mp4',srt=root+'clean-voices.srt';
assert.equal(sha(fs.readFileSync(track)),fixture.smallerVideo.sha256);
const transcript=JSON.parse(fs.readFileSync(root+'baseline-speech.json','utf8'));
const refs=film().flatMap(x=>x.subset).filter(x=>x.important&&x.local==='uncertain');
const ids=refs.map(x=>Number(x.id.slice(6)));
assert.equal(ids.length,47);
const saved=JSON.parse(fs.readFileSync('target/session-29/bench/doubts-scored.json','utf8'));
assert.deepEqual(ids,saved.replay.map(x=>Number(x.id.slice(6))));
session(async p=>{
  let external=0,requests=0;
  await p.route('**/connectors/*',r=>{++external;return r.abort()});
  p.on('request',r=>{if(r.url().endsWith('/listen'))++requests});
  await p.evaluate(s=>{
    window.recognize=async(file,lang)=>{
      window.audioExample={file,lang,speech:JSON.parse(s)};
      return window.audioExample.speech;
    };
  },JSON.stringify(transcript));
  await check(p,track,srt,'en',60000);
  const audio=await p.evaluate(async ({ids,input})=>{
    const {speech,file,lang}=window.audioExample;
    const cues=readCues(input);
    const findings=inspectSpeech(cues,speech,500,20).findings.filter(f=>
      prioritySpeech(f)&&localTextNote(f,lang).verdict==='uncertain');
    if(JSON.stringify(findings.map(f=>f.cue.index))!==JSON.stringify(ids))throw Error('Selection changed');
    const ranges=verifyRanges(findings,speech.duration);
    const clips=ranges.map(({start,end})=>({start,end}));
    const heard=findings.map((f,i)=>verifyWindow(f,speech.duration)?null:
      {index:ids[i],decision:'tooLong',after:localTextNote(f,lang).verdict,key:prioritySpeech(f),text:''});
    const start=performance.now();
    await desk.decode({action:'verify',file,track:-1,language:lang,ranges:clips},
      new AbortController().signal,(number,n,{check})=>{
        for(const i of ranges[number-1].members){
          const f=findings[i];
          f.check=compareCheck(f,check.words);
          heard[i]={index:ids[i],decision:f.check.verdict,after:localTextNote(f,lang).verdict,
            key:prioritySpeech(f),text:f.check.text||''};
        }
      });
    return {ms:Math.round(performance.now()-start),ranges:clips.length,heard};
  },{ids,input:fs.readFileSync(srt,'utf8')});
  console.log('Local ranges',audio.ranges,'requests',requests);
  assert.deepEqual(audio.heard.map(x=>x.index),ids);
  assert.deepEqual(audio.heard.filter(x=>x.decision==='tooLong').map(x=>x.index),[1041,1224,1238]);
  assert.equal(requests,audio.ranges);
  assert.equal(external,0);
  const focus=audio.heard.find(r=>r.index===232);
  const table={};
  for(const row of audio.heard){
    const {tag,v}=saved.replay.find(x=>x.id==='track/'+row.index);
    const key=tag+'-'+row.decision;
    table[key]=(table[key]||0)+1;
    if(tag==='D')console.log('Priority',row.index,row.decision,'offline',row.after,'codex',v);
    row.heardSha256=sha(row.text);
    delete row.text;
  }
  fs.writeFileSync(cache+'whisper-batch.json',JSON.stringify({...audio,groups:table})+'\n');
  // Also open the previously missed line in the UI and click its own
  // contextual check, independent of the batch measurement above.
  const paragraph=p.locator('.finding').filter({hasText:/#232 ·/});
  for(let i=0;!(await paragraph.count())&&i<11;i++){
    await p.locator('.pager button').filter({hasText:'Дальше'}).first().click();
  }
  assert.equal(await paragraph.count(),1);
  await paragraph.locator('.again').click();
  await p.waitForFunction(()=>!document.getElementById('scan').disabled&&
    document.querySelector('#summary')?.innerText.includes('Перепроверено'),null,{timeout:120000});
  assert.equal(requests,audio.ranges+1);
  if(!await paragraph.count()){
    await p.locator('.filters button').filter({hasText:/^Все /}).click();
    for(let i=0;!(await paragraph.count())&&i<59;i++){
      await p.locator('.pager button').filter({hasText:'Дальше'}).first().click();
    }
  }
  const note=await paragraph.locator('.conclusion').innerText();
  console.log('Cue 232',note);
  const contextual=await paragraph.locator('p').filter({hasText:'Whisper с контекстом'}).allTextContents();
  assert.equal(contextual.length,1);
  // Log only the relevant difference from this public passage.
  const part=contextual[0].match(/pressure.{1,66}/i);
  if(part)console.log('Local reading',part[0]);
  assert.equal(external,0);
  assert.ok(['unclear','subtitle','speech','none'].includes(focus.decision));
  const rec={...audio,ui232:note,uiCalls:1,external,requests,groups:table};
  fs.writeFileSync(cache+'whisper.json',JSON.stringify(rec)+'\n');
  console.log('PASS',audio.ms,'ms',requests,'local calls',JSON.stringify(table));
}).catch(e=>{console.error('Stopped',e.name,e.message.split('\n').slice(0,4).join(' ').replace(/https?:\S+/g,'local').slice(0,260),e.stack?.match(/codex-audio.cjs:(\d+)/)?.[1]);process.exitCode=1});
