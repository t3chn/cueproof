// Paired test of the previous and current desktop build with identical speech.
// Default: a fresh tab per block. --alternate: alternate warmed builds per pair.
// Neither mode needs account access or a remote request.
const fs=require('node:fs');
const path=require('node:path');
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
const args=process.argv.slice(2).filter(a=>a!=='--alternate');
const alternate=process.argv.includes('--alternate');
const dest=args[1]||'target/focus/bench/'+(alternate?'alternating':'performance')+'.json';
fs.mkdirSync(path.dirname(dest),{recursive:true});
const builds={
  previous:process.env.REFERENCE||'target/session-29/candidate/unpacked/macos-arm64/Cueproof.app/Contents/MacOS/Cueproof',
  current:args[0]||'dist/Cueproof.app/Contents/MacOS/Cueproof'
};
const events=['report','preview','local','total'];
const blocks=[];
const samples=12;
const order=['previous','current','current','previous'];
async function withPage(version,body){
  const calls=[];
  const base=path.resolve(path.dirname(builds[version]),'../Resources');
  const files=['index.html','review.js'].map(file=>path.join(base,file));
  const identity={version,executable:sha(fs.readFileSync(builds[version]))};
  if(files.every(file=>fs.existsSync(file)))identity.ui=sha(Buffer.concat(files.map(file=>fs.readFileSync(file))));
  await session(async p=>{
    await p.route('**/connectors/*',route=>{
      const endpoint=new URL(route.request().url()).pathname;
      calls.push(endpoint);
      return endpoint==='/connectors/providers'?route.continue():route.abort();
    });
    p.on('request',r=>{if(r.url().endsWith('/listen'))calls.push('/listen')});
    const pickerCount=await p.locator('#slack-picker').count();
    assert.equal(pickerCount,1);
    await p.evaluate(s=>{window.recognize=async()=>JSON.parse(s)},speech);
    await check(p,cache+'small.mp4',cache+'clean-voices.srt','en',60000);
    let index=0;
    const measureOne=async()=>{
      await p.setInputFiles('#subtitle',{name:'captions-'+(index++)+'.srt',mimeType:'text/plain',buffer:text});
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
      return result;
    };
    await measureOne();
    await measureOne();
    await body(async count=>{
      const timings=[];
      for(let i=0;i<count;i++)timings.push(await measureOne());
      blocks.push({...identity,timings});
    });
    assert.deepEqual(calls,['/connectors/providers']);
  },builds[version]);
}
(async()=>{
  assert.equal(process.env.FAMILY,'chrome');
  assert.ok(!fs.existsSync(dest));
  assert.equal(sha(text),source.subtitleSha256);
  if(alternate){
    // One measurement at a time. Each adjacent pair contains both versions.
    await withPage('previous',previous=>withPage('current',async current=>{
      const run={previous,current};
      for(let i=0;i<samples;i++)for(const version of order)await run[version](1);
    }));
  }else for(const version of order)await withPage(version,run=>run(samples));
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
  const result={digest,subtitle:sha(text),blocks,median,p95};
  if(alternate){
    const deltas=[];
    for(let i=0;i<blocks.length;i+=2){
      const pair=Object.fromEntries(blocks.slice(i,i+2).map(b=>[b.version,b.timings[0].total]));
      deltas.push(pair.current-pair.previous);
    }
    deltas.sort((a,b)=>a-b);
    result.pairedMedianMs=(deltas[samples-1]+deltas[samples])/2;
    console.log('Median paired change in ms',result.pairedMedianMs);
  }
  fs.writeFileSync(dest,JSON.stringify(result)+'\n',{flag:'wx'});
})().catch(e=>{console.error(e.name,e.message.slice(0,160));process.exitCode=1});
