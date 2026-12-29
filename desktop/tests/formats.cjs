// End-to-end decoding matrix. Run research/media.py first.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {session}=require('../../scripts/desktop-test.cjs');
session(async p=>{
  const folder='target/desktop/formats/';
  const lang=process.env.FAMILY||'chrome';
  const observations=[];
  const record=data=>{
    observations.push(data);
    console.log(data.name,data.matched??data.error,data.elapsed||'');
    fs.writeFileSync('target/desktop/formats-'+lang+'.json',JSON.stringify(observations,null,2));
  };
  await p.setInputFiles('#subtitle','target/asr/ru-real.srt');
  for(const name of fs.readdirSync(folder).filter(f=>!f.startsWith('.')).sort()){
    await p.setInputFiles('#movie',folder+name);
    await p.waitForFunction(()=>!document.getElementById('scan').disabled||
      /Не удалось|Нужна постоянная|звуковой дорожки/.test(document.querySelector('#status').textContent));
    let elapsed;
    if(await p.locator('#scan').isEnabled()){
      const start=Date.now();
      await p.click('#scan');
      await p.waitForFunction(()=>!document.getElementById('scan').disabled);
      elapsed=Date.now()-start;
    }
    const error=await p.locator('#status').innerText();
    if(error){record({name,error});continue}
    const matched=await p.locator('#summary .totals strong').innerText();
    const notes=await p.locator('#notes h2').innerText();
    const video=await p.locator('#film').evaluate(v=>({plays:!v.error,seconds:v.duration}));
    record({name,matched,notes,elapsed,...video});
  }
  const base=observations.find(r=>r.name==='base.mp4');
  assert.ok(observations.length>=17);
  // Video playback is an independent capability. A missing picture is
  // allowed here; loss of speech decoding in any supported engine is not.
  assert.deepEqual(observations.filter(r=>r.error).map(r=>r.name),[]);
  for(const row of observations)assert.ok(parseInt(row.matched,10)>=24,row.name);
  assert.equal(base.matched,'27 / 27');
  assert.ok(base.plays);
}).catch(e=>{console.error(e);process.exitCode=1});
