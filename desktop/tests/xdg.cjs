// Run this through xdg-open in a disposable Linux environment with
// BROWSER pointing to a wrapper which forwards the given URL to this file.
const {chromium}=require('../../target/gui-tools/node_modules/playwright-core');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
  const url=new URL(process.argv[2]);
  assert.ok(url.protocol==='http:'&&url.hostname==='127.0.0.1'&&url.hash.length===65);
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
  try{
    const p=await browser.newPage({locale:'en-US',viewport:{width:1280,height:930}});
    const external=[];
    await p.context().route('**/*',route=>{
      const path=route.request().url();
      if(path.startsWith(url.origin+'/')||path.startsWith('blob:')||path.startsWith('data:'))return route.continue();
      external.push(true);
      return route.abort();
    });
    await p.goto(url.href);
    await p.waitForSelector('#hearDemo');
    assert.equal(new URL(p.url()).hash,'');
    assert.equal(await p.inputValue('#voice'),'en');
    await p.getByRole('button',{name:'Try a sample'}).click();
    await p.waitForSelector('#notes h2',{timeout:120000});
    assert.equal(await p.locator('.finding').count(),3);
    await p.getByRole('button',{name:/Listen to satellite/i}).click();
    await p.waitForFunction(()=>!document.querySelector('video').paused);
    await p.screenshot({path:'target/desktop/xdg-start.png',fullPage:true});
    assert.equal(external.length,0);
    fs.writeFileSync('/tmp/xdg-result','started and played');
  }finally{await browser.close()}
})().catch(e=>{
  console.error('Browser launch test failed:',e.name,String(e.message).replace(/https?:\/\/\S+/g,'[local URL]').slice(0,180));
  process.exitCode=1;
});
