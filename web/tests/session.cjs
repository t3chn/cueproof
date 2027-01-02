const fs=require('node:fs');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const assert=require('node:assert/strict');
const pw=require('../../target/desktop/pw-new/node_modules/playwright-core');
const target=pathToFileURL(process.env.CUEPROOF_WEB||path.resolve('target/Cueproof Web.html')).href;
const family=process.env.FAMILY||'chrome';
const out=process.env.CUEPROOF_QA_DIR||'target/web-qa';
const mark=()=>Math.round(performance.now());
async function session(test){
 const chromium=family==='chrome'||family==='edge';
 const engine=family==='chrome'&&process.env.CHROMIUM_EXECUTABLE
   ? {executablePath:process.env.CHROMIUM_EXECUTABLE} : {channel:family==='edge'?'msedge':'chrome'};
 const browser=chromium?await pw.chromium.launch({...engine,args:['--disable-background-networking','--disable-sync']}):await pw[family].launch();
 const meta={family,browser:browser.version(),http:[],errors:[],jobs:[],blocked:[]};
 const stem=path.basename(process.argv[1],'.cjs');
 fs.mkdirSync(out,{recursive:true});
 try{
 const ctx=await browser.newContext({locale:'ru-RU',viewport:{width:1280,height:920},offline:true,acceptDownloads:true});
 ctx.on('request',r=>{if(/^https?:|^wss?:/i.test(r.url()))meta.http.push(r.method()+' '+new URL(r.url()).protocol)});
 await ctx.addInitScript(({stock,kernel})=>{
  const send=Worker.prototype.postMessage;
  window.runs=[];
  window.kernels=[];
  const sizes=new WeakMap();
  // Register on construction, before the application installs onmessage.
  // Worker is a standalone EventTarget. A later listener can see a detached
  // buffer after a queued sibling starts, even with capture enabled.
  window.Worker=class extends Worker{
    constructor(...args){
      super(...args);
      this.addEventListener('message',({data})=>{
        if(data?.ready&&sizes.has(this)){
          window.kernels.push({fast:data.fast,kernel:data.kernel,
            inputBytes:sizes.get(this),bytes:data.giga?.byteLength});
          sizes.delete(this);
        }
      });
    }
  };
  Worker.prototype.postMessage=function(job,...args){
   if(job?.init&&job?.samples){
     if(stock)job.init.accelerate=false;
     if(kernel)job.init.kernel=kernel;
     sizes.set(this,job.init.giga?.byteLength);
   }
   if(job?.action==='scan'){
    const run={t0:performance.now(),windows:0,progress:[]};
    window.runs.push(run);
    const done=({data})=>{
     if(data.windows){run.windows=data.windows;run.progress.push([Math.round(performance.now()-run.t0),data.progress,data.words])}
     if(data.error||data.result){
      this.removeEventListener('message',done);
      run.ms=Math.round(performance.now()-run.t0);
      run.error=data.error;run.backend=data.result?.elapsed;
      if(data.result)run.words=data.result.words.map(w=>[w.word,w.start,w.end]);
     }
    };
    this.addEventListener('message',done);
   }
   return send.call(this,job,...args);
  };
  window.addEventListener('securitypolicyviolation',e=>console.error('CSP',e.violatedDirective));
 },{stock:process.env.CUEPROOF_TEST_STOCK==='1',kernel:process.env.CUEPROOF_TEST_KERNEL});
 const p=await ctx.newPage();
 p.on('websocket',s=>meta.http.push('socket '+new URL(s.url()).protocol));
 p.on('console',m=>{if(m.text().startsWith('CSP '))meta.blocked.push(m.text())});
 p.setDefaultTimeout(35000);
 p.on('pageerror',e=>{console.log('ERROR',e.message.slice(0,204));meta.errors.push(e.message.slice(0,180))});
 p.on('console',m=>{if(m.type()==='error'&&!m.text().includes('[W:onnxruntime:'))console.log('console',m.text().slice(0,250))});
 p.on('console',m=>{if(m.text().startsWith('GPU commands submitted'))console.log(m.text())});
 p.on('crash',()=>console.log('PAGE CRASH'));
 try{
 const start=mark();
 await p.goto(target,{waitUntil:'domcontentloaded',timeout:90000});
 await p.waitForSelector('#scan');
 meta.openMs=mark()-start;
 meta.env=await p.evaluate(()=>({offline:!navigator.onLine,protocol:location.protocol,isolated:crossOriginIsolated,gpu:!!navigator.gpu,media:typeof AudioDecoder,memory:navigator.deviceMemory,cores:navigator.hardwareConcurrency,ready:performance.getEntriesByName('cueproof-ready')[0]?.startTime}));
 console.log(family,meta.browser,meta.openMs,'ms loaded',JSON.stringify(meta.env));
 assert.equal(meta.env.protocol,'file:');
 assert.equal(meta.env.offline,true);
 await test(p,meta);
 assert.deepEqual(meta.errors,[]);assert.deepEqual(meta.http,[]);assert.deepEqual(meta.blocked,[]);
 meta.success=true;
 }catch(e){
 console.log('Status',await p.locator('#status').textContent({timeout:1600}).catch(()=>'?'));
 await p.screenshot({path:path.join(out,stem+'-error.png'),timeout:4000}).catch(()=>{});throw e;
 }finally{
   meta.jobs=await p.evaluate(()=>window.runs).catch(()=>[]);
   meta.kernels=await p.evaluate(()=>window.kernels).catch(()=>[]);
 }
 }finally{fs.writeFileSync(path.join(out,stem+'.json'),JSON.stringify(meta,null,2)+'\n');await browser.close()}
}
module.exports={session};
