// Follow the built-in demonstration through all three edits, export and re-open.
const {session}=require('../../scripts/desktop-test.cjs');
const fs=require('node:fs');
const assert=require('node:assert/strict');
session(async p=>{
  let windows=0;
  p.on('request',r=>{if(r.url().endsWith('/listen'))windows++});
  const family=process.env.FAMILY||'chrome';
  const output=process.env.CUEPROOF_QA_DIR||'target/desktop';
  for(const lang of ['ru','en']){
    if(lang==='en')await p.click('#lang');
    const ru=lang==='ru';
    const name=(r,e)=>ru?r:e;
    const exact=(parent,text)=>parent.getByRole('button',{name:text,exact:true});
    const rows=p.locator('#notes .finding');
    await p.click('#hearDemo');
    await p.waitForSelector('#notes .finding',{timeout:process.env.EMULATED?240000:30000});
    assert.equal(await rows.count(),3);
    const original=windows;
    assert.ok(original>0);
    for(const i of [0,1,2]){
      const row=rows.nth(i);
      await row.locator('.seek').click();
      await p.waitForFunction(()=>!document.querySelector('#film').paused);
      await p.locator('#film').evaluate(v=>v.pause());
      const edit=i===1?name('Добавить реплику','Add subtitle'):name('Исправить','Edit');
      await exact(row,edit).click();
      if(!i)await exact(row,name('По времени речи','Use speech times')).click();
      if(i===2)await exact(row,name('Подставить слова','Use heard text')).click();
      await exact(row,name('Применить','Apply')).click();
      assert.equal(await p.locator('#notes .finding.done').count(),i+1);
    }
    await p.click('#audit');
    await p.waitForSelector('#draft');
    const result=await p.locator('#draft').innerText();
    assert.match(result,/3 \/ 3/);
    assert.match(result,/В новом SRT замечаний не найдено|No remaining warnings in the new SRT/);
    if(ru)await p.screenshot({path:output+'/'+family+'-corrected.png',fullPage:true});
    const saved=p.waitForEvent('download');
    await p.click('#save');
    const file=await saved;
    const path=output+'/'+family+'-'+lang+'-demo-fixed.srt';
    await file.saveAs(path);
    const srt=fs.readFileSync(path,'utf8');
    assert.equal((srt.match(/ --> /g)||[]).length,3);
    assert.doesNotMatch(srt,ru?/компас/i:/radio/i);
    assert.match(srt,ru?/тысячи миль/u:/thousands of miles/i);
    assert.match(srt,ru?/спутник/u:/satellite/i);
    await p.setInputFiles('#subtitle',path);
    await p.click('#scan');
    await p.waitForSelector('#notes h2');
    assert.equal(await p.locator('#summary .totals strong').innerText(),'3 / 3');
    assert.equal(windows,original);
    await p.click('#usage');
    const summary=JSON.parse(await p.textContent('#usagePayload'));
    assert.deepEqual(summary.actions,['launch','sample'],'No imported-file actions for a demo');
    await p.click('#usageCancel');
    console.log(lang,'3 edited, 3 matching after export, no additional ASR',result);
    await p.click('#wipe');
  }
}).catch(e=>{console.error(e);process.exitCode=1});
