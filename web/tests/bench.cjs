// Both modes drive the actual page, including decoding, layout and SRT export.
const fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const assert=require('node:assert/strict');
const {readCues}=new Function(fs.readFileSync('gui/alignment.js','utf8')+'\nreturn {readCues}')();
const desktop=!!process.env.NATIVE;
const {session}=desktop?require('../../scripts/desktop-test.cjs'):require('./session.cjs');
const root=process.env.CUEPROOF_QA_DIR;
const fixture=process.env.MEDIA;
const sha=b=>createHash('sha256').update(b).digest('hex');
const now=()=>Math.round(performance.now());
const results={desktop,tests:[],pid:process.pid};
const plans=(process.env.PLAN||'ru.webm en.webm').split(/\s+/);
const save=()=>fs.writeFileSync(path.join(root,'metrics.json'),JSON.stringify(results,null,1)+'\n');
fs.mkdirSync(root,{recursive:true});
session(async (p,meta)=>{
 results.browser=p.context().browser().version();
 results.document=await p.evaluate(()=>performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd);
 await p.evaluate(()=>{
   window.transcripts=[];
   const post=Worker.prototype.postMessage;
   Worker.prototype.postMessage=function(job,...params){
     if(job?.samples)window.modelCalls=(window.modelCalls||0)+1;
     if(job?.init)window.modelStarts=(window.modelStarts||0)+1;
     if(job?.action==='scan'){
       const run={ms:[],words:[]};
       window.transcripts.push(run);
       const zero=performance.now();
       let last=zero;
       const done=({data})=>{
         if(data.windows){
           const t=performance.now();
           run.ms.push([Math.round(t-last),data.progress,data.words]);
           last=t;
         }
         if(data.error||data.result){
           this.removeEventListener('message',done);
           if(data.error){run.error=data.error;return}
           const {words,formatted,elapsed,duration,windows,fallback}=data.result;
           run.words=words.map(w=>[w.word,w.start,w.end]);
           run.formatted=formatted?.map(w=>[w.word,w.start,w.end]);
           run.windows=windows;run.backend=elapsed;run.duration=duration;run.fallback=fallback;
         }
       };
       this.addEventListener('message',done);
     }
     return post.call(this,job,...params);
   }
 });
 await p.click('#create');
 for(const [i,name] of plans.entries()){
   const file=path.resolve(name.endsWith('.webm')&&!name.includes('-')?'desktop/tests/fixtures':fixture,name);
   const id=String(i).padStart(2,'0')+'-'+path.parse(name).name;
   const lang=name.slice(0,2);
   const result={file:name,sha256:sha(fs.readFileSync(file)),id,lang};
   await p.setInputFiles('#movie',file);
   await p.selectOption('#voice',lang);
   await p.waitForFunction(()=>!document.querySelector('#scan').disabled||/^(?!Читаю дорожки|Reading tracks).+/iu.test(document.querySelector('#status').innerText.trim()),null,{timeout:20000});
   const before=await p.evaluate(()=>window.modelStarts||0);
   result.start=Date.now();
   if(await p.isEnabled('#scan')){
     const start=now();
     await p.click('#scan');
     await p.waitForFunction(()=>document.querySelector('.draftTitle')||(!document.querySelector('#scan').disabled&&document.querySelector('#status').textContent.trim()),null,{timeout:+(process.env.TIMEOUT||600000)});
     result.elapsed=now()-start;
   }
   if(await p.locator('.draftTitle').count()){
     const stamp=now();
     const pending=p.waitForEvent('download');
     await p.click('#save');
     const download=await pending;
     const target=path.join(root,id+'.srt');
     await download.saveAs(target);
     result.exportMs=now()-stamp;
     const text=new TextDecoder('utf8',{fatal:true}).decode(fs.readFileSync(target));
     const cues=readCues(text);
     assert.ok(cues.length);
     let last=0;
     for(const [n,cue] of cues.entries()){
       assert.ok(cue.index===n+1&&cue.start>=last&&cue.end>cue.start);
       last=cue.end;
     }
     const trace=await p.evaluate(()=>window.transcripts.at(-1));
     assert.ok(trace.words.length>0&&!trace.fallback);
     assert.equal(trace.windows,trace.ms.length);
     assert.ok(last<=Math.ceil(trace.duration*1000)+1);
     if(['ru.webm','en.webm'].includes(name))assert.match(text,lang==='ru'?/спутник/iu:/satellite/i);
     fs.writeFileSync(path.join(root,id+'.json'),JSON.stringify(trace)+'\n');
     Object.assign(result,{duration:trace.duration,rtf:result.elapsed/(trace.duration*1000),
       windows:trace.windows,backend:trace.backend,words:trace.words.length,cues:cues.length,
       srt:sha(Buffer.from(text)),last});
     if(process.env.AUDIT){
       const scans=await p.evaluate(()=>window.transcripts.length);
       const audit=now();
       await p.click('#audit');
       await p.waitForSelector('#draftBack');
       result.auditMs=now()-audit;
       result.matched=await p.locator('#summary .totals strong').innerText();
       assert.equal(await p.evaluate(()=>window.transcripts.length),scans);
       await p.click('#draftBack');
       await p.waitForSelector('.draftTitle');
     }
   }else{
     result.error=await p.locator('#status').innerText();
   }
   result.end=Date.now();
   result.modelStarts=await p.evaluate(()=>window.modelStarts||0)-before;
   assert.equal(result.sha256,sha(fs.readFileSync(file)));
   results.tests.push(result);save();
   console.log(id,result.error||[result.elapsed,'ms',result.words,'words',result.windows,'chunks',result.rtf.toFixed(3),'RTF',result.matched||''].join(' '));
   if(!process.env.ALLOW_ERRORS)assert.equal(result.error,undefined);
   await p.click('#wipe');
 }
 save();
},process.env.NATIVE).catch(e=>{console.error(e.stack.slice(0,680));process.exitCode=1})
