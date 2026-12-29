const {chromium}=require('../target/gui-tools/node_modules/playwright-core');
const assert=require('node:assert/strict');
const fs=require('fs');
(async()=>{
 const browser=await chromium.launch({channel:'chrome'});
 try{
 const p=await browser.newPage({offline:true,locale:'ru-RU',viewport:{width:1180,height:930}});
 p.setDefaultTimeout(30000);
 p.on('pageerror',e=>console.error(e.message.slice(0,250)));
 p.on('console',m=>{if(m.type()==='error')console.log(m.text().slice(0,200))});
 await p.goto(require('url').pathToFileURL(require('path').resolve('target/Cueproof-Video.html')).href);
 await p.screenshot({path:'target/video-start.png'});
 const data={
 ru:'1\n00:00:02,000 --> 00:00:03,700\nСегодня хорошая погода\n\n2\n00:00:11,000 --> 00:00:11,500\nДети играют дома',
 en:'1\n00:00:01,000 --> 00:00:03,000\nThe train will arrive at the station.\n\n2\n00:00:06,000 --> 00:00:08,000\nPlease remember to bring your passport.\n\n3\n00:00:11,000 --> 00:00:13,000\nThe doors will close in five minutes.'
 };
 for(const lang of ['ru','en']){
  await p.selectOption('#voice',lang);
  await p.setInputFiles('#movie','target/'+lang+'.mp4');
  await p.setInputFiles('#subtitle',{name:lang+'.srt',mimeType:'text/plain',buffer:Buffer.from(data[lang])});
  await p.click('#scan');
  await p.waitForFunction(()=>document.querySelector('#notes h2')||(!document.getElementById('scan').disabled&&document.getElementById('status').textContent));
  console.log(await p.locator('#status').innerText(),await p.locator('#notes').innerText());
  assert(await p.locator('.finding').count()>0);
  if(lang==='ru'){
   await p.screenshot({path:'target/video-report.png',fullPage:true});
   await p.locator('.seek').nth(1).click();
   await p.waitForFunction(()=>document.getElementById('film').currentTime>5);
   await p.evaluate(()=>document.getElementById('film').pause());
   await p.getByText('Исправить',{exact:true}).first().click();
   await p.getByText('По времени речи',{exact:true}).click();
   await p.getByText('Применить',{exact:true}).click();
   assert.equal(await p.locator('.finding').count(),3);
   await p.getByText('Добавить реплику',{exact:true}).click();
   await p.getByText('Применить',{exact:true}).click();
   const [file]=await Promise.all([p.waitForEvent('download'),p.click('#save')]);
   const edited=fs.readFileSync(await file.path(),'utf8');
   console.log('saved',edited);
   assert(edited.includes('00:00:00,990') && edited.includes('мы идём гулять в парк'));
   p.once('dialog',dialog=>dialog.accept());
   await p.setInputFiles('#subtitle',await file.path().then(path=>({name:'check.srt',mimeType:'text/plain',buffer:fs.readFileSync(path)})));
   await p.click('#scan');
   await p.waitForSelector('#notes h2');
   assert(!(await p.locator('#notes').innerText()).includes('Проверьте синхронизацию'));
  }
 }
 await p.setInputFiles('#movie','target/vosk-test.wav');
 await p.setInputFiles('#subtitle',{name:'digits.srt',mimeType:'text/plain',buffer:Buffer.from('1\n00:00:00,840 --> 00:00:02,600\none zero zero zero one\n\n2\n00:00:06,000 --> 00:00:08,000\nzero one eight zero three')});
 await p.click('#scan');
 await p.waitForSelector('#notes h2');
 console.log('Real audio',await p.locator('#notes').innerText());
 assert((await p.locator('#notes').innerText()).includes('Речь без субтитров'));
 await p.setViewportSize({width:375,height:812});
 assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await p.click('#diff');
 await p.click('#demo');
 await p.getByText('Позже на 450 мс').waitFor();
 }finally{await browser.close()}
})();
