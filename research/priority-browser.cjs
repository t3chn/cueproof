// Browser-only replay on the exact same saved recognition. Measure the click
// through the first rendered report without Playwright selector polling time.
const {session,check}=require('../scripts/desktop-test.cjs');
const fs=require('node:fs'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const root='target/triage/';
const input=fs.readFileSync(process.env.SPEECH||root+'baseline-speech.json','utf8');
const record=JSON.parse(input);
const digest=createHash('sha256').update(JSON.stringify([record.words,record.formatted])).digest('hex');
assert.equal(digest,require('./2026-12-28-listening.json').wordsSha256);
const label=process.env.LABEL;
assert.ok(/^[a-z0-9-]+$/.test(label)&&label);
session(async p=>{
 let requests=0;
 p.on('request',r=>{if(r.url().endsWith('/listen'))requests++});
 await p.evaluate(value=>{window.recognize=async()=>JSON.parse(value)},input);
 await check(p,root+'small.mp4',root+'clean-voices.srt','en',30000);
 const samples=[];
 for(let i=-2;i<10;i++){
   await p.setInputFiles('#subtitle',root+(i%2?'voices':'clean-voices')+'.srt');
   const result=await p.evaluate(()=>new Promise((resolve,reject)=>{
     const notes=document.querySelector('#notes'),button=document.getElementById('scan');
     if(button.disabled||notes.querySelector('h2'))return reject(Error('stale report'));
     const timeout=setTimeout(()=>reject(Error('no report')),10000);
     const observer=new MutationObserver(()=>{
       const heading=notes.querySelector('h2')?.textContent;
       if(!heading)return;
       observer.disconnect();
       const dom=performance.now();
       requestAnimationFrame(()=>requestAnimationFrame(()=>{
         clearTimeout(timeout);
         resolve({heading,dom:Math.round(dom-start),paint:Math.round(performance.now()-start)});
       }));
     });
     observer.observe(notes,{childList:true,subtree:true});
     const start=performance.now();
     button.click();
   }));
   assert.match(result.heading,/Сначала важное/);
   if(i>=0)samples.push(result);
 }
 assert.equal(requests,0);
 const median=key=>{
   const sorted=samples.map(s=>s[key]).sort((a,b)=>a-b);
   return (sorted[4]+sorted[5])/2;
 };
 const output={label,digest,requests,samples,dom:median('dom'),paint:median('paint')};
 fs.writeFileSync(root+label+'-browser.json',JSON.stringify(output,null,2)+'\n',{flag:'wx'});
 console.log(label,'median ms',output.dom,'DOM',output.paint,'through two animation frames');
}).catch(e=>{console.error(e);process.exitCode=1});
