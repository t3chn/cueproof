// A known, uniform shift of a previously exported SRT. Unlike the FLEURS
// prompt boundaries in imports.cjs, these are actual editorial cue times.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const {session}=process.env.NATIVE?require('../../scripts/desktop-test.cjs'):require('./session.cjs');
const {readCues}=new Function(fs.readFileSync('gui/alignment.js','utf8')+'\nreturn {readCues}')();
const out=process.env.CUEPROOF_QA_DIR;
const stamp=ms=>new Date(ms).toISOString().slice(11,23).replace('.',',');
const shifted=rows=>rows.map(r=>r.index+'\n'+stamp(r.start+1500)+' --> '+stamp(r.end+1500)+'\n'+r.text+'\n').join('\n');
session(async p=>{
  fs.mkdirSync(out,{recursive:true});
  const checks={},inputs={};
  await p.evaluate(()=>{
    window.scans=0;window.reviews=[];
    const post=Worker.prototype.postMessage;
    Worker.prototype.postMessage=function(job,...other){
      if(job?.action==='scan')window.scans++;
      if(job?.cues&&job?.speech)this.addEventListener('message',({data:{result:r}})=>{
        window.reviews.push({offset:r.globalShift,consistent:r.consistent,matched:r.matched,
          shifts:r.findings.filter(f=>f.codes.includes('shift')).length});
      },{once:true});
      return post.call(this,job,...other);
    };
  });
  for(const [lang,id] of [['ru','04'],['en','05']]){
    const original=path.join(process.env.REFERENCE,id+'-'+lang+'-long.srt');
    const source=fs.readFileSync(original);
    const rows=readCues(source.toString('utf8'));
    const copy=Buffer.from(shifted(rows));
    // The same video can have distinct native and browser drafts. Only
    // compare alignment reports after checking the two actual input files.
    const movie=path.join(process.env.MEDIA,lang+'-long.mp4');
    const mediaHash=createHash('sha256');
    for await(const chunk of fs.createReadStream(movie))mediaHash.update(chunk);
    inputs[lang]={video:mediaHash.digest('hex'),original:sha(source),shifted:sha(copy)};
    fs.writeFileSync(path.join(out,'sync-inputs.json'),JSON.stringify(inputs,null,2)+'\n');
    const n=await p.evaluate(()=>window.scans);
    await p.click('#listen');
    await p.setInputFiles('#movie',movie);
    await p.selectOption('#voice',lang);
    await p.setInputFiles('#subtitle',{name:'late.srt',mimeType:'application/x-subrip',buffer:copy});
    await p.click('#scan');
    await p.waitForSelector('#summary .totals strong',{timeout:210000});
    const before=await p.evaluate(()=>window.reviews.at(-1));
    console.log(lang,'imported',rows.length,'before',before);
    assert.ok(Math.abs(before.offset-1500)<=100);
    await p.locator('.bulk button').click();
    await p.getByRole('button',{name:/Отменить сдвиг|Undo track shift/}).waitFor();
    const after=await p.evaluate(()=>window.reviews.at(-1));
    assert.equal(after.offset,0);
    const download=p.waitForEvent('download');
    await p.click('#save');
    const file=path.join(out,lang+'-resynced.srt');
    await (await download).saveAs(file);
    const actual=readCues(fs.readFileSync(file,'utf8'));
    assert.deepEqual(actual.map(r=>r.text),rows.map(r=>r.text));
    const delta=Math.max(...actual.map((r,i)=>Math.max(Math.abs(r.start-rows[i].start),Math.abs(r.end-rows[i].end))));
    assert.equal(delta,Math.abs(1500-before.offset));
    await p.setInputFiles('#subtitle',file);
    await p.click('#scan');
    await p.waitForSelector('#summary .totals strong');
    const again=await p.evaluate(()=>window.reviews.at(-1));
    assert.deepEqual(again,after);
    assert.equal(await p.evaluate(()=>window.scans),n+1);
    assert.deepEqual(fs.readFileSync(original),source);
    checks[lang]={n:rows.length,before,after,again,maxErrorMs:delta};
    fs.writeFileSync(path.join(out,'sync-summary.json'),JSON.stringify(checks,null,2)+'\n');
    console.log(lang,'corrected, unchanged text, re-opened, max difference',delta,'ms',after);
    await p.click('#wipe');
  }
},process.env.NATIVE).catch(e=>{console.error(e.stack.slice(0,660));process.exitCode=1});
