// Discover the local model, try two examples, then submit the two actual demo differences.
// Only the fixed, offline llama.cpp runner in connector-llama.py sets these parameters.
const {session}=require('../scripts/desktop-test.cjs');
const assert=require('node:assert/strict'),fs=require('node:fs');
const port=Number(process.env.LOCAL_PORT),model=process.env.LOCAL_MODEL;
assert.ok(Number.isInteger(port)&&port>=1024&&port<=65535);
assert.equal(model,'cue-test-17-chat:latest');
const base='http://127.0.0.1:'+port+'/v1';
const label=process.env.VARIANT||'independent';
assert.match(label,/^[a-z0-9-]+$/);
const root='target/connectors/'+label+'/';
const results=[];
const single=process.argv.includes('--individual');
const prefix=single?'single-':'';
session(async p=>{
  const reviews=[],answers=[];
  p.on('request',r=>{
    if(new URL(r.url()).pathname==='/connectors/review')reviews.push(r.postDataJSON());
  });
  p.on('response',r=>{
    if(new URL(r.url()).pathname==='/connectors/review')answers.push(r.json());
  });
  for(const lang of ['ru','en']){
    const ru=lang==='ru',start=reviews.length;
    if(!ru)await p.click('#lang');
    await p.click('#hearDemo');
    await p.waitForSelector('.textQuery');
    await p.click('#askText');
    await p.waitForSelector('.modelItem');
    if(await p.inputValue('#modelProvider')==='custom')await p.click('.modelBrief .modelLink');
    else await p.selectOption('#modelProvider','custom');
    await p.selectOption('#modelWire','chat');
    await p.selectOption('#modelAuth','none');
    await p.fill('#modelBase',base);
    await p.locator('#structuredReply').check();
    await p.click('#listModels');
    await p.waitForSelector('select#modelName');
    await p.selectOption('#modelName',model);
    assert.equal(await p.inputValue('#modelName'),model);
    assert.equal(reviews.length,start);
    await p.click('#testModel');
    await p.waitForFunction(()=> {
      const el=document.querySelector('.modelStatus');
      return el&&(/Ответ получен|Got a reply/.test(el.innerText)||el.classList.contains('modelError'));
    },null,{timeout:155000});
    assert.match(await p.innerText('.modelStatus'),ru?/Ответ получен/:/Got a reply/);
    await p.screenshot({path:root+prefix+'probe-'+lang+'.png'});
    const sample=await p.innerText('.modelStatus');
    assert.equal(reviews.length,start+1);
    // Configuring, previewing and sending are three distinct user actions.
    assert.equal(await p.locator('.modelItem').first().isVisible(),false);
    await p.click('.modelSend');
    await p.waitForSelector('.modelItem');
    assert.equal(reviews.length,start+1);
    assert.equal(await p.locator('.modelItem input:checked').count(),2);
    await p.click('.modelSend');
    await p.waitForFunction(()=>!document.querySelector('#modelDialog')||
      !!document.querySelector('#modelDialog .modelError'),null,{timeout:155000});
    if(await p.locator('#modelDialog').count())throw Error(await p.innerText('.modelError'));
    assert.equal(reviews.length,start+2);
    await p.locator('.filters button').filter({hasText:ru?/Ответы модели/:/Model replies/}).click();
    const notes=await p.locator('#notes .textNote').allInnerTexts();
    assert.equal(notes.length,2);
    assert.ok(notes.every(note=>note.includes(model)&&note.includes(base)));
    assert.equal(await p.locator('#save').isDisabled(),true);
    await p.screenshot({path:root+prefix+'demo-'+lang+'.png'});
    const verdicts=[];
    for(const i of [start,start+1]){
      const request=reviews[i];
      assert.equal(request.language,lang);
      assert.equal(request.connection.provider,'custom');
      assert.equal(request.connection.base,base);
      assert.equal(request.connection.wire,'chat');
      assert.equal(request.connection.auth,'none');
      assert.equal(request.connection.structured,true);
      assert.equal(request.model,model);
      assert.equal(request.items.length,2);
      assert.ok(request.items.every(row=>Object.keys(row).every(s=>['id','subtitle','heard','alternative'].includes(s))));
      const reply=await answers[i];
      assert.ok(!reply.error&&reply.reviews.length===2);
      verdicts.push(reply.reviews.map(r=>r.verdict));
    }
    assert.notDeepEqual(reviews[start].items,reviews[start+1].items);
    const record={lang,model,sample,verdicts,displayed:notes.length};
    if(single){
      const candidates=p.locator('#notes .textQuery');
      assert.equal(await candidates.count(),2);
      await candidates.last().click();
      await p.waitForSelector('.modelItem');
      assert.equal(await p.locator('.modelItem').count(),1);
      assert.equal(await p.locator('.modelItem input:checked').count(),1);
      assert.equal(reviews.length,start+2);
      await p.click('.modelSend');
      await p.waitForFunction(()=>!document.querySelector('#modelDialog')||
        !!document.querySelector('#modelDialog .modelError'),null,{timeout:155000});
      if(await p.locator('#modelDialog').count())throw Error(await p.innerText('.modelError'));
      assert.equal(reviews.length,start+3);
      const prior=reviews[start+1].items[1],again=reviews[start+2];
      assert.deepEqual(again.items,[{...prior,id:1}]);
      assert.deepEqual(again.connection,reviews[start+1].connection);
      assert.equal(again.model,model);
      assert.match(prior.heard,ru?/спутник/:/satellite/);
      const singleReply=await answers[start+2];
      assert.equal(singleReply.reviews.length,1);
      record.individual=singleReply.reviews[0].verdict;
      const now=await p.locator('#notes .textNote').allInnerTexts();
      assert.equal(now.length,2);
      assert.equal(now[0],notes[0]);
      assert.equal(await p.locator('#save').isDisabled(),true);
      await p.screenshot({path:root+'individual-'+lang+'.png'});
    }
    results.push(record);
    console.log(lang,JSON.stringify(verdicts));
    await p.click('#wipe');
  }
  assert.equal(reviews.length,single?6:4);
  fs.writeFileSync(root+prefix+'ui.json',JSON.stringify(results)+'\n',{flag:'wx'});
}).catch(e=>{console.error(e);process.exitCode=1});
