// Exercise the Russian desktop UI on the same English speech. The six exact
// requests are pinned before any service call. No automatic retries or fallback.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {session,check}=require('../scripts/desktop-test.cjs');
const {sha}=require('./text-ranker.cjs');
const {batches,model,verify}=require('./codex-compare.cjs');
const old=require('./2026-12-29-codex.json').runs.doubts.results;
const live=process.argv[3]==='--public-examples-via-chatgpt';
assert.ok(live||process.argv[3]==='--dry-run');
const folder='target/focus/bench';
fs.mkdirSync(folder,{recursive:true});
const output=folder+'/ui-'+(live?'live':'dry')+'.jsonl';
if(live)assert.ok(!fs.existsSync(output),'An earlier acceptance log already exists');
const groups=batches('doubts');
assert.equal(groups.length,6);
groups.forEach((g,i)=>verify(old[i],g));
assert.equal(groups.reduce((n,g)=>n+g.subset.length,0),47);
const source='target/triage/';
const video=source+'small.mp4',captions=source+'clean-voices.srt';
const transcript=JSON.parse(fs.readFileSync(source+'baseline-speech.json','utf8'));
const pin=require('./2026-12-28-listening.json');
assert.equal(sha(fs.readFileSync(video)),require('./2026-12-28-connectors.json').fixture.smallerVideo.sha256);
assert.equal(sha(fs.readFileSync(captions)),pin.subtitleSha256);
assert.equal(sha(JSON.stringify([transcript.words,transcript.formatted])),pin.wordsSha256);
const file=fs.openSync(output,live?'ax':'w',0o600);
const record=row=>fs.writeSync(file,JSON.stringify(row)+'\n');
session(async p=>{
  p.setDefaultTimeout(25000);
  let armed=false,attempts=0,lists=0,fail=false;
  const checks=[],results=[],heldIds=[];
  p.on('request',r=>{
    if(r.url().endsWith('/listen'))checks.push(JSON.parse(r.headers()['x-window']).pass);
  });
  await p.route('**/connectors/*',async route=>{
    try{
      const req=route.request(),path=new URL(req.url()).pathname;
      assert.equal(new URL(req.url()).origin,new URL(p.url()).origin);
      if(path==='/connectors/providers')return route.continue();
      const input=req.postDataJSON();
      if(path==='/connectors/models'){
        assert.deepEqual(input,{provider:'codex'});
        assert.equal(++lists,1);
        if(live)return route.continue();
        return route.fulfill({json:{models:[{id:model,name:model},{id:'test-only',name:'Test'}]}});
      }
      assert.ok(armed&&!fail&&path==='/connectors/review'&&attempts===results.length);
      assert.deepEqual(Object.keys(input).sort(),['answer','connection','items','language','model']);
      assert.deepEqual(input.connection,{provider:'codex'});
      assert.ok(input.model===model&&input.language==='en'&&input.answer==='ru');
      const expected=old[attempts],group=groups[attempts];
      assert.ok(expected&&sha(JSON.stringify(input.items))===expected.digest);
      ++attempts;
      const t=performance.now();
      let response,body;
      if(live){
        response=await route.fetch({maxRedirects:0,maxRetries:0,timeout:165000});
        assert.ok(response.ok());
        body=await response.json();
      }else{
        body={reviews:expected.verdicts.map((verdict,i)=>({id:i+1,verdict,reason:'Example.'}))};
      }
      const ms=Math.max(1,Math.round(performance.now()-t));
      assert.equal(body.reviews.length,expected.ids.length);
      const verdicts=body.reviews.map(({id,verdict,reason},k)=>{
        assert.ok(id===k+1&&typeof reason==='string'&&reason.trim());
        return verdict;
      });
      const row={...expected,ms,verdicts};
      verify(row,group);
      results.push(row);
      record(row);
      console.log('Accepted group',attempts,ms,'ms');
      return response?route.fulfill({response}):route.fulfill({json:body});
    }catch{
      fail=true;
      return route.abort();
    }
  });
  await p.evaluate(data=>{window.recognize=async()=>data},transcript);
  await check(p,video,captions,'en',60000);
  const tab=label=>p.locator('.filters button').filter({hasText:label});
  const suggested=tab('Послушать ещё раз');
  const send=p.locator('.modelSend');
  await p.click('#askText');
  await p.waitForSelector('.modelItem');
  assert.equal(await p.inputValue('#modelProvider'),'builtin');
  await send.click();
  await p.waitForSelector('#modelJump');
  const offline=await suggested.innerText();
  assert.equal(attempts+lists+checks.length,0);
  await p.click('#askText');
  await p.click('#modelProvider-picker');
  await p.locator('.pickSearch').fill('Codex');
  await p.keyboard.press('Enter');
  await p.click('#listModels');
  await p.waitForFunction(id=>[...document.querySelectorAll('#modelName option')].some(o=>o.value===id),model);
  if(await p.inputValue('#modelName')!==model){
    await p.click('#modelName-picker');
    const search=p.locator('.pickSearch');
    if(await search.count())await search.fill(model);
    await p.getByRole('option',{name:new RegExp(model.replace(/\./g,'\\.'),'i')}).first().click();
  }
  assert.equal(await p.inputValue('#modelName'),model);
  await send.click();
  await p.click('#modelDoubts');
  assert.match(await p.innerText('.modelUsage'),/6$/);
  assert.equal(await p.innerText('.modelSummary b'),'Выбрано 47 из 337');
  assert.ok(await p.isChecked('#modelSound'));
  assert.ok(await p.isVisible('#modelSound'));
  assert.ok(lists===1&&attempts===0&&!fail&&checks.length===0);
  const start=performance.now();
  armed=true;
  await send.click();
  await p.waitForFunction(()=>!document.querySelector('#modelDialog')||document.querySelector('.modelError'),
    null,{timeout:1000000});
  armed=false;
  const elapsed=Math.round(performance.now()-start);
  assert.ok(!fail&&attempts===6&&results.length===6);
  assert.ok(checks.every(k=>k==='verify'));
  const detail=await p.innerText('.reviewBreakdown');
  const conclusion=await suggested.innerText();
  const later=tab('Отложено');
  const held=await later.innerText();
  await p.locator('#modelJump').press('Enter');
  assert.equal(await suggested.getAttribute('aria-pressed'),'true');
  assert.ok(await p.locator('#sequencePlay').isVisible());
  await later.click();
  const labels=await p.locator('#notes .finding .reviewHead b').allInnerTexts();
  const why=await p.locator('.listeningReason').allInnerTexts();
  assert.equal(why.length,labels.length);
  for(const [i,s] of labels.entries())heldIds.push({id:s.match(/#(\d+)/)?.[1]||null,audio:why[i].includes('Whisper')});
  const confirmed=heldIds.filter(x=>x.audio).map(x=>Number(x.id));
  assert.ok(await p.isDisabled('#save'));
  const summary={family:'chrome',mode:live?'live':'dry',elapsed,selected:47,checks,confirmed,heldIds,held,
    requested:results.map(r=>r.digest),offline,conclusion,detail};
  record({summary});
  console.log('Verified',offline,conclusion,held,elapsed,'ms');
}).catch(e=>{
  console.error('Stopped',e.name,e.stack?.match(/listening-ui\.cjs:(\d+)/)?.[1]??'');
  process.exitCode=1;
}).finally(()=>fs.closeSync(file));
