// A second, live recognition on the same difficult rows with new audio boundaries.
const {samplesWithSpeech}=require('./listening-score.cjs');
const {session,check}=require('../scripts/desktop-test.cjs');
const {createHash}=require('node:crypto');
const assert=require('node:assert/strict'),fs=require('node:fs');
const {sets}=require('./2026-12-29-boundaries.json');
const ids=new Set(sets.flatMap(x=>x.ids));
assert.equal(ids.size,27);
const mode=process.argv.includes('--previous')?'previous':'current';
const cases=samplesWithSpeech().filter(({x})=>ids.has(x.id));
const dir='target/focus/bench/';
fs.mkdirSync(dir,{recursive:true});
const hash=s=>createHash('sha256').update(s).digest('hex');
function stamp(t){return new Date(t).toISOString().slice(11,23).replace('.',',')}
function make({lang,ids,pcmSha256,srtSha256,durationMs}){
  const rows=cases.filter(({x})=>x.lang===lang);
  assert.deepEqual(rows.map(r=>r.x.id),ids);
  const samples=[];
  let time=0,srt='';
  for(const [i,{f,name}] of rows.entries()){
    const {start,end,text}=f.cue;
    const file='target/triage/'+name.split('-')[0]+'/'+lang+'.pcm';
    const fd=fs.openSync(file,'r');
    const pcm=Buffer.alloc((end-start)*32);
    try{assert.equal(fs.readSync(fd,pcm,0,pcm.length,start*32),pcm.length)}
    finally{fs.closeSync(fd)}
    samples.push(Buffer.alloc(32*700),pcm,Buffer.alloc(32*700));
    time+=700;
    srt+=(i+1)+'\n'+stamp(time)+' --> '+stamp(time+end-start)+'\n'+text+'\n\n';
    time+=end-start+700;
  }
  const data=Buffer.concat(samples),header=Buffer.alloc(44);
  header.write('RIFF');header.writeUInt32LE(36+data.length,4);header.write('WAVEfmt ',8);header.writeUInt32LE(16,16);
  header.writeUInt16LE(1,20);header.writeUInt16LE(1,22);header.writeUInt32LE(16000,24);header.writeUInt32LE(32000,28);
  header.writeUInt16LE(2,32);header.writeUInt16LE(16,34);header.write('data',36);header.writeUInt32LE(data.length,40);
  assert.equal(hash(data),pcmSha256);
  assert.equal(hash(srt),srtSha256);
  assert.equal(time,durationMs);
  const path=dir+'boundaries-'+lang;
  fs.writeFileSync(path+'.wav',Buffer.concat([header,data]),{mode:0o600});
  fs.writeFileSync(path+'.srt',srt,{mode:0o600});
  return {rows,path};
}
session(async p=>{
  const answer=[];
  let scans=0,checks=0,external=0;
  p.on('request',r=>{
    if(r.url().endsWith('/listen')){const pass=JSON.parse(r.headers()['x-window']).pass;if(pass==='verify')++checks;else ++scans}
    if(r.url().includes('/connectors/')&&!r.url().endsWith('/providers'))++external;
  });
  for(const set of sets){
    const {lang}=set;
    const {rows,path}=make(set);
    const n=scans,prev=checks;
    const t=Date.now();
    await check(p,path+'.wav',path+'.srt',lang);
    const scan=Date.now()-t;
    assert.ok(scans>n);
    const tab=name=>p.locator('.filters button').filter({hasText:name});
    await p.click('#askText');
    await p.waitForSelector('.modelItem');
    assert.equal(await p.inputValue('#modelProvider'),'builtin');
    await p.click('.modelSend');
    await p.waitForSelector('#modelResult');
    const who=async()=>{
      const options=tab(/Послушать ещё раз/);
      if(!await options.count())return [];
      await options.click();
      const result=await p.locator('#notes .finding .reviewHead b').allInnerTexts();
      await tab(/^Все /).click();
      const indices=result.map(s=>+(s.match(/#(\d+)/)?.[1]||0));
      assert.ok(indices.every(i=>i>=1&&i<=rows.length));
      assert.equal(new Set(indices).size,indices.length);
      return indices.sort((a,b)=>a-b);
    };
    const old=await who();
    const start=Date.now();
    if(await p.locator('#quickWhisper').isVisible()){
      await p.click('#quickWhisper');
      await p.waitForFunction(()=>document.querySelector('.reviewBreakdown')&&!document.querySelector('#askText').disabled);
    }
    const quick=Date.now()-start;
    const fresh=await who();
    const changed=rows.flatMap(({x},i)=>old.includes(i+1)!==fresh.includes(i+1)?[{id:x.id,label:x.tag,added:fresh.includes(i+1)}]:[]);
    console.log(lang,scan,quick,scans-n,checks-prev,JSON.stringify(changed));
    assert.ok(changed.every(r=>r.added||r.label!=='D'));
    assert.equal(external,0);
    assert.ok(await p.isDisabled('#save'));
    const result={scanMs:scan,quickMs:quick,scans:scans-n,checks:checks-prev,offline:old,withAudio:fresh};
    if(!process.argv.includes('--record')){
      for(const key of ['scans','checks','offline','withAudio'])assert.deepEqual(result[key],set[mode][key],lang+' '+key);
    }
    answer.push({lang,...result});
    await p.click('#wipe');
  }
  fs.writeFileSync(dir+'boundaries-'+mode+'.json',JSON.stringify(answer)+'\n');
  console.log('Two fresh scans. No providers or automatic edits.');
}).catch(e=>{console.error(e);process.exitCode=1});
