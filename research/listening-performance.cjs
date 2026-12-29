// Paired test of the previous and current desktop build with identical speech.
// Open a clean tab for each block in ABBA order. No account or remote request.
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {session,check}=require('../scripts/desktop-test.cjs');
const {sha}=require('./text-ranker.cjs');
const cache='target/triage/';
const speech=fs.readFileSync(cache+'baseline-speech.json','utf8');
const {words,formatted}=JSON.parse(speech);
const digest=sha(JSON.stringify([words,formatted]));
const source=require('./2026-12-28-listening.json');
assert.equal(digest,source.wordsSha256);
const text=fs.readFileSync(cache+'clean-voices.srt');
const dest=process.argv[3]||'target/focus/bench/performance.json';
fs.mkdirSync(require('node:path').dirname(dest),{recursive:true});
const builds={
  previous:process.env.REFERENCE||'target/session-29/candidate/unpacked/macos-arm64/Cueproof.app/Contents/MacOS/Cueproof',
  current:process.argv[2]||'dist/Cueproof.app/Contents/MacOS/Cueproof'
};
const events=['report','preview','local','total'];
const blocks=[];
const samples=12;
async function run(version){
  const timings=[],calls=[];
  await session(async p=>{
    await p.route('**/connectors/*',route=>{
      const path=new URL(route.request().url()).pathname;
      calls.push(path);
      return path==='/connectors/providers'?route.continue():route.abort();
    });
    p.on('request',r=>{if(r.url().endsWith('/listen'))calls.push('/listen')});
    const pickerCount=await p.locator('#slack-picker').count();
    assert.equal(pickerCount,1);
    await p.evaluate(s=>{window.recognize=async()=>JSON.parse(s)},speech);
    await check(p,cache+'small.mp4',cache+'clean-voices.srt','en',60000);
    for(let i=-2;i<samples;i++){
      await p.setInputFiles('#subtitle',{name:'captions-'+(i+2)+'.srt',mimeType:'text/plain',buffer:text});
      const result=await p.evaluate(async()=>{
        const qs=s=>document.querySelector(s);
        const measure=(click,ready)=>new Promise((resolve,reject)=>{
          const started=performance.now();
          const watchdog=setTimeout(()=>reject(Error('Timed out on '+click)),15000);
          const observer=new MutationObserver(()=>{
            if(!qs(ready))return;
            observer.disconnect();
            requestAnimationFrame(()=>requestAnimationFrame(()=>{
              clearTimeout(watchdog);
              resolve(Math.round(performance.now()-started));
            }));
          });
          observer.observe(document.body,{subtree:true,childList:true});
          const button=qs(click);
          if(!button||button.disabled||qs(ready))throw Error('Stale or missing state on '+click);
          button.click();
        });
        const report=await measure('#scan','#notes h2');
        const preview=await measure('#askText','.modelItem');
        if(qs('#modelProvider').value!=='builtin')throw Error('Offline mode required');
        const local=await measure('.modelSend','#modelResult');
        return {report,preview,local,counts:qs('#modelResult').textContent.match(/\d+/g)};
      });
      assert.deepEqual(result.counts,version==='previous'?['337','290']:['337','294','11']);
      result.total=result.report+result.preview+result.local;
      delete result.counts;
      if(i>=0)timings.push(result);
    }
    assert.deepEqual(calls,['/connectors/providers']);
  },builds[version]);
  blocks.push({version,timings,executable:sha(fs.readFileSync(builds[version]))});
}
(async()=>{
  assert.equal(process.env.FAMILY,'chrome');
  assert.ok(!fs.existsSync(dest));
  assert.equal(sha(text),source.subtitleSha256);
  for(const version of ['previous','current','current','previous'])await run(version);
  const median={},p95={};
  for(const version of Object.keys(builds)){
    const rows=blocks.filter(b=>b.version===version).flatMap(b=>b.timings);
    median[version]={};p95[version]={};
    for(const key of events){
      const values=rows.map(r=>r[key]).sort((a,b)=>a-b);
      p95[version][key]=values[Math.ceil(.95*values.length)-1];
      median[version][key]=(values[samples-1]+values[samples])/2;
    }
    console.log(version,median[version],p95[version]);
  }
  fs.writeFileSync(dest,JSON.stringify({digest,subtitle:sha(text),blocks,median,p95})+'\n',{flag:'wx'});
})().catch(e=>{console.error(e.name,e.message.slice(0,160));process.exitCode=1});
