// Explicit live acceptance run. Only the two synthetic probes and the same
// six deliberate edits in public webm examples may leave this machine.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {session}=require('../scripts/desktop-test.cjs');
const {fixture}=require('../desktop/tests/real-text.cjs');
const {sha}=require('./text-ranker.cjs');
const {model}=require('./codex-compare.cjs');
// The same WebM produced one extra exact English match in Firefox and
// WebKit in the original baseline. Keep the per-browser reference pinned.
const family=process.env.FAMILY||'chrome';
assert.ok(['chrome','firefox','webkit'].includes(family));
const reference=require('./2026-12-28-connectors.json').continuous[family].edits;
const root='target/session-29';
const live=process.argv[3]==='--public-examples-via-chatgpt';
assert.ok(live||process.argv[3]==='--dry-run');
const file=root+'/bench/'+(live?'webm':'dry-run')+'.jsonl';
if(live){
  assert.equal(family,'chrome');
  assert.ok(!fs.existsSync(file));
}
console.log('Reference',family);
const evidence=(key,stats)=>{
  fs.appendFileSync(file,JSON.stringify({key,...stats})+'\n',{mode:0o600});
  console.log(key,JSON.stringify(stats));
};
const canonical=new Function(fs.readFileSync('gui/alignment.js','utf8')+
  '\nreturn s=>readCues(s).map(({index,start,end,text})=>({index,start,end,text}));')();
