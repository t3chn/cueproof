const {chromium}=require('../target/gui-tools/node_modules/playwright-core');
const fs=require('fs');
(async()=>{
 const video=process.argv[2]==='video';
 const browser=await chromium.launch({channel:'chrome'});
 try{
 const p=await browser.newPage({offline:true});
 await p.goto(require('url').pathToFileURL(require('path').resolve('target/Cueproof-Video.html')).href);
 await p.evaluate(()=>{const f=document.querySelector('#movie'); f.replaceWith(f.cloneNode())});
 for(const lang of ['ru','en']){
  await p.setInputFiles('#movie','target/asr/'+lang+(lang==='ru'?'-90':'-42')+(video?'.webm':'.wav'));
  const r=await p.evaluate(async lang=>{
    const t=performance.now();
    const data=await recognize(document.querySelector('#movie').files[0],lang,new AbortController().signal,()=>{});
    return {...data,elapsed:(performance.now()-t)/1000};
  },lang);
  console.log(lang,r.elapsed,r.audioEnd);
  fs.writeFileSync('target/asr/'+lang+(video?'-vosk.json':'-voskwav.json'),JSON.stringify(r));
 }
 }finally{await browser.close()}
})();
