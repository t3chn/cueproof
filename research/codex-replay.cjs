// Replay the measured batches through the desktop UI. No CLI or cloud calls.
// Inspect the exact bytes of every text selection before returning stored verdicts.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {session,check}=require('../scripts/desktop-test.cjs');
const {model,verify,batches}=require('./codex-compare.cjs');
const {sha}=require('./text-ranker.cjs');
const dir='target/focus',family=process.env.FAMILY||'chrome';
const mode=process.argv[3]||'quick';
assert.ok(['quick','audio','off','stop','fault','original','probe','local','cancel-local'].includes(mode));
for(const path of ['ui','bench'])fs.mkdirSync(dir+'/'+path,{recursive:true});
const root='target/triage/';
const saved=JSON.parse(fs.readFileSync(root+'baseline-speech.json','utf8'));
assert.equal(sha(JSON.stringify([saved.words,saved.formatted])),require('./2026-12-28-listening.json').wordsSha256);
const plan=batches('doubts');
const runs=require('./2026-12-29-codex.json').runs;
const labels=new Map(runs.film.replay.map(r=>[r.id,r.tag]));
const historical=runs.doubts.results;
const evidence=mode==='original'?historical:fs.existsSync('research/2026-12-29-listening.json')?
  require('./2026-12-29-listening.json').votes:
  fs.readFileSync(dir+'/bench/codex-doubts.jsonl','utf8').trim().split('\n').map(JSON.parse);
