// Offline layout and data consistency checks for the public aggregate view.
const {pathToFileURL}=require('node:url');
const assert=require('node:assert/strict');
const path=require('node:path');
const pw=require('../target/desktop/pw-new/node_modules/playwright-core');
const url=pathToFileURL(path.resolve(__dirname,'2026-12-29-codex.html')).href;
const browser=process.env.FAMILY||'chrome';
const image=type=>'target/session-29/ui/'+browser+'-bench-'+type+'.png';
async function test(){
  const engine=browser==='chrome'?await pw.chromium.launch({channel:'chrome'}):await pw[browser].launch();
  try{
    const p=await engine.newPage({locale:'ru-RU',viewport:{width:1230,height:940}});
    const errors=[];
    p.on('pageerror',e=>errors.push(e.name));
    p.on('request',req=>{if(req.url()!==url)errors.push('Unexpected request')});
    await p.goto(url);
    assert.equal(await p.innerText('#total'),'312');
    assert.equal(await p.innerText('#cx .val:last-child'),'10:22');
    await p.screenshot({path:image('desktop'),fullPage:true});
    for(const [key,items,count,time] of [['unfiltered','337','100','17:05'],['offline','290','95','14:42'],
      ['focused','312','99','16:00'],['combined','311','98','15:58']]){
      await p.locator('label:has([value='+key+'])').click();
      assert.equal(await p.innerText('#total'),items);
      assert.ok((await p.innerText('#flag')).startsWith(count));
      assert.equal(await p.innerText('#audio'),time);
    }
    for(const [key,a,b,c] of [['en','87 из 97','40 из 62','7:35'],['ru','6 из 11','54 из 79','2:47'],
      ['real','93 из 108','94 из 141','10:22']]){
      await p.locator('label:has([value='+key+'])').click();
      assert.deepEqual(await p.locator('#cx .val').allTextContents(),[a,b,c]);
    }
    for(const width of [1560,1180,960,760,640,580,390,360,320]){
      await p.setViewportSize({width,height:844});
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      if(width===390)await p.screenshot({path:image('phone'),fullPage:true});
    }
    await p.locator('[value=real]').focus();
    await p.keyboard.press('ArrowRight');
    assert.equal(await p.innerText('#cx .val:last-child'),'2:47');
    assert.deepEqual(errors,[]);
    console.log('PASS',browser,'4 queues, 3 language views, 9 widths, local only');
  }finally{await engine.close()}
}
test().catch(e=>{console.error(e.name,e.message.slice(0,220));process.exitCode=1});
