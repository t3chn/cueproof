const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {session}=require('./session.cjs');
const {readCues}=new Function(fs.readFileSync('gui/alignment.js','utf8')+'\nreturn {readCues}')();
session(async (p,meta)=>{
  const file=process.env.SPARSE_MEDIA;
  const size=fs.statSync(file).size;
  assert.equal(size,10*1024**3);
  await p.click('#create');
  await p.evaluate(()=>{
    const slice=File.prototype.slice;
    const stats=window.stats={max:0,total:0,requests:0,highest:0};
    File.prototype.slice=function(...args){
      const body=slice.apply(this,args);
      if(this.size===10*1024**3){
        stats.highest=Math.max(stats.highest,args[0]);
        stats.max=Math.max(stats.max,body.size);
        stats.total+=body.size;
        stats.requests++;
        if(stats.total>256*1024**2)throw Error('Read budget');
      }
      return body;
    };
  });
  await p.setInputFiles('#movie',file);
  await p.selectOption('#voice','ru');
  await p.waitForFunction(()=>!document.getElementById('scan').disabled);
  meta.size=await p.evaluate(()=>document.querySelector('#movie').parentElement.querySelector('small').innerText);
  const t=Date.now();
  await p.click('#scan');
  await p.waitForFunction(()=>document.querySelector('.draftTitle')||(!document.querySelector('#scan').disabled&&document.querySelector('#status').textContent),null,{timeout:720000});
  meta.elapsed=Date.now()-t;
  meta.read=await p.evaluate(()=>window.stats);
  console.log('Read stats',meta.read,'elapsed',meta.elapsed,'ms',await p.innerText('#status'));
  assert.ok(meta.read.highest>8*1024**3&&meta.read.requests>1&&meta.read.max<=1048576&&meta.read.total<=256*1024**2);
  assert.ok(await p.locator('.draftTitle').count()>0);
  const save=p.waitForEvent('download');
  await p.click('#save');
  const out=path.join(process.env.CUEPROOF_QA_DIR,'long.srt');
  await (await save).saveAs(out);
  const cues=readCues(fs.readFileSync(out,'utf8'));
  console.log('5h cues',cues.map(c=>[c.start,c.end,c.text.slice(-22)]));
  assert.equal(cues.length,3);
  for(const [i,t] of [0,9000,17989].entries()){
    assert.match(cues[i].text,/спутник/iu);
    assert.ok(cues[i].start>=1000*t&&cues[i].start<1000*t+1700&&cues[i].end<1000*t+6900);
  }
  const progress=await p.evaluate(()=>window.runs.at(-1).progress);
  assert.ok(progress.length>1000&&progress.at(-1)[1]>17999);
  assert.ok(progress.every((v,i)=>!i||v[1]>progress[i-1][1]));
  await p.click('#audit');
  await p.waitForSelector('#draftBack');
  assert.equal(await p.evaluate(()=>window.runs.length),1);
  await p.click('#draftBack');
  await p.screenshot({path:path.join(process.env.CUEPROOF_QA_DIR,'long.png')});
}).catch(e=>{console.error(e.stack.slice(0,480));process.exitCode=1});
