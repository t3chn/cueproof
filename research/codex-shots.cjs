// Capture the actual two-language desktop screens. All provider calls except
// the public preset names are blocked, including both sign-in methods.
const {session}=require('../scripts/desktop-test.cjs');
const assert=require('node:assert/strict');
session(async p=>{
  const log=[];
  await p.route('**/connectors/*',route=>{
    const name=new URL(route.request().url()).pathname.split('/').at(-1);
    log.push(name);
    return name==='providers'?route.continue():route.abort();
  });
  const dir='target/session-29/candidate/ui/';
  const shot=async name=>{
    await p.evaluate(()=>window.scrollTo(0,0));
    await p.screenshot({path:dir+name+'.png',fullPage:true,animations:'disabled'});
  };
  for(const lang of ['ru','en']){
    if(lang==='en')await p.click('#lang');
    assert.equal(await p.inputValue('#voice'),lang);
    await shot('start-'+lang);
    await p.click('#modelOptions');
    await p.click('#modelProvider-picker');
    await shot('menu-'+lang);
    await p.locator('.pickSearch').fill(lang==='ru'?'другой':'other');
    await p.keyboard.press('Enter');
    assert.equal(await p.inputValue('#modelProvider'),'custom');
    await p.locator('#modelBase').waitFor();
    await shot('server-'+lang);
    await p.click('#modelProvider-picker');
    await p.locator('.pickSearch').fill(lang==='ru'?'встроенная':'built');
    await p.keyboard.press('Enter');
    await p.click('.modelClose');
    await p.click('#hearDemo');
    await p.locator('#notes .finding').first().waitFor();
    await shot('report-'+lang);
    await p.click('#askText');
    await p.locator('.modelItem').first().waitFor();
    await p.click('.modelSend');
    await p.locator('#modelResult').waitFor();
    await p.locator('.filters button').filter({hasText:lang==='ru'?'Ответы модели':'Model replies'}).click();
    assert.equal(await p.locator('.textNote').count(),2);
    await shot('text-'+lang);
    await p.click('#wipe');
    await p.locator('#notes .finding').first().waitFor({state:'detached'});
  }
  assert.ok(log.length>0&&log.every(r=>r==='providers'));
  console.log('PASS local documentation screens, both languages, no sign-in and no provider calls');
}).catch(e=>{console.error(e.name,e.message.slice(0,190));process.exitCode=1});
