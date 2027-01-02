// Cold means a fresh browser profile. We do not evict the OS file cache.
const assert=require('node:assert/strict');
const {session}=require('./session.cjs');
session(async(p,meta)=>{
  const sample=()=>p.evaluate(()=>{
    const ready=performance.getEntriesByName('cueproof-ready');
    const when=kind=>Math.round(performance.getEntriesByName('cueproof-'+kind)[0]?.startTime||0);
    return {ms:Math.round(ready[0]?.startTime||0),interactive:when('interface'),painted:when('painted'),boot:!!document.getElementById('boot'),
      scan:!!document.getElementById('scan'),offline:!navigator.onLine};
  });
  const afterPaint=()=>p.waitForFunction(()=>performance.getEntriesByName('cueproof-painted').length);
  await afterPaint();
  meta.opens=[await sample()];
  for(let i=0;i<Number(process.env.RELOADS||5);i++){
    await p.reload({waitUntil:'domcontentloaded',timeout:90000});
    await p.waitForSelector('#scan');
    await afterPaint();
    meta.opens.push(await sample());
  }
  assert.ok(meta.opens.every(x=>x.interactive>0&&x.ms>=x.interactive&&x.painted>=x.interactive&&x.scan&&!x.boot&&x.offline));
  assert.equal(await p.evaluate(()=>window.runs.length),0);
  console.log('Interface ready / two animation frames / complete (ms)',meta.opens.map(o=>[o.interactive,o.painted,o.ms]));
}).catch(e=>{console.error(e.stack.slice(0,560));process.exitCode=1});