session(async p=>{
  p.setDefaultTimeout(15000);
  const shots=async name=>{
    if(!live)return;
    await p.screenshot({path:root+'/ui/'+name+'.png',fullPage:true,animations:'disabled'});
  };
  const api=path=>new URL(path).pathname.split('/').at(-1);
  let expected,transcriptions=0,sent=0,lists=0,violation=false;
  p.on('request',r=>{if(api(r.url())==='listen')++transcriptions});
  await p.route('**/connectors/*',async route=>{
    const req=route.request();
    const path=api(req.url());
    if(path==='providers')return route.continue();
    const input=req.postDataJSON();
    if(path==='models'&&JSON.stringify(input)==='{"provider":"codex"}'&&!lists++){
      if(live)return route.continue();
      return route.fulfill({json:{models:[{id:model,name:model},...Array.from({length:9},(_,i)=>({id:'gpt-test-'+i,name:'Test'}))]}});
    }
    if(path==='review'&&expected&&input.model===model&&JSON.stringify(input.connection)==='{"provider":"codex"}'&&
       input.items.length===expected.length&&input.items.every((item,i)=>item.id===i+1&&item.subtitle===expected[i]&&
         Object.keys(item).every(k=>['id','subtitle','heard','alternative'].includes(k)))){
      ++sent;
      expected=null;
      if(live)return route.continue();
      return route.fulfill({json:{reviews:input.items.map((_,i)=>({id:i+1,verdict:i===1&&input.items.length===2?'match':'check',reason:'Test.'}))}});
    }
    violation=true;
    return route.abort();
  });
  const pick=async(id,query)=>{
    await p.click('#'+id+'-picker');
    const search=p.locator('.pickSearch');
    if(await search.count())await search.fill(query);
    await p.getByRole('option',{name:new RegExp(query.replace(/\./g,'\\.'),'i')}).click();
  };
  const submit=async(selector,lines)=>{
    assert.ok(!violation&&!expected);
    const previous=sent;
    expected=lines;
    const response=p.waitForResponse(r=>api(r.url())==='review',{timeout:180000});
    const start=performance.now();
    await p.click(selector);
    const raw=await response;
    const reply=await raw.json();
    const ms=Math.round(performance.now()-start);
    assert.equal(sent,previous+1);
    assert.ok(raw.ok()&&!violation&&!expected,'request failed');
    assert.equal(reply.reviews.length,lines.length);
    return {ms,verdicts:reply.reviews.map((item,i)=>{
      assert.equal(item.id,i+1);
      assert.ok(['match','asr','check','uncertain'].includes(item.verdict));
      assert.ok(item.reason.trim());
      return item.verdict;
    })};
  };
  await shots('Home-RU');
  assert.equal(await p.locator('.languageStrip [aria-checked=true]').innerText(),'Русский');
  await p.click('#modelOptions');
  await pick('modelProvider','Codex');
  assert.equal(await p.locator('#modelBase,#modelManual,#modelKey').count(),0);
  assert.equal(sent+lists,0);
  await p.click('#listModels');
  await p.waitForFunction(()=>document.querySelector('#modelName')?.options.length>2);
  const size=await p.locator('#modelName option').count()-1;
  await pick('modelName',model);
  assert.equal(await p.inputValue('#modelName'),model);
  assert.equal(sent,0);
  const trial=await submit('#testModel',['Дверь не закрыта.','Поезд прибыл.']);
  evidence('probe',{model,size,...trial});
  await p.locator('.modelStatus').filter({hasText:'Ответ за'}).waitFor();
  await shots('Connected-RU');
  await p.click('.modelBack');
  await p.locator('dialog').waitFor({state:'detached'});
  for(const lang of ['ru','en']){
    const ru=lang==='ru',ref=reference[lang];
    const {original,clean,video,sub,mutated,changes}=fixture(lang);
    const data=canonical(mutated);
    assert.equal(sha(original),ref.original);
    assert.equal(sha(mutated),ref.mutated);
    assert.equal(sha(fs.readFileSync(video)),ref.video);
    if(!ru)await p.click('#lang');
    const row=idx=>p.locator('.finding').filter({hasText:new RegExp('#'+idx+'\\b')});
    const current=()=>p.locator('#summary .totals strong').innerText();
    assert.equal(await p.inputValue('#voice'),lang);
    const old=transcriptions;
    await p.setInputFiles('#movie',video);
    await p.setInputFiles('#subtitle',sub);
    const start=performance.now();
    await p.click('#scan');
    await p.waitForSelector('#notes h2',{timeout:120000});
    const scanMs=Math.round(performance.now()-start);
    assert.equal(await current(),ref.baseline);
    const recognized=transcriptions;
    assert.ok(recognized>old);
    const replace=async text=>{
      await p.setInputFiles('#subtitle',{name:'fixture.srt',mimeType:'application/x-subrip',buffer:Buffer.from(text)});
      await p.click('#scan');
      await p.waitForSelector('#notes h2');
    };
    await replace(mutated);
    assert.equal(await current(),ref.edited);
    const filters=p.locator('.filters button');
    await filters.filter({hasText:ru?/^Слова /:/^Words /}).click();
    await p.click('#askText');
    await p.waitForSelector('.modelItem');
    assert.equal(await p.inputValue('#modelProvider'),'codex');
    assert.equal(await p.inputValue('#modelName'),model);
    await p.locator('.modelSwitches button').filter({hasText:ru?'Снять все':'Clear'}).click();
    const wanted=changes.map(([idx])=>idx);
    for(const idx of wanted){
      await p.getByRole('checkbox',{name:new RegExp('#'+idx+'\\b')}).check();
    }
    assert.equal(await p.locator('.modelItem input:checked').count(),3);
    assert.equal(sent,ru?1:2);
    const approved=await p.locator('.modelItem:has(input:checked) b').allTextContents();
    const order=approved.map(s=>Number(s.match(/#(\d+)/)[1]));
    assert.deepEqual([...order].sort((a,b)=>a-b),wanted);
    const result=await submit('.modelSend',order.map(i=>data[i-1].text));
    evidence(lang+'-review',{ids:order,scanMs,...result});
    await p.waitForSelector('#modelResult');
    assert.equal(await p.locator('.textNote').count(),3);
    assert.ok(await p.locator('#save').isDisabled());
    for(const idx of order)assert.match(await row(idx).locator('.textNote').innerText(),/Codex CLI/);
    for(const idx of order){
      const line=row(idx);
      await line.getByRole('button',{name:ru?'Исправить':'Edit',exact:true}).click();
      await line.locator('textarea').fill(clean[idx-1].text);
      await line.getByRole('button',{name:ru?'Применить':'Apply',exact:true}).click();
    }
    await p.click('#audit');
    await p.locator('#draft').waitFor();
    assert.ok((await p.innerText('#draft')).includes(ref.baseline));
    const done=p.waitForEvent('download');
    await p.click('#save');
    const file=await done;
    const fixed=fs.readFileSync(await file.path(),'utf8');
    assert.deepEqual(canonical(fixed),clean);
    await replace(fixed);
    assert.equal(await current(),ref.baseline);
    assert.equal(transcriptions,recognized);
    evidence(lang+'-restore',{fixed:sha(fixed),baseline:ref.baseline,edited:ref.edited,requests:recognized-old,repeat:0});
    await p.click('#wipe');
  }
  assert.ok(!violation);
  assert.equal(sent,3);
  assert.equal(lists,1);
  console.log('OK',live?'live':'dry run');
}).catch(e=>{
  console.error('Stopped',e.name,e.code??'',e.stack?.match(/codex-ui.cjs:(\d+)/)?.[1]??'');
  process.exitCode=1;
});
