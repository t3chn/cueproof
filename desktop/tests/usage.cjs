// Exercise the real local app. Intercept each new tab before any network I/O.
const {session}=require('../../scripts/desktop-test.cjs');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const output=process.env.CUEPROOF_QA_DIR||'target/desktop';
const version=fs.readFileSync('desktop/Cargo.toml','utf8').match(/^version = "([^"]+)"/m)[1];
const platform=({darwin:'macos',linux:'linux',win32:'windows'})[process.platform]+'-'+process.arch;

session(async p=>{
  const root='https://cueproof.heurema.dev/';
  const requests=[];
  await p.context().route(root+'**',route=>{
    const r=route.request();
    requests.push([r.method(),r.url().split('#')[0],r.headers().referer??'',r.postData()]);
    return route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><title>Offline test</title>'});
  });
  async function openTab(trigger,lang){
    const index=requests.length;
    const [tab]=await Promise.all([p.context().waitForEvent('page',{timeout:15000}),trigger()]);
    await tab.waitForURL(url=>url.href.startsWith(root+'?lang='+lang+'#'),{waitUntil:'domcontentloaded',timeout:15000});
    assert.deepEqual(requests.slice(index),[['GET',root+'?lang='+lang,'',null]]);
    assert.equal(await tab.evaluate(()=>window.opener===null&&!document.referrer),true);
    const fragment=new URL(tab.url()).hash;
    await tab.close();
    return fragment;
  }
  async function preview(){
    await p.click('#usage');
    await p.waitForSelector('#usageBuild');
    assert.match(await p.textContent('#usageBuild'),new RegExp('Desktop '+version));
    assert.equal(await p.isChecked('#usageConsent'),false);
    assert.equal(await p.isDisabled('#usageContinue'),true);
    return JSON.parse(await p.textContent('#usagePayload'));
  }
  const close=()=>p.click('#usageCancel');
  const picture=name=>p.screenshot({path:path.join(output,'usage-'+name+'.png')});
  const fits=()=>p.evaluate(()=>['html','#usageDialog'].every(s=>{
    const el=document.querySelector(s);
    return el.scrollWidth<=el.clientWidth+1;
  }));
  await p.waitForFunction(()=>desk.build!==null);
  await picture('start');
  assert.equal(await p.textContent('#feedback'),'Написать нам ↗');
  assert.match(await p.getAttribute('#feedback','title'),/улучшение.*ошибке.*отзыв/);
  assert.equal(await p.locator('#usageSource option[value=qa]').count(),0);
  assert.equal(await p.isVisible('#usageDialog'),false);
  await p.evaluate(()=>document.querySelector('#feedback').click());
  const initial=await preview();
  assert.match(initial.id,/^[a-f0-9]{32}$/);
  assert.deepEqual(initial,{v:1,id:initial.id,version,platform,source:'unknown',actions:['launch']});
  await p.check('#usageConsent');
  await p.keyboard.press('Escape');
  assert.equal(await p.isVisible('#usageDialog'),false);
  await p.waitForFunction(()=>document.activeElement.id==='usage',null,{timeout:3000});
  assert.deepEqual(requests,[]);
  // The browser queues close. Moving to feedback before it fires must not
  // redirect the next keystroke to the button that opened the dialog.
  assert.equal(await p.evaluate(async()=>{
    const dialog=document.querySelector('#usageDialog');
    document.querySelector('#usage').click();
    const closed=new Promise(resolve=>dialog.addEventListener('close',resolve,{once:true}));
    dialog.close();
    document.querySelector('#feedback').focus();
    await closed;
    return document.activeElement.id;
  }),'feedback');
  assert.equal(await openTab(()=>p.locator('#feedback').press('Enter'),'ru'),'#feedback');

  // A cancelled comparison, a built-in example and a mixed pair never count as real work.
  await p.click('#diff');
  await p.evaluate(()=>{
    document.querySelector('#demo').click();
    document.querySelector('#reset').click();
  });
  assert.deepEqual((await preview()).actions,['launch']);
  await close();
  await p.click('#reset');
  await p.click('#demo');
  await p.waitForSelector('#output h2');
  assert.deepEqual((await preview()).actions,['launch','sample']);
  await close();
  const choose=async i=>p.locator('#fileMode input[type=file]').nth(i).setInputFiles({
    name:i?'export.srt':'original.srt',mimeType:'application/x-subrip',
    buffer:Buffer.from('1\n00:00:01,000 --> 00:00:02,000\nPRIVATE-TEST-LINE\n')});
  await choose(0);
  await p.click('#check');
  await p.waitForSelector('#output h2');
  assert.deepEqual((await preview()).actions,['launch','sample']);
  await close();
  await choose(1);
  await p.click('#check');
  await p.waitForSelector('#output h2');
  assert.deepEqual((await preview()).actions,['launch','sample','compare']);
  await close();

  // Deliberately use the exact name of the built-in demo, with user-selected inputs.
  await p.click('#listen');
  await p.setInputFiles('#movie','desktop/examples/satellite-ru.wav');
  await p.setInputFiles('#subtitle',{name:'PRIVATE-TEST.srt',mimeType:'text/plain',buffer:Buffer.from('unparseable private text')});
  await p.click('#scan');
  await p.waitForFunction(()=>document.querySelector('#status').textContent&&!document.querySelector('#scan').disabled);
  assert.deepEqual((await preview()).actions,['launch','sample','compare','error']);
  await close();
  const text='1\n00:00:00,030 --> 00:00:01,390\nКогда вы звоните кому-то\n\n2\n00:00:03,960 --> 00:00:05,200\nвы используете компас.';
  await p.setInputFiles('#subtitle',{name:'satellite-ru.srt',mimeType:'text/plain',buffer:Buffer.from(text)});
  await p.click('#scan');
  const row=p.locator('#notes .finding').first();
  await row.getByRole('button',{name:'Исправить',exact:true}).click();
  await row.getByRole('button',{name:'По времени речи',exact:true}).click();
  await row.getByRole('button',{name:'Применить',exact:true}).click();
  await p.click('#audit');
  await p.waitForSelector('#draft');
  const saving=p.waitForEvent('download');
  await p.click('#save');
  await (await saving).saveAs(path.join(output,'usage-reviewed.srt'));
  const actions=['launch','sample','check','compare','edit','recheck','export','error'];
  assert.deepEqual(await preview(),{...initial,actions});
  assert.equal(await fits(),true);
  await picture('ru');
  await p.locator('#usageDataLabel').press('Enter');
  assert.equal(await p.isVisible('#usagePayload'),true);
  await picture('ru-data');
  await p.check('#usageConsent');
  await p.locator('#usageSource-picker').press('Enter');
  await p.fill('#usageDialog .pickSearch','GitHub');
  await p.keyboard.press('Enter');
  assert.equal(await p.inputValue('#usageSource'),'github');
  assert.equal(await p.isChecked('#usageConsent'),false);
  await p.check('#usageConsent');
  await p.check('#usageReturn');
  assert.equal(await p.isDisabled('#usageContinue'),true);
  await p.evaluate(()=>{
    const field=document.querySelector('#usageSource');
    field.add(new Option('bad','PRIVATE-TEST'));
    field.add(new Option('test','qa'));
  });
  await p.selectOption('#usageSource','PRIVATE-TEST');
  await p.check('#usageConsent');
  assert.equal(await p.isDisabled('#usageContinue'),true);
  await p.selectOption('#usageSource','qa');
  await close();
  await p.click('#lang');
  assert.equal(await p.textContent('#feedback'),'Talk to us ↗');
  assert.match(await p.getAttribute('#feedback','title'),/improvement.*bug.*feedback/);
  assert.equal(await openTab(()=>p.click('#feedback'),'en'),'#feedback');
  await p.setViewportSize({width:375,height:710});
  const reviewed=await preview();
  assert.deepEqual(reviewed,{...initial,source:'qa',actions:[...actions,'return']});
  assert.equal(await fits(),true);
  await picture('en-mobile');
  assert.equal(await p.isVisible('#usagePayload'),false);
  await p.click('#usageDataLabel');
  assert.equal(await p.isVisible('#usagePayload'),true);
  assert.equal(await fits(),true);
  await p.check('#usageConsent');
  await p.evaluate(()=>document.querySelector('#usageContinue').click());
  assert.equal(requests.length,2);
  const displayed=await p.textContent('#usagePayload');
  const fragment=await openTab(()=>p.click('#usageContinue'),'en');
  assert.match(fragment,/^#usage=[A-Za-z0-9_-]+$/);
  assert.equal(Buffer.from(fragment.slice(7),'base64url').toString('utf8'),displayed);
  assert.equal(await p.isDisabled('#usageContinue'),true);
  await close();
  await p.click('#wipe');
  assert.deepEqual(await preview(),reviewed);
  for(const field of ['#usageSource-picker','#usageReturn'])assert.equal(await p.isDisabled(field),true);
  await p.check('#usageConsent');
  assert.equal(await openTab(()=>p.locator('#usageContinue').press('Enter'),'en'),fragment);
  assert.equal(requests.length,4);
  fs.writeFileSync(path.join(output,'qa-wire.json'),JSON.stringify({fragment,expected:reviewed},null,2)+'\n');
  assert.equal(await p.evaluate(id=>!JSON.stringify(history.state).includes(id)&&
    !JSON.stringify(localStorage).includes(id)&&!JSON.stringify(sessionStorage).includes(id),initial.id),true);
  await p.reload();
  await p.waitForFunction(()=>desk.build!==null);
  await p.click('#usage');
  assert.equal(await p.isVisible('#usageForm'),false);
  await p.click('#usageClose');
  await p.click('#create');
  assert.equal(await p.isVisible('#movie'),true);
  assert.equal(requests.length,4);
  console.log('Usage OK',version,platform,'RU/EN, decline, actions, no unexpected traffic, isolated tabs, exact retry and reload');
}).catch(e=>{console.error(e);process.exitCode=1});
