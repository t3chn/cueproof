// Verify lazy codec loading, hearing excerpts and an independent second pass.
const {session,check}=require('../../scripts/desktop-test.cjs');
const assert=require('node:assert/strict');
session(async p=>{
 const loaded=[];
 p.on('response',r=>{
   const path=new URL(r.url()).pathname;
   if(/^\/(ac3|dts)\.js$/.test(path)){
      assert.equal(r.status(),200);loaded.push(path);
   }
 });
 for(const codec of ['aac','ac3','dts','eac3']){
   loaded.length=0;
   const file=codec==='aac'?'base.mp4':'film-'+codec+'.mkv';
   const path='target/desktop/formats/'+file;
   const captions={name:'test.srt',mimeType:'text/plain',buffer:Buffer.from(
     require('node:fs').readFileSync('target/asr/ru-real.srt','utf8').replace('Дорогие друзья','Дорогие коллеги'))};
   await check(p,path,'target/asr/ru-real.srt');
   const count=()=>p.locator('.finding').count();
   const total=()=>p.locator('#summary .totals strong').innerText();
   const known=await count();
   // Lossy encodings can change recognition of other words. Compare
   // against the actual clean caption track on the identical decoded audio.
   assert.ok(known<=(codec==='dts'?1:0));
   assert.equal(await total(),(27-known)+' / 27');
   await p.setInputFiles('#subtitle',captions);
   await p.click('#scan');
   await p.waitForFunction(()=>!document.getElementById('scan').disabled);
   const finding=p.locator('.finding').filter({hasText:'Дорогие коллеги'});
   assert.equal(await finding.count(),1);
   assert.match(await finding.innerText(),/дорогие друзья/i);
   assert.equal(await count(),known+1);
   assert.equal(await total(),(26-known)+' / 27');
   const addon=codec==='dts'?'/dts.js':'/ac3.js';
   assert.deepEqual(loaded,codec==='aac'?[]:[addon]);
   await finding.locator('.seek').click();
   if(codec!=='aac')await p.waitForFunction(()=>document.querySelector('#previewInfo').textContent.includes('выбранная'));
   else await p.waitForFunction(()=>!document.querySelector('#film').paused);
   await finding.locator('.again').click();
   await p.waitForFunction(()=>!document.getElementById('scan').disabled);
   const feedback=await finding.innerText();
   assert.equal(await p.locator('.conclusion').count(),1);
   assert.match(feedback.split('Whisper с контекстом').at(-1),/друзья/i);
   assert.deepEqual(loaded,codec==='aac'?[]:[addon,addon,addon]);
   console.log(codec,'scan + playback + second pass OK');
   await p.click('#wipe');
 }
}).catch(e=>{console.error(e);process.exitCode=1});