assert.equal(evidence.length,plan.length);
evidence.forEach((row,i)=>verify(row,plan[i]));
const allowed=new Set(plan.flatMap(b=>b.subset.map(r=>Number(r.id.split('/')[1]))));
assert.equal(allowed.size,47);
session(async p=>{
  p.setDefaultTimeout(95000);
  const shot=async name=>p.screenshot({path:dir+'/ui/'+family+'-'+mode+'-'+name+'.png',animations:'disabled'});
  const checks=[];
  if(mode==='fault')await p.route('**/listen',r=>r.fulfill({status:422,body:''}));
  p.on('request',r=>{
    if(r.url().endsWith('/listen'))checks.push(JSON.parse(r.headers()['x-window']).pass);
  });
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
      if(mode==='probe'&&seen.length===1)await new Promise(resolve=>setTimeout(resolve,18000));
      if(mode==='audio')await new Promise(resolve=>setTimeout(resolve,expected.ms));
      if(seen.length===1&&['stop','fault','off'].includes(mode))await new Promise(resolve=>setTimeout(resolve,2300));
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
  assert.equal(await filter(/Послушать ещё раз/).innerText(),'Послушать ещё раз 294');
  const later=filter(/Отложено/);
  assert.equal(await later.innerText(),'Отложено 3');
  assert.equal(actual,0);
  const shortcut=p.locator('#quickWhisper');
  assert.equal(await shortcut.innerText(),'Уточнить по звуку · 11');
  if(mode==='local'||mode==='cancel-local'){
    await p.locator('#modelResult').evaluate(el=>el.scrollIntoView({block:'center'}));
    await shot('before');
    const start=performance.now();
    await shortcut.click();
    if(mode==='cancel-local'){
      await p.waitForFunction(()=>document.querySelector('#progress').value>=1);
      await p.click('#verify');
      const atStop=actual;
      await p.waitForTimeout(1500);
      assert.equal(actual,atStop);
      assert.ok(atStop<11);
      assert.equal(seen.length+list,0);
      const rest=Number((await shortcut.innerText()).split(' · ')[1]);
      assert.ok(rest>0&&rest<11);
      await shortcut.click();
    }
    await p.waitForFunction(()=>document.querySelector('.reviewBreakdown')&&!document.querySelector('#quickWhisper')&&
      !document.querySelector('#askText').disabled);
    const elapsed=Math.round(performance.now()-start);
    const detail=await p.innerText('.reviewBreakdown');
    const conclusion=await filter(/Послушать ещё раз/).innerText();
    const held=await later.innerText();
    assert.equal(conclusion,'Послушать ещё раз 291');
    assert.equal(held,'Отложено 6');
    assert.equal(seen.length+list,0);
    assert.ok(await p.locator('#save').isDisabled());
    assert.ok(checks.every(x=>x==='verify'));
    if(mode==='local'){
      assert.equal(actual,11);
      assert.match(detail,/11 из 11/);
    }
    await p.locator('#modelResult').evaluate(el=>el.scrollIntoView({block:'center'}));
    await shot('result');
    await p.click('#modelJump');
    assert.ok(await p.locator('#sequencePlay').isVisible());
    await later.click();
    assert.match(await p.innerText('#notes h2'),/^Отложено · 6/);
    assert.doesNotMatch(await p.innerText('#notes'),/Сверьте на слух|Проверьте число, единицу/);
    const why=await p.locator('.listeningReason').allInnerTexts();
    const headings=await p.locator('#notes .finding .reviewHead b').allInnerTexts();
    const confirmed=headings.flatMap((name,i)=>why[i].includes('Whisper')?[+name.match(/#(\d+)/)[1]]:[]);
    assert.deepEqual(confirmed,[6,1018,1304]);
    fs.writeFileSync(dir+'/bench/replay-'+family+'-'+mode+'.json',JSON.stringify({
      family,mode,elapsed,requested:seen,checks,conclusion,held,confirmed,detail})+'\n');
    console.log('PASS',mode,elapsed,conclusion,held,detail);
    return;
  }
  await p.click('#askText');
  await p.click('#modelProvider-picker');
  await p.locator('.pickSearch').fill('Codex');
  await p.keyboard.press('Enter');
  await p.click('#listModels');
  await send.click();
  const scope=p.locator('#modelDoubts');
  await scope.waitFor();
  assert.match(await scope.innerText(),/47/);
  await shot('scope');
  assert.ok(await p.locator('#modelSound').isHidden());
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
  const toggle=p.locator('#modelSound');
  await toggle.waitFor();
  assert.ok(await toggle.isChecked());
  if(mode==='off')await toggle.uncheck();
  assert.match(await p.innerText('.modelSound'),/до 11\./);
  await shot('doubts');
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
  if(mode==='stop'){
    await p.waitForRequest(r=>r.url().endsWith('/listen'),{timeout:5000});
    await p.keyboard.press('Escape');
    const requests=actual;
    await p.waitForTimeout(2700);
    assert.equal(actual,requests);
    assert.equal(seen.length,1);
    assert.equal(await p.locator('dialog').count(),0);
    assert.ok(await p.locator('#save').isDisabled());
    assert.equal(await later.innerText(),'Отложено 3');
    console.log('PASS stopped both local and external review. No late results.');
    return;
  }
  await p.waitForFunction(()=>!document.querySelector('dialog')||document.querySelector('.modelError'));
  if(fault)throw fault;
  const elapsed=Math.round(performance.now()-start);
  assert.equal(seen.length,6);
  const audio=mode==='audio'||mode==='probe';
  assert.equal(actual,audio?11:mode==='fault'?1:0);
  assert.ok(checks.every(x=>x==='verify'));
  assert.equal(await p.locator('dialog').count(),0);
  assert.equal(await filter(/Ответы модели/).innerText(),'Ответы модели 337');
  assert.equal(await filter(/Сначала важное/).innerText(),'Сначала важное 337');
  const detail=await p.locator('.reviewBreakdown').innerText();
  const conclusion=await filter(/Послушать ещё раз/).innerText();
  const held=await later.innerText();
  console.log(conclusion,held,detail);
  await p.locator('#notes').evaluate(el=>el.scrollIntoView());
  await shot('result');
  assert.equal(await filter(/Меньше риска/).count(),0);
  assert.ok(await p.locator('#save').isDisabled());
  assert.match(detail,mode==='original'?/Codex добавил 17 из 47/:/Codex добавил 16 из 47/);
  if(mode==='fault')assert.match(detail,/прервалась/);
  if(mode==='off')assert.doesNotMatch(detail,/Whisper/);
  await p.click('#modelJump');
  assert.equal(await filter(/Послушать ещё раз/).getAttribute('aria-pressed'),'true');
  assert.ok(await p.locator('#sequencePlay').isVisible());
  await later.click();
  const why=await p.locator('.listeningReason').allInnerTexts();
  const headings=await p.locator('#notes .finding .reviewHead b').allInnerTexts();
  assert.equal(headings.length,why.length);
  const heldIds=headings.map((name,i)=>({id:name.match(/#(\d+)/)?.[1]||null,audio:why[i].includes('Whisper')}));
  const confirmed=heldIds.filter(r=>r.audio).map(r=>Number(r.id));
  console.log(heldIds.map(r=>[r.id,labels.get('track/'+r.id),r.audio]).join(' '));
  for(const r of heldIds){
    if(r.id)assert.ok(['A','N','E','U'].includes(labels.get('track/'+r.id)));
    else assert.match(why[heldIds.indexOf(r)],/буква/);
  }
  if(audio){
    assert.match(detail,/11 из 11/);
    assert.ok(confirmed.length>0);
  }else assert.equal(confirmed.length,0);
  assert.equal(why.length,4+confirmed.length);
  assert.equal(held,'Отложено '+why.length);
  assert.equal(conclusion,'Послушать ещё раз '+((mode==='original'?311:310)-confirmed.length));
  await p.locator('#notes').evaluate(el=>el.scrollIntoView());
  await shot('held');
  await filter(/Сначала важное/).click();
  await p.click('#askText');
  await p.waitForSelector('.modelItem');
  assert.equal(await p.locator('#modelDoubts').count(),0);
  assert.equal(await count.innerText(),'Выбрано 0 из 337');
  await p.keyboard.press('Escape');
  const summary={family,mode,elapsed,requested:seen,selected:visible.size,checks,conclusion,held,heldIds,confirmed,detail};
  fs.writeFileSync(dir+'/bench/replay-'+family+'-'+mode+'.json',JSON.stringify(summary)+'\n');
  console.log('PASS',family,elapsed,'ms of UI replay, 47 selected, six identical groups, zero external calls.');
}).catch(e=>{console.error(e);process.exitCode=1});
