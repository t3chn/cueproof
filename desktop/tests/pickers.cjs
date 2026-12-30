// Exercise what a keyboard or pointer user sees. The native server serves the
// public provider catalog only. No CLI sign-in or provider requests in this test.
const assert=require('node:assert/strict');
const {session}=require('../../scripts/desktop-test.cjs');
session(async p=>{
  p.setDefaultTimeout(process.env.EMULATED?120000:10000);
  const traffic=[];
  await p.route('**/connectors/*',r=>{
    const route=new URL(r.request().url()).pathname;
    traffic.push(route);
    return route.endsWith('/providers')?r.continue():r.abort();
  });
  const key=k=>p.keyboard.press(k);
  const current=()=>p.evaluate(()=>document.activeElement.id);
  const value=id=>p.inputValue('#'+id);
  const menu=id=>p.locator('#'+id+'-picker');
  const search=p.locator('.pickSearch');
  const option=text=>p.getByRole('option',{name:text});
  const fit=async()=>{
    const issues=await p.evaluate(()=>{
      const bad=[];
      if(document.documentElement.scrollWidth>innerWidth+1)bad.push('page');
      const edges=document.querySelectorAll('.pickPopup,dialog[open],.panel .actions button');
      for(const e of edges){
        const b=e.getBoundingClientRect();
        if(!b.width||!b.height)continue;
        if(b.x<-.5||b.right>innerWidth+.5)bad.push(e.id||e.className);
        if(e.matches('.pickPopup,dialog')&&(b.y<-.5||b.bottom>innerHeight+.5))bad.push('height');
      }
      for(const e of document.querySelectorAll('.drop')){
        const a=e.querySelector('.fileArt').getBoundingClientRect();
        const b=e.querySelector('span').getBoundingClientRect();
        if(a.width&&a.right>b.left+.1&&a.bottom>b.top+.1)bad.push('overlap');
      }
      return bad;
    });
    assert.deepEqual(issues,[]);
  };
  for(const width of [320,375,390,460,565,601,759,800,970,1024,1180,1480]){
    await p.setViewportSize({width,height:750});
    await fit();
  }
  await p.setViewportSize({width:1280,height:860});
  assert.equal(await p.locator('select[aria-hidden=true][tabindex="-1"]').count(),await p.locator('select').count());
  const russian=p.getByRole('radio',{name:'Русский'});
  await russian.focus();
  await key('ArrowRight');
  assert.equal(await value('voice'),'en');
  await key('ArrowRight');
  assert.equal(await value('voice'),'ru');
  await p.click('#options');
  await menu('slack').click();
  await key('Home');
  await key('Escape');
  assert.equal(await value('slack'),'500');
  assert.equal(await current(),'slack-picker');
  await key('Enter');
  await key('End');
  await key('Enter');
  assert.equal(await value('slack'),'1000');
  await menu('speed').click();
  await option('15').click();
  assert.equal(await value('speed'),'15');
  await menu('speed').click();
  await p.click('h1');
  assert.equal(await p.locator('.pickPopup').count(),0);
  await p.click('#diff');
  await menu('limit').click();
  await key('Home');
  await key('Enter');
  assert.equal(await value('limit'),'0');
  await p.click('#listen');
  await p.evaluate(()=>{
    const original=desk.connector;
    const state=window.pickerTest={calls:[],error:'codexSignIn'};
    desk.connector=async(action,body,signal)=>{
      if(action==='providers')return original(action,body,signal);
      state.calls.push([action,body]);
      if(action==='models'){
        if(state.error)throw Error(state.error);
        return {models:Array.from({length:2500},(_,i)=>({id:'gpt-test-'+(1000+i),name:'gpt-test-'+(1000+i)}))};
      }
      if(action==='review')return {reviews:body.items.map((_,i)=>({id:i+1,verdict:i?'match':'check',reason:'Fixture.'}))};
      throw Error('unexpected');
    };
  });
  await p.click('#modelOptions');
  await menu('modelProvider').waitFor();
  assert.equal(await current(),'modelProvider-picker');
  await key('Space');
  await search.waitFor();
  assert.equal(await option('Выберите сервис').count(),0);
  await search.fill('zzzz');
  assert.equal(await p.getByRole('option').count(),0);
  await key('Enter');
  assert.equal(await value('modelProvider'),'builtin');
  await key('Escape');
  assert.ok(await p.locator('#modelDialog').isVisible());
  assert.equal(await current(),'modelProvider-picker');
  await menu('modelProvider').click();
  await key('Tab');
  assert.equal(await p.locator('.pickPopup').count(),0);
  await menu('modelProvider').click();
  await search.fill('codex');
  await key('Enter');
  assert.equal(await value('modelProvider'),'codex');
  assert.equal(await p.locator('#modelKey,#modelBase,#modelManual').count(),0);
  assert.equal(await p.locator('#testModel').isVisible(),false);
  assert.deepEqual(await p.evaluate(()=>window.pickerTest.calls),[]);
  await p.click('#listModels');
  await p.locator('.modelError').filter({hasText:'Войдите в Codex'}).waitFor();
  assert.deepEqual(await p.evaluate(()=>window.pickerTest.calls),[['models',{provider:'codex'}]]);
  await p.evaluate(()=>{window.pickerTest.error=null});
  await p.click('#listModels');
  await p.waitForFunction(()=>document.getElementById('modelName').options.length>2000);
  await menu('modelName').click();
  assert.ok(await p.getByRole('option').count()<=75);
  await key('End');
  await key('Enter');
  assert.equal(await value('modelName'),'gpt-test-3499');
  await p.locator('#modelName').evaluate(el=>{
    for(const option of el.options){
      option.disabled=!option.value||option.value==='gpt-test-1000'||option.value==='gpt-test-3499';
    }
  });
  await menu('modelName').click();
  await key('Home');
  await key('Enter');
  assert.equal(await value('modelName'),'gpt-test-1001');
  await menu('modelName').click();
  await key('End');
  await key('Enter');
  assert.equal(await value('modelName'),'gpt-test-3498');
  await p.setViewportSize({width:340,height:550});
  await menu('modelName').click();
  await fit();
  await search.fill('2084');
  await option('gpt-test-2084').click();
  assert.equal(await value('modelName'),'gpt-test-2084');
  await p.click('#testModel');
  await p.locator('.modelStatus').filter({hasText:'равнозначной'}).waitFor();
  const events=await p.evaluate(()=>window.pickerTest.calls);
  assert.equal(events.length,3);
  assert.equal(events[2][1].model,'gpt-test-2084');
  assert.deepEqual(events[2][1].connection,{provider:'codex'});
  assert.equal(events[2][1].items.length,2);
  await menu('modelProvider').click();
  await search.fill('другой');
  await key('Enter');
  assert.equal(await value('modelProvider'),'custom');
  await menu('modelWire').click();
  await key('End');
  await key('Enter');
  assert.equal(await value('modelWire'),'ollama');
  await menu('modelAuth').click();
  await option('Bearer').click();
  assert.equal(await value('modelAuth'),'bearer');
  await fit();
  await menu('modelAuth').click();
  await key('Escape');
  await key('Escape');
  await p.locator('#modelDialog').waitFor({state:'detached'});
  assert.equal(await current(),'modelOptions');
  assert.deepEqual(traffic,['/connectors/providers']);
  console.log('OK. Keyboard, pointer, focus, 12 widths, 2500 models, no sign-in or remote calls.');
}).catch(e=>{console.error(e);process.exitCode=1});
