// Paired scans on consecutive pieces of one recording. Both models are warm.
// Only one app is recognizing speech at any time. No response is mocked.
const {session}=require('../scripts/desktop-test.cjs');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const fs=require('node:fs');
const path='target/triage/chunks/';
const items=JSON.parse(fs.readFileSync(path+'parts.json'));
const label=process.env.LABEL||'pairs';
assert.match(label,/^[a-z0-9-]+$/);
assert.equal(items.length,39);
const out='target/triage/'+label+'.jsonl';
assert.ok(!fs.existsSync(out),'Choose a fresh LABEL');
const digest=s=>createHash('sha256').update(s).digest('hex');
async function meter(p){
  let requests=0;
  p.on('request',r=>{if(r.url().endsWith('/listen'))requests++});
  await p.evaluate(()=>{
    const recognizeFile=window.recognize;
    window.recognize=async(...args)=>{
      const t=performance.now(),result=await recognizeFile(...args);
      window.observation={ms:performance.now()-t,result};
      return result;
    };
  });
  await p.selectOption('#voice','en');
  return async part=>{
    const id=part.id;
    const before=requests;
    await p.setInputFiles('#movie',path+id+'.mp4');
    await p.setInputFiles('#subtitle',path+id+'.srt');
    await p.waitForFunction(()=>!document.querySelector('#scan').disabled);
    const t=await p.evaluate(()=>new Promise((resolve,reject)=>{
      const button=document.querySelector('#scan'),notes=document.querySelector('#notes');
      if(button.disabled||notes.querySelector('h2'))return reject(Error('Stale input'));
      window.observation=null;
      const timeout=setTimeout(()=>reject(Error('Scan timeout')),120000);
      const observer=new MutationObserver(()=>{
        if(!notes.querySelector('h2'))return;
        const report=performance.now();
        clearTimeout(timeout);
        observer.disconnect();
        const {ms,result}=window.observation;
        resolve({elapsedMs:Math.round(report-start),decodeAndASRMs:Math.round(ms),
          engineMs:result.elapsed,windows:result.windows,fallback:result.fallback,
          seconds:result.duration,words:result.words.length,formatted:result.formatted.length});
      });
      observer.observe(notes,{childList:true,subtree:true});
      const start=performance.now();
      button.click();
    }));
    const wordHash=digest(await p.evaluate(()=>{
      const r=window.observation.result;
      return JSON.stringify([r.words,r.formatted]);
    }));
    assert.ok(!t.fallback&&t.words>0&&t.formatted>0);
    assert.ok(t.engineMs>0&&t.engineMs<=t.decodeAndASRMs&&t.decodeAndASRMs<=t.elapsedMs);
    assert.equal(t.windows,requests-before);
    assert.ok(Math.abs(t.seconds-(part.end-part.start)/1000)<.25);
    return {...t,wordHash};
  };
}
async function run(a,b){
  const before=await meter(a),after=await meter(b);
  const warm=items.at(-1);
  assert.equal((await before(warm)).wordHash,(await after(warm)).wordHash);
  console.log('Both engines ready');
  for(let i=0;i<items.length;i++){
    const part=items[i],oldFirst=i%2===0;
    const row={...part,oldFirst};
    for(const key of oldFirst?['old','new']:['new','old']){
      row[key]=await (key==='old'?before:after)(part);
    }
    assert.equal(row.old.wordHash,row.new.wordHash);
    assert.equal(row.old.windows,row.new.windows);
    fs.appendFileSync(out,JSON.stringify(row)+'\n');
    console.log(part.id,'ms',row.old.elapsedMs,row.new.elapsedMs,'engine ms',row.old.engineMs,row.new.engineMs);
  }
}
const previous=process.argv[2]||'target/triage/before/dist/Cueproof.app/Contents/MacOS/Cueproof';
const current=process.argv[3]||'dist/Cueproof.app/Contents/MacOS/Cueproof';
session(a=>session(b=>run(a,b),current),previous).catch(e=>{console.error(e);process.exitCode=1});
