// Use the paths prepared by research/create-offset.py. Playwright opens
// local files by path, without serializing their contents as buffers.
const {session}=require('../../scripts/desktop-test.cjs');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const [small,large,out]=process.argv.slice(3);
const readCues=Function(fs.readFileSync('gui/alignment.js','utf8')+'\nreturn readCues')();
const references=JSON.parse(fs.readFileSync(path.join(path.dirname(small),'expected.json'),'utf8'))['multi.mp4'];
session(async p=>{
  p.setDefaultTimeout(18000);
  const log={family:process.env.FAMILY||'chrome',scans:0,times:[],embedded:0};
  p.context().on('request',r=>{if(r.url().endsWith('/listen'))log.scans++});
  const load=async file=>{
    const start=performance.now();
    await p.setInputFiles('#movie',path.resolve(file));
    await p.waitForSelector('#extract:enabled');
    assert.equal(await p.locator('#embeddedTrack option').count(),2);
    return Math.round(performance.now()-start);
  };
  const save=async name=>{
    const pending=p.waitForEvent('download');
    await p.click('#save');
    const file=path.join(out,name+'.srt');
    await (await pending).saveAs(file);
    return new TextDecoder('utf-8',{fatal:true}).decode(fs.readFileSync(file));
  };
  await p.click('#create');
  log.probeMs=await load(large);
  assert.ok(fs.statSync(large).size>=10*1024**3);
  assert.match(await p.locator('#movie').evaluate(el=>el.parentNode.innerText),/10\.74 GB/);
  for(const [i,ref] of references.entries()){
    await p.selectOption('#embeddedTrack',String(i));
    await p.click('#extract');
    await p.waitForSelector('.draftTitle');
    assert.deepEqual(readCues(await save('track-'+i)),readCues(ref));
    log.embedded++;
  }
  assert.equal(log.scans,0);
  await p.click('#wipe');
  const results=[];
  for(const [i,input] of [small,large].entries()){
    const start=performance.now();
    await load(input);
    await p.selectOption('#voice','ru');
    const n=log.scans;
    await p.click('#scan');
    await p.waitForSelector('.draftTitle');
    log.times.push(Math.round(performance.now()-start));
    assert.ok(log.scans>n);
    const draft=await save(i?'high':'baseline');
    assert.match(draft,/спутник/iu);
    results.push(draft);
    if(i){
      await p.screenshot({path:path.join(out,'result.png'),animations:'disabled'});
      await p.locator('.draftLine .seek').first().click();
      await p.waitForFunction(()=>document.querySelector('#film').currentTime>.9&&document.querySelector('#caption').textContent);
      await p.locator('#film').evaluate(el=>el.pause());
      const before=log.scans;
      await p.click('#audit');
      await p.waitForSelector('#draftBack');
      assert.equal(log.scans,before);
    }
    await p.click('#wipe');
  }
  assert.equal(results[0],results[1]);
  console.log(JSON.stringify(log));
  fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(log,null,2)+'\n');
}).catch(e=>{console.error(e);process.exitCode=1});
