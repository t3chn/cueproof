// Truncate only a throw-away WAV after recognition has started. Check that
// nothing partial is reported, the next scan works and the source is intact.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {session}=require('./session.cjs');
const {readCues}=new Function(fs.readFileSync('gui/alignment.js','utf8')+'\nreturn {readCues}')();
const out=process.env.CUEPROOF_QA_DIR;
const fixture='desktop/examples/satellite-ru.wav';
function largeWav(pcm){
  assert.equal(pcm.toString('ascii',0,4),'RIFF');
  assert.equal(pcm.readUInt32LE(24),16000);
  const offset=pcm.indexOf('data')+8;
  assert.ok(offset>=44&&offset<512);
  const unit=Buffer.alloc(pcm.readUInt32LE(offset-4)*6);
  for(let i=0;i<unit.length;i+=12)unit.fill(pcm.subarray(offset+i/6,offset+i/6+2),i,i+12);
  const size=unit.length*30,head=Buffer.from(pcm.subarray(0,offset));
  head.writeUInt32LE(size+offset-8,4);head.writeUInt32LE(size,offset-4);
  head.writeUInt16LE(2,22);head.writeUInt32LE(48000,24);
  head.writeUInt32LE(192000,28);head.writeUInt16LE(4,32);
  return Buffer.concat([head,...Array(30).fill(unit)]);
}
session(async(p,meta)=>{
  const temp=fs.mkdtempSync(path.join(out,'disappearing-'));
  const file=path.join(temp,'cut.wav');
  const original=fs.readFileSync(fixture);
  try{
    const data=largeWav(original);
    assert.ok(data.length>24000000);
    fs.writeFileSync(file,data,{flag:'wx'});
    await p.click('#create');
    await p.setInputFiles('#movie',file);
    await p.selectOption('#voice','ru');
    await p.click('#scan');
    await p.waitForFunction(()=>window.runs[0]?.windows>=1);
    fs.truncateSync(file,0);
    await p.waitForFunction(()=>!document.querySelector('#scan').disabled);
    meta.status=await p.innerText('#status');
    assert.match(meta.status,/дочитать|поврежд|прочитать|декодир/iu);
    assert.equal(await p.locator('.draftLine,#notes .finding').count(),0);
    assert.equal(await p.isVisible('#save'),false);
    await p.click('#wipe');
    await p.setInputFiles('#movie',fixture);
    await p.click('#scan');
    await p.waitForSelector('.draftTitle');
    assert.match(await p.innerText('#notes'),/спутник/iu);
    assert.deepEqual(original,fs.readFileSync(fixture));
    console.log('Interrupted after a completed window. No partial draft, recovered.',meta.status);
    if(process.env.EMBEDDED_MKV){
      await p.click('#wipe');
      const before=await p.evaluate(()=>window.runs.length);
      await p.setInputFiles('#movie',process.env.EMBEDDED_MKV);
      await p.click('#extract');
      await p.waitForSelector('.draftTitle');
      const save=p.waitForEvent('download');
      await p.click('#save');
      const saved=path.join(out,'inside-mkv.srt');
      await (await save).saveAs(saved);
      const read=f=>readCues(fs.readFileSync(f,'utf8'));
      assert.deepEqual(read(saved),read('desktop/tests/fixtures/inside.srt'));
      assert.equal(await p.evaluate(()=>window.runs.length),before);
      console.log('Matroska extraction, exact times and UTF-8 text, no ASR');
    }
  }finally{
    fs.rmSync(file,{force:true});
    fs.rmdirSync(temp);
  }
}).catch(e=>{console.error(e.stack.slice(0,620));process.exitCode=1});
