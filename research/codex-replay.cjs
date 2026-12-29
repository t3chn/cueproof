// Replay the measured batches through the desktop UI. No CLI or cloud calls.
// Inspect the exact bytes of every text selection before returning stored verdicts.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {session,check}=require('../scripts/desktop-test.cjs');
const {model,verify,batches}=require('./codex-compare.cjs');
const {sha}=require('./text-ranker.cjs');
const dir='target/session-29',family=process.env.FAMILY||'chrome';
const root='target/triage/';
const saved=JSON.parse(fs.readFileSync(root+'baseline-speech.json','utf8'));
assert.equal(sha(JSON.stringify([saved.words,saved.formatted])),require('./2026-12-28-listening.json').wordsSha256);
const plan=batches('doubts');
const evidence=fs.readFileSync(dir+'/bench/doubts.jsonl','utf8').trim().split('\n').map(JSON.parse);
assert.equal(evidence.length,plan.length);
evidence.forEach((row,i)=>verify(row,plan[i]));
const allowed=new Set(plan.flatMap(b=>b.subset.map(r=>Number(r.id.split('/')[1]))));
assert.equal(allowed.size,47);
session(async p=>{
  p.setDefaultTimeout(25000);
  let actual=0,list=0,fault;
  const seen=[];
  p.on('request',r=>{if(r.url().endsWith('/listen'))++actual});
  await p.route('**/connectors/*',async route=>{
    try{
      const req=route.request();
      const name=new URL(req.url()).pathname.split('/').at(-1);
      if(name==='providers')return route.continue();
      const data=req.postDataJSON();
      if(name==='models'){
        assert.deepEqual(data,{provider:'codex'});
        ++list;
        return route.fulfill({json:{models:[{name:model,id:model}]}});
      }
      assert.equal(name,'review');
      assert.deepEqual(data.connection,{provider:'codex'});
      assert.equal(data.model,model);
      assert.equal(data.language,'en');
      // The language of the answer can differ from the language of speech.
      assert.equal(data.answer,'ru');
      const expected=evidence[seen.length];
      const hash=sha(JSON.stringify(data.items));
      assert.equal(hash,expected.digest);
      seen.push(hash);
      return route.fulfill({json:{reviews:expected.verdicts.map((verdict,i)=>({id:i+1,verdict,reason:'Replay.'}))}});
    }catch(e){fault=e;return route.abort()}
  });
  await p.evaluate(data=>{window.recognize=async()=>data},saved);
  await check(p,root+'small.mp4',root+'clean-voices.srt','en',30000);
  const filter=text=>p.locator('.filters button').filter({hasText:text});
  assert.equal(await filter(/Сначала важное/).innerText(),'Сначала важное 337');
  await p.click('#askText');
  await p.waitForSelector('.modelItem');
  assert.equal(await p.inputValue('#modelProvider'),'builtin');
  assert.equal(await p.locator('#modelDoubts').count(),0);
  const send=p.locator('.modelSend');
  await send.click();
  await p.waitForSelector('#modelResult');
  assert.equal(await filter(/Послушать ещё раз/).innerText(),'Послушать ещё раз 290');
  await p.click('#askText');
  await p.click('#modelProvider-picker');
  await p.locator('.pickSearch').fill('Codex');
  await p.keyboard.press('Enter');
  await p.click('#listModels');
  await send.click();
  const scope=p.locator('#modelDoubts');
  await scope.waitFor();
  assert.match(await scope.innerText(),/47/);
  await p.screenshot({path:dir+'/ui/'+family+'-scope.png',animations:'disabled'});
  await scope.click();
  const count=p.locator('.modelSummary b');
  const cost=p.locator('.modelUsage');
  assert.equal(await count.innerText(),'Выбрано 47 из 337');
  assert.match(await cost.innerText(),/6$/);
  assert.equal(list,1);
  assert.equal(seen.length,0);
  await scope.click();
  assert.equal(await count.innerText(),'Выбрано 47 из 337');
  assert.match(await cost.innerText(),/6$/);
  await scope.click();
  const checkboxes=p.locator('.modelItem input');
  await checkboxes.first().uncheck();
  assert.equal(await count.innerText(),'Выбрано 46 из 337');
  await p.locator('.modelSwitches button').filter({hasText:'Выбрать все'}).click();
  assert.equal(await count.innerText(),'Выбрано 47 из 337');
  await p.screenshot({path:dir+'/ui/'+family+'-doubts.png',animations:'disabled'});
  const visible=new Set();
  for(let i=0;i<4;i++){
    for(const label of await p.locator('.modelItem b').allTextContents()){
      assert.match(label,/Cueproof сомневается/);
      const id=Number(label.match(/#(\d+)/)[1]);
      assert.ok(allowed.has(id));
      visible.add(id);
    }
    if(i<3)await p.locator('.modelPager button').last().click();
  }
  assert.deepEqual(visible,allowed);
  assert.equal(seen.length,0);
  const start=performance.now();
  await send.click();
  await p.waitForFunction(()=>!document.querySelector('dialog')||document.querySelector('.modelError'));
  if(fault)throw fault;
  const elapsed=Math.round(performance.now()-start);
  assert.equal(seen.length,6);
  assert.equal(actual,0);
  assert.equal(await p.locator('dialog').count(),0);
  assert.equal(await filter(/Ответы модели/).innerText(),'Ответы модели 337');
  assert.equal(await filter(/Сначала важное/).innerText(),'Сначала важное 337');
  assert.equal(await filter(/Послушать ещё раз/).innerText(),'Послушать ещё раз 312');
  assert.equal(await filter(/Меньше риска/).count(),0);
  assert.ok(await p.locator('#save').isDisabled());
  assert.match(await p.locator('.reviewBreakdown').innerText(),/22 из 47\. Cueproof добавил ещё 290\./);
  await p.click('#askText');
  await p.waitForSelector('.modelItem');
  assert.equal(await p.locator('#modelDoubts').count(),0);
  assert.equal(await count.innerText(),'Выбрано 0 из 337');
  await p.keyboard.press('Escape');
  const summary={family,elapsed,requested:seen,selected:visible.size,rawSpeechRequests:actual};
  fs.writeFileSync(dir+'/bench/replay-'+family+'.json',JSON.stringify(summary)+'\n');
  console.log('PASS',family,elapsed,'ms of UI replay, 47 selected, six identical groups, zero external calls.');
}).catch(e=>{console.error(e);process.exitCode=1});
