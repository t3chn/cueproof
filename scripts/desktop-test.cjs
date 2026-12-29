// Usage: node scripts/desktop-test.cjs [executable] [movie] [srt] [lang].
const playwright=process.env.PW_CURRENT?require('../target/desktop/pw-new/node_modules/playwright-core'):require('../target/gui-tools/node_modules/playwright-core');
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {once}=require('node:events');

const path=require('node:path');

const exe=process.argv[2]||'target/desktop/build/release/cueproof-desktop';
async function session(test,executable=exe){
  const app=spawn(executable,['--listen'],{stdio:['ignore','pipe','pipe']});
  let browser;
  const errors=[];
  app.stderr.on('data',b=>console.warn(b.toString().slice(0,300)));
  try{
    const url=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('No local URL')),process.env.EMULATED?60000:12000);
      app.once('error',reject);
      app.once('exit',code=>reject(Error('Exited '+code)));
      app.stdout.once('data',b=>{clearTimeout(timer);resolve(b.toString().trim())});
    });
    const {origin,hash}=new URL(url);
    assert.equal(new URL(url).hostname,'127.0.0.1');
    assert.equal(hash.length,65);
    const unauthorized=await fetch(origin+'/listen',{method:'POST',headers:{Origin:origin}});
    assert.equal(unauthorized.status,403);
    const wrongOrigin=await fetch(origin+'/listen',{method:'POST',headers:{Origin:'https://example.invalid','X-Cueproof':hash.slice(1)}});
    assert.equal(wrongOrigin.status,403);
    const extra=await fetch(origin+'/v4_ctc.int8.onnx');
    assert.equal(extra.status,404);
    const family=process.env.FAMILY||'chrome';
    const chromium=process.env.CHROMIUM_EXECUTABLE
      ? {executablePath:process.env.CHROMIUM_EXECUTABLE} : {channel:'chrome'};
    browser=family==='chrome'?await playwright.chromium.launch(chromium):await playwright[family].launch();
    const p=await browser.newPage({locale:'ru-RU',viewport:{width:1280,height:920}});
    const allowed=u=>u.startsWith(origin+'/')||u.startsWith('blob:')||u.startsWith('data:');
    if(process.env.PERF) p.context().on('request',r=>{
      if(!allowed(r.url()))errors.push('Unexpected request outside the desktop app');
    });
    else await p.context().route('**/*',r=>{
      const u=r.request().url();
      if(allowed(u))return r.continue();
      errors.push('Unexpected request outside the desktop app');
      return r.abort();
    });
    p.on('pageerror',e=>errors.push(e.message));
    p.on('console',m=>{if(m.type()==='error') console.log('Browser:',m.text().slice(0,180))});
    p.setDefaultTimeout(90000);
    await p.goto(url);
    await p.waitForSelector('#scan');
    assert.equal(new URL(p.url()).hash,'');
    await test(p,app);
    assert.deepEqual(errors,[]);
  }finally{
    if(browser)await browser.close();
    if(app.exitCode===null)app.kill('SIGTERM');
  }
}
async function check(p,movie,sub,lang='ru',timeout=120000){
  await p.selectOption('#voice',lang);
  await p.setInputFiles('#movie',movie);
  await p.setInputFiles('#subtitle',sub);
  const t=Date.now();
  await p.click('#scan');
  await p.waitForFunction(()=>document.querySelector('#notes h2')||(!document.querySelector('#scan').disabled&&document.querySelector('#status').textContent),null,{timeout});
  const report=await p.locator('#notes').innerText();
  if(!report)throw Error('Check failed: '+await p.locator('#status').innerText());
  console.log(path.basename(movie),Date.now()-t,'ms',report.slice(0,245));
  return report;
}
if(require.main===module)session(async (p,app)=>{
  await p.screenshot({path:'target/desktop/start.png'});
  const paths=process.argv.slice(3);
  if(paths.length){
    await check(p,paths[0],paths[1],paths[2]||'ru',1800000);
  }else{
    await check(p,'target/ru.mp4','target/ru.srt');
    await p.screenshot({path:'target/desktop/report.png',fullPage:true});
    await check(p,'target/asr/ru-90.webm','target/asr/ru-real.srt');
  }
  await p.screenshot({path:'target/desktop/last.png'});
}).catch(e=>{console.error(e);process.exitCode=1});
module.exports={session,check};

