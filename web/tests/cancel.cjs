// Stop after ordered results have arrived, while several workers can still
// be busy. A real file in the other language must open in the same tab.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {session}=require('./session.cjs');
const media=path.join(process.env.MEDIA,'ru-long.mp4');
const fixture='desktop/tests/fixtures/en.webm';
const dir=process.env.CUEPROOF_QA_DIR;
const hash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
session(async(p,proof)=>{
  const before=[media,fixture].map(hash);
  await p.evaluate(()=>{
    const send=Worker.prototype.postMessage,stop=Worker.prototype.terminate;
    const models=new Set(),scans=new Set();
    let calls=0,started=0;
    window.activity=()=>({calls,started,active:models.size,scans:scans.size});
    Worker.prototype.postMessage=function(message,...rest){
      if(message?.action==='scan')scans.add(this);
      if(message?.samples){
        if(!models.has(this)){started++;models.add(this)}
        calls++;
      }
      return send.call(this,message,...rest);
    };
    Worker.prototype.terminate=function(...args){
      scans.delete(this);
      models.delete(this);
      return stop.apply(this,args);
    };
  });
  await p.click('#create');
  await p.setInputFiles('#movie',media);
  await p.selectOption('#voice','ru');
  await p.click('#scan');
  await p.waitForFunction(()=>window.runs[0]?.windows>=2,null,{timeout:120000});
  proof.busy=await p.evaluate(()=>({...activity(),done:window.runs[0].windows}));
  assert.ok(proof.busy.active>0&&proof.busy.scans===1&&proof.busy.calls>=2);
  if(await p.evaluate(()=>navigator.deviceMemory>=8&&navigator.hardwareConcurrency>=6)){
    assert.ok(proof.busy.active>=2);
  }
  const stop=Date.now();
  await p.click('#wipe');
  await p.waitForFunction(()=>!activity().active&&!activity().scans&&!document.querySelector('#scan').disabled);
  proof.cancelMs=Date.now()-stop;
  proof.stopped=await p.evaluate(()=>({...activity(),done:window.runs[0].windows}));
  assert.ok(proof.stopped.done>0&&proof.stopped.done<30);
  assert.equal(await p.locator('.draftLine,#notes .finding').count(),0);
  assert.equal(await p.isVisible('#progress'),false);
  assert.equal(await p.isVisible('#save'),false);

  await p.setInputFiles('#movie',fixture);
  await p.selectOption('#voice','en');
  await p.click('#scan');
  await p.waitForSelector('.draftTitle',{timeout:90000});
  assert.equal(await p.evaluate(()=>window.runs.length),2);
  assert.equal(await p.evaluate(()=>window.runs[0].windows),proof.stopped.done);
  const event=p.waitForEvent('download');
  await p.click('#save');
  const saved=path.join(dir,'after-stop.srt');
  await (await event).saveAs(saved);
  assert.match(fs.readFileSync(saved,'utf8'),/satellite/i);
  if(process.env.REFERENCE){
    const original=path.join(process.env.REFERENCE,'01-en.srt');
    assert.equal(hash(saved),hash(original));
    proof.identical=true;
  }
  assert.deepEqual(before,[media,fixture].map(hash));
  console.log('Stopped in',proof.cancelMs,'ms after',proof.stopped.done,'windows from',
    proof.busy.active,'models. Both inputs intact. Next English export OK.');
}).catch(e=>{console.error(e.stack.slice(0,620));process.exitCode=1});
