const {session}=require('../../scripts/desktop-test.cjs');
const assert=require('node:assert/strict');
session(async p=>{
  const dir='target/desktop/';
  const name=process.env.FAMILY||'chrome';
  const button=p.locator('#hearDemo');
  for(const lang of ['ru','en']){
    if(lang==='en')await p.click('#lang');
    assert.equal(await p.inputValue('#voice'),lang);
    await p.screenshot({path:dir+name+'-'+lang+'-start.png',fullPage:true});
    await button.click();
    await p.waitForSelector('#notes h2',{timeout:process.env.EMULATED?240000:15000});
    const text=await p.locator('#notes').innerText();
    console.log(lang,text);
    assert.equal(await p.locator('#notes .finding').count(),3);
    assert.match(text,lang==='ru'?/тысячи миль/:/thousands of miles/i);
    assert.match(text,lang==='ru'?/спутник/i:/satellite/i);
    assert.match(text,lang==='ru'?/раньше на/:/early by/i);
    await p.screenshot({path:dir+name+'-'+lang+'-example.png',fullPage:true});
    const word=p.locator('.wordAudio').filter({hasText:lang==='ru'?/спутник/i:/satellite/i}).first();
    assert.ok(await word.isVisible());
    await word.press('Enter');
    await p.waitForFunction(()=>!document.querySelector('#film').paused&&document.querySelector('#film').currentTime>3.8);
    const wordTime=await p.locator('#film').evaluate(v=>v.currentTime);
    console.log('Auditioned highlighted word at',wordTime.toFixed(2));
    await p.locator('.seek').last().click();
    await p.waitForFunction(()=>!document.querySelector('#film').paused&&document.querySelector('#film').currentTime>3.8);
    assert.ok(await p.locator('#peaks').isVisible());
    await p.locator('#peaks').press('Home');
    await p.waitForFunction(()=>document.querySelector('#film').currentTime<.1);
    await p.setViewportSize({width:390,height:864});
    assert.ok(await p.locator('#trackRow').isHidden());
    assert.equal(await p.locator('#previewInfo').innerText(),'');
    await p.screenshot({path:dir+name+'-'+lang+'-phone.png',fullPage:true});
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await p.setViewportSize({width:1280,height:920});
    await p.click('#wipe');
  }
}).catch(e=>{console.error(e);process.exitCode=1});
