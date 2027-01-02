// Read both ends of a real local file. Do not hash or allocate its 10 GiB hole.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {session}=require('./session.cjs');
session(async (p,meta)=>{
  const file=process.env.SPARSE_MEDIA;
  const size=fs.statSync(file).size;
  assert.equal(size,10*1024**3);
  await p.click('#create');
  await p.evaluate(size=>{
    const slice=File.prototype.slice;
    const stats=window.stats={total:0,max:0,highest:0,requests:0};
    File.prototype.slice=function(...args){
      const part=slice.apply(this,args);
      if(this.size===size){
        stats.requests++;
        stats.highest=Math.max(stats.highest,args[0]);
        stats.total+=part.size;
        stats.max=Math.max(stats.max,part.size);
        if(stats.total>64*1024**2)throw Error('Read budget');
      }
      return part;
    };
  },size);
  await p.setInputFiles('#movie',file);
  await p.selectOption('#voice','ru');
  await p.waitForFunction(()=>!document.querySelector('#scan').disabled);
  await p.click('#scan');
  await p.waitForSelector('.draftTitle',{timeout:60000});
  const pending=p.waitForEvent('download');
  await p.click('#save');
  const target=path.join(process.env.CUEPROOF_QA_DIR,'offset.srt');
  await (await pending).saveAs(target);
  const srt=createHash('sha256').update(fs.readFileSync(target)).digest('hex');
  // Same exported bytes as the original 59,221-byte input on all three hosts.
  assert.equal(srt,'8e2132bfa7987a9bfded0c4699c8076d1ea9f3d491e23feea603bb12e34073c3');
  await p.click('#audit');
  await p.waitForSelector('#draftBack');
  const matched=await p.locator('#summary .totals strong').innerText();
  assert.equal(matched,'1 / 1');
  const read=await p.evaluate(()=>window.stats);
  assert.ok(read.requests>1&&read.highest>9*1024**3);
  assert.ok(read.max<=1024**2&&read.total<=64*1024**2);
  meta.offset={read,matched,srt};
}).catch(e=>{console.error(e.stack?.slice(0,700));process.exitCode=1});
