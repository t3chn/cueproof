// Exercise the consent and account UI with a synthetic signed-in account. Only
// provider metadata uses the native app. No sign-in, browser or account call.
const assert=require('node:assert/strict'),fs=require('node:fs');
const {session}=require('../../scripts/desktop-test.cjs');
const folder='target/connectors',family=process.env.FAMILY||'chrome';
fs.mkdirSync(folder,{recursive:true});
session(async p=>{
  p.setDefaultTimeout(process.env.EMULATED?240000:18000);
  const traffic=[];
  await p.route('**/connectors/*',r=>{
    traffic.push(new URL(r.request().url()).pathname);
    if(r.request().url().endsWith('/providers'))return r.continue();
    return r.abort();
  });
  await p.evaluate(()=>{
    const call=desk.connector;
    const login={profiles:1,pending:false,error:null,active:null};
    const receipt=window.planTest={log:[],approve:false,quota:true};
    desk.connector=async(action,body={})=>{
      if(action==='providers')return call(action);
      receipt.log.push([action,JSON.stringify(body)]);
      if(action==='begin'){
        if(body.slot!==1)throw Error('invalid');
        login.pending=true;
      }
      if(action==='cancel')login.pending=false;
      if(action==='status'&&login.pending&&receipt.approve){
        login.pending=false;
        login.active={slot:1,email:'test@example.invalid',id:'bound',welcome:true,enabled:true};
      }
      if(action==='acknowledge'||action==='logout'){
        if(body.account!==login.active.id)throw Error('signIn');
        if(action==='acknowledge')login.active.welcome=false;
        if(action==='logout')login.active=null;
      }
      if(action==='models'){
        if(!login.active?.enabled||login.active.welcome||body.account!==login.active.id||
            body.provider!=='chatgpt'||body.key||body.base)throw Error('denied');
        return {models:[{id:'sample-model',name:'Plan option'},{id:'another-visible',name:'Visible'}]};
      }
      if(action==='review'){
        if(body.connection.provider!=='chatgpt'||body.connection.account!==login.active?.id||
          Object.keys(body.connection).length!==2||body.model!=='sample-model')throw Error('invalid');
        if(receipt.quota)throw Error('quota');
        return {reviews:body.items.map((l,i)=>({id:i+1,verdict:i===0?'check':'match',reason:'Two synthetic lines.'}))};
      }
      return structuredClone(login);
    };
  });
  const button=p.locator('[data-oai-siwc-button]');
  const list=p.locator('#listModels');
  const test=p.locator('#testModel');
  const reviews=()=>p.evaluate(()=>window.planTest.log.filter(([action])=>action==='review').length);
  await p.click('#options');
  await p.click('#modelOptions');
  await p.selectOption('#modelProvider','chatgpt');
  await button.waitFor();
  assert.equal(await p.locator('#modelAccount option').count(),2);
  assert.equal(await p.locator('#modelKey').count(),0);
  await button.click();
  await p.locator('.modelStatus').filter({hasText:'Завершите'}).waitFor();
  await p.click('.modelBack');
  await p.waitForFunction(()=>window.planTest.log.some(([n])=>n==='cancel'));
  await p.evaluate(()=>{window.planTest.approve=true});
  await button.click();
  await p.locator('.modelWelcome').waitFor();
  assert.equal(await list.count(),0);
  assert.equal(await test.isVisible(),false);
  await p.click('.modelWelcome button');
  await list.waitFor();
  assert.equal(await p.locator('input#modelName, #modelManual').count(),0);
  assert.equal(await test.isVisible(),false);
  await list.click();
  await p.waitForSelector('#modelName:not([disabled])');
  await p.selectOption('#modelName','sample-model');
  assert.equal(await p.locator('#modelName option').count(),3);
  assert.equal(await reviews(),0);
  await test.click();
  await p.locator('.modelError').filter({hasText:'Лимит'}).waitFor();
  assert.equal(await reviews(),1);
  assert.equal(await p.getAttribute('.modelPlan a','href'),'https://chatgpt.com/settings/usage');
  await p.evaluate(()=>{window.planTest.quota=false});
  await p.keyboard.press('Escape');
  await p.click('#options');
  await p.click('#hearDemo');
  await p.waitForSelector('.textQuery');
  await p.click('#askText');
  await p.waitForSelector('.modelItem');
  await p.waitForSelector('.modelBrief');
  assert.equal(await reviews(),1);
  assert.match(await p.innerText('.modelPlan'),/Используется тариф ChatGPT/);
  await p.screenshot({path:folder+'/'+family+'-plan-mock.png'});
  await p.click('.modelSend');
  await p.waitForSelector('.textNote');
  assert.equal(await reviews(),2);
  assert.match(await p.locator('.textNote').first().innerText(),/ChatGPT.*sample-model/);
  assert.equal(await p.locator('#save').isDisabled(),true);
  await p.locator('.textQuery').first().click();
  await p.locator('.modelAuth button').filter({hasText:'Выйти'}).click();
  await button.waitFor();
  assert.equal(await p.locator('.modelSend').isDisabled(),true);
  assert.equal(await p.locator('#modelName').count(),0);
  assert.equal(await reviews(),2);
  assert.equal(await p.evaluate(()=>sessionStorage.length+localStorage.length),0);
  assert.deepEqual(traffic,['/connectors/providers']);
  console.log(family,'OK. Mock plan sign-in, cancel, scoped consent, model list, quota, confirmation and logout. No real account traffic.');
}).catch(e=>{console.error(e);process.exitCode=1});
