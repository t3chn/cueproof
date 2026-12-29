// Changing a model invalidates its probe. Advancing to the preview must never
// send the selection as a side effect of the second click in a double click.
const assert=require('node:assert/strict');
const {session}=require('../../scripts/desktop-test.cjs');
session(async p=>{
  p.setDefaultTimeout(process.env.EMULATED?120000:20000);
  const events=[];
  let one=false;
  await p.route('**/connectors/*',async r=>{
    const name=new URL(r.request().url()).pathname.split('/').at(-1);
    if(name==='providers')return r.continue();
    const body=r.request().postDataJSON();
    if(name==='models'&&body.provider==='codex'){
      const ids=one?['gpt-test-b']:['gpt-test-a','gpt-test-b'];
      return r.fulfill({json:{models:ids.map(id=>({id,name:id}))}});
    }
    if(name!=='review'||body.connection.provider!=='codex')return r.abort();
    events.push(body.model);
    const reviews=body.items.map((x,i)=>({id:x.id,verdict:i?'match':'check',reason:'Fixture.'}));
    await r.fulfill({json:{reviews}});
  });
  const change=async id=>{
    await p.click('#modelName-picker');
    await p.getByRole('option',{name:id,exact:true}).click();
  };
  await p.click('#hearDemo');
  await p.waitForSelector('#notes .finding',{timeout:process.env.EMULATED?240000:45000});
  await p.click('#askText');
  await p.click('#modelProvider-picker');
  await p.locator('.pickSearch').fill('Codex');
  await p.keyboard.press('Enter');
  await p.click('#listModels');
  await p.waitForFunction(()=>document.querySelector('#modelName')?.options.length===3);
  await change('gpt-test-a');
  const status=p.locator('.modelStatus');
  assert.doesNotMatch(await status.innerText(),/Выберите модель/);
  await p.click('#testModel');
  await status.filter({hasText:'равнозначной'}).waitFor();
  assert.deepEqual(events,['gpt-test-a']);
  await change('gpt-test-b');
  assert.equal(await status.textContent(),'');
  one=true;
  await p.click('#listModels');
  await p.waitForFunction(()=>document.querySelector('#modelName')?.options.length===2);
  assert.equal(await p.inputValue('#modelName'),'gpt-test-b');
  assert.doesNotMatch(await status.innerText(),/Выберите модель/);
  const send=p.locator('.modelSend');
  await send.dblclick();
  await p.waitForSelector('.modelItem');
  assert.equal(await status.textContent(),'');
  assert.deepEqual(events,['gpt-test-a']);
  assert.ok(await p.locator('.modelItem input:checked').count());
  await p.click('.modelBrief button');
  await send.focus();
  await p.keyboard.press('Enter');
  assert.equal(await p.evaluate(()=>document.activeElement.className),'modelSummary');
  await p.keyboard.press('Enter');
  assert.deepEqual(events,['gpt-test-a']);
  await send.click();
  await p.waitForSelector('#modelResult');
  assert.deepEqual(events,['gpt-test-a','gpt-test-b']);
  console.log('PASS switched models, single model refresh, double click and keyboard confirmation, isolated replies.');
}).catch(e=>{console.error(e.name,e.message.slice(0,250));process.exitCode=1});
