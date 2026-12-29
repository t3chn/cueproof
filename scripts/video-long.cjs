const {chromium}=require('../target/gui-tools/node_modules/playwright-core');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({channel:'chrome'});
 try{
 const p=await browser.newPage({offline:true,locale:'ru-RU'});
 p.setDefaultTimeout(140000);
 p.on('pageerror',e=>console.error(e.message.slice(0,250)));
 await p.goto(require('url').pathToFileURL(require('path').resolve('target/Cueproof-Video.html')).href);
 await p.setInputFiles('#subtitle','target/ru.srt');
 for (const file of ['mute','silence','long']){
  await p.setInputFiles('#movie','target/'+file+'.mp4');
  await p.click('#scan');
  if(file==='long'){
   await p.waitForSelector('progress:visible');
   await p.click('#wipe');
   assert(await p.locator('#scan').isEnabled());
   assert.equal(await p.locator('#notes h2').count(),0);
   console.log('cancel ok');
   const cues=[];
   const stamp=n=>[0,Math.floor(n/60),n%60].map(x=>String(x).padStart(2,'0')).join(':')+',000';
   for(let i=0;i<8;i++){
    for(const [t,text] of [[1,'Сегодня хорошая погода'],[6,'Мы идём гулять в парк'],[11,'Дети играют на улице']]){
     const n=t+i*15;
     cues.push((cues.length+1)+'\n'+stamp(n)+' --> '+stamp(n+2)+'\n'+text);
    }
   }
   await p.setInputFiles('#subtitle',{name:'length.srt',mimeType:'text/plain',buffer:Buffer.from(cues.join('\n\n'))});
   const t=Date.now();
   await p.click('#scan');
   await p.waitForSelector('#notes h2');
   console.log('long',Date.now()-t,await p.locator('#summary').innerText(),(await p.locator('#notes').innerText()).slice(-350));
   assert.match(await p.locator('#summary .totals strong').innerText(),/^\d+ \/ 24$/);
  }else{
   await p.waitForFunction(()=>!document.getElementById('scan').disabled);
   const info=await p.locator('#status').innerText();
   console.log(file,info);
   assert(info.includes(file==='mute'?'звуковой дорожки':'не распознаны'));
  }
 }
 } finally{await browser.close()}
})();
