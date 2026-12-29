// Stress preview / cancellation / retry with many short captions on the long file.
// This is artificial segmentation for UI performance, not a quality benchmark.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {session,check}=require('../scripts/desktop-test.cjs');
const {api,sha}=require('./text-ranker.cjs');
const readCues=new Function(fs.readFileSync('gui/alignment.js','utf8')+'\nreturn readCues')();
const input='target/triage/',root='target/connectors/',family=process.env.FAMILY||'chrome';
function clock(ms){
  return [Math.floor(ms/3600000),Math.floor(ms/60000)%60,Math.floor(ms/1000)%60]
    .map(n=>String(n).padStart(2,'0')).join(':')+','+String(ms%1000).padStart(3,'0');
}
function split(){
  const original=fs.readFileSync(input+'clean-voices.srt','utf8');
  assert.equal(sha(original),require('./2026-12-28-listening.json').subtitleSha256);
  const source=readCues(original);
  const segments=[];
  for(const c of source){
    const parts=c.text.trim().split(/\s+/g);
    const t=i=>Math.round(c.start+(c.end-c.start)*i/parts.length);
    for(let i=0;i<parts.length;i+=4){
      const end=Math.min(parts.length,i+4);
      const text=parts.slice(i,end).join(' ');
      segments.push((segments.length+1)+'\n'+clock(t(i))+' --> '+clock(t(end))+'\n'+text);
    }
  }
  return segments.join('\n\n')+'\n';
}
function build(){
  const captions=split(),cues=readCues(captions);
  const raw=fs.readFileSync(input+'latest-speech.json','utf8'),speech=JSON.parse(raw);
  const digest=sha(JSON.stringify([speech.words,speech.formatted]));
  assert.equal(digest,require('./2026-12-28-listening.json').wordsSha256);
  assert.ok(cues.length>=10000);
  const rows=api.inspectSpeech(cues,speech,500,20).findings.filter(api.isDispute);
  const selected=rows.length;
  assert.ok(selected>1000);
  return {captions,raw,stats:{cues:cues.length,selected,digest,subtitle:sha(captions)}};
}
async function exercise(p){
  const {captions,raw,stats}=build();
  const calls=[];
  p.on('request',r=>{
    const path=new URL(r.url()).pathname;
    if(path==='/listen'||path.startsWith('/connectors/')&&path!=='/connectors/providers')calls.push(path);
  });
  await p.evaluate(value=>{window.recognize=async()=>JSON.parse(value)},raw);
  const source=input+'voices.mp4';
  assert.ok(fs.statSync(source).size>=1e10);
  const temporary={name:'short.srt',mimeType:'application/x-subrip',buffer:Buffer.from(captions)};
  const start=Date.now();
  await check(p,source,temporary,'en',90000);
  stats.scanMs=Date.now()-start;
  const words=p.locator('.filters button').filter({hasText:/^Слова /});
  assert.equal(await words.innerText(),'Слова '+stats.selected);
  await words.click();
  const open=Date.now();
  await p.click('#askText');
  await p.waitForSelector('.modelItem');
  stats.previewMs=Date.now()-open;
  assert.equal(await p.inputValue('#modelProvider'),'builtin');
  assert.equal(await p.innerText('.modelSummary b'),'Выбрано '+stats.selected+' из '+stats.selected);
  stats.preview=await p.locator('.modelItem').count();
  assert.ok(stats.preview<=30);
  // Switching from the full local selection must bound the external default.
  await p.selectOption('#modelProvider','custom');
  await p.fill('#modelBase','http://127.0.0.1:1/v1');
  await p.fill('#modelName','example-only');
  await p.click('.modelSend');
  await p.waitForSelector('.modelItem');
  assert.equal(await p.innerText('.modelSummary b'),'Выбрано 8 из '+stats.selected);
  assert.equal(await p.locator('.modelItem input:checked').count(),8);
  await p.locator('.modelBrief .modelLink').click();
  await p.selectOption('#modelProvider','ollama');
  await p.fill('#modelName','example-only');
  await p.click('.modelSend');
  await p.waitForSelector('.modelItem');
  assert.equal(await p.innerText('.modelSummary b'),'Выбрано 2 из '+stats.selected);
  await p.locator('.modelBrief .modelLink').click();
  await p.selectOption('#modelProvider','builtin');
  await p.waitForSelector('.modelItem');
  assert.equal(await p.innerText('.modelSummary b'),'Выбрано '+stats.selected+' из '+stats.selected);
  // Interrupt at the first browser yield, keep completed rows and finish exactly once.
  await p.evaluate(()=>{
    document.querySelector('.modelSend').click();
    setTimeout(()=>document.querySelector('.modelBack')?.click(),0);
  });
  await p.locator('.modelStatus').filter({hasText:/Остановлено/}).waitFor();
  const remaining=Number((await p.innerText('.modelSummary b')).split(' ')[1]);
  assert.ok(remaining>0&&remaining<stats.selected);
  stats.cancelledAfter=stats.selected-remaining;
  stats.resume=await p.evaluate(()=>new Promise((resolve,reject)=>{
    const begin=performance.now();
    let last=begin,worst=0;
    const timer=setTimeout(()=>reject(Error('Slow local check')),30000);
    function frame(){
      const now=performance.now();
      worst=Math.max(now-last,worst);
      last=now;
      if(!document.querySelector('#modelDialog')){
        clearTimeout(timer);
        return resolve({ms:Math.round(now-begin),maxFrame:Math.round(worst)});
      }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
    document.querySelector('.modelSend').click();
  }));
  await p.waitForSelector('#modelResult');
  const reviewed=p.locator('.filters button').filter({hasText:/Ответы модели/});
  assert.equal(await reviewed.innerText(),'Ответы модели '+stats.selected);
  assert.equal(await words.innerText(),'Слова '+stats.selected);
  assert.equal(await p.locator('#save').isDisabled(),true);
  assert.deepEqual(calls,[]);
  stats.externalOrAsr=calls.length;
  fs.writeFileSync(root+family+'-scale.json',JSON.stringify(stats)+'\n');
  console.log('Done',family,JSON.stringify(stats));
}
if(require.main===module)session(exercise).catch(e=>{console.error(e);process.exitCode=1});
module.exports={split,build};
