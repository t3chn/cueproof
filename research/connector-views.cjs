// Capture unmodified product views. The settings screen stays signed out.
const {session}=require('../scripts/desktop-test.cjs');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const root='target/connectors/screens';
fs.mkdirSync(root,{recursive:true});
session(async p=>{
  const traffic=[];
  p.on('request',r=>{
    const url=new URL(r.url());
    if(url.pathname.startsWith('/connectors/'))traffic.push(url.pathname);
  });
  for(const lang of ['ru','en']){
    const ru=lang==='ru';
    if(!ru)await p.click('#lang');
    await p.setViewportSize({width:1080,height:1060});
    await p.click('#hearDemo');
    await p.waitForSelector('.textQuery');
    await p.mouse.move(12,12);
    await p.evaluate(()=>scrollTo(0,0));
    await p.screenshot({path:root+'/sample-'+lang+'.png',fullPage:true});
    await p.click('#askText');
    await p.waitForSelector('.modelItem');
    assert.equal(await p.inputValue('#modelProvider'),'builtin');
    await p.screenshot({path:root+'/offline-'+lang+'.png'});
    await p.click('.modelSend');
    await p.waitForSelector('#modelResult');
    await p.locator('.filters button').filter({hasText:ru?/Ответы модели/:/Model replies/}).click();
    assert.equal(await p.locator('.textNote').count(),2);
    await p.mouse.move(12,12);
    await p.setViewportSize({width:1080,height:720});
    await p.locator('#review').evaluate(el=>el.scrollIntoView({block:'center'}));
    const y=await p.locator('#review').evaluate(el=>el.getBoundingClientRect().top+scrollY);
    const h=await p.locator('#review').evaluate(el=>el.getBoundingClientRect().height);
    await p.screenshot({path:root+'/report-'+lang+'.png',clip:{x:0,y:Math.max(0,y-16),width:1080,height:h+32},fullPage:true});
    await p.click('#wipe');
    await p.setViewportSize({width:1080,height:840});
    await p.click('#options');
    await p.click('#modelOptions');
    await p.waitForSelector('#modelProvider');
    await p.selectOption('#modelProvider','chatgpt');
    await p.waitForSelector('.planSignIn');
    await p.mouse.move(12,12);
    // No authentication request. Account access is not part of this test.
    await p.screenshot({path:root+'/settings-'+lang+'.png'});
    await p.selectOption('#modelProvider','custom');
    await p.waitForSelector('#modelBase');
    await p.screenshot({path:root+'/server-'+lang+'.png'});
    await p.selectOption('#modelProvider','builtin');
    await p.keyboard.press('Escape');
    await p.click('#options');
  }
  assert.ok(traffic.every(s=>['/connectors/providers','/connectors/status'].includes(s)));
  console.log('PASS, speech examples, offline review, unsigned account settings and server form. Only local metadata calls.',traffic.length);
}).catch(e=>{console.error(e);process.exitCode=1});
