// Research-only local experiment. Does splitting the three long cues make
// their second reading reliable enough to resolve an entire disagreement?
const assert=require('node:assert/strict'),fs=require('node:fs');
const {session}=require('../scripts/desktop-test.cjs');
const {sha}=require('./text-ranker.cjs');
const root='target/triage/',video=root+'small.mp4';
const baseline=JSON.parse(fs.readFileSync(root+'baseline-speech.json','utf8'));
const {words,formatted}=baseline;
assert.equal(sha(JSON.stringify([words,formatted])),require('./2026-12-28-listening.json').wordsSha256);
assert.equal(sha(fs.readFileSync(video)),require('./2026-12-28-connectors.json').fixture.smallerVideo.sha256);
const ids=[1041,1224,1238],sizes=[20,12];
session(async p=>{
  let calls=0,outbound=0;
  p.on('request',r=>{if(r.url().endsWith('/listen'))++calls});
  await p.route('**/connectors/*',r=>{++outbound;return r.abort()});
  // The app clears the native input after taking its File snapshot so
  // the user can pick the same name again. Keep that same object for replay.
  await p.evaluate(()=>document.querySelector('#movie').addEventListener('change',e=>{
    window.localLongRecording=e.target.files[0];
  },{once:true,capture:true}));
  await p.setInputFiles('#movie',video);
  const rows=await p.evaluate(async ({srt,speech,ids,sizes})=>{
    const file=window.localLongRecording;
    if(!file)throw Error('Missing recording');
    const findings=inspectSpeech(readCues(srt),speech,500,20).findings.filter(f=>ids.includes(f.cue?.index));
    if(findings.length!==ids.length||findings.some(f=>verifyWindow(f,speech.duration)))throw Error('Selection changed');
    const out=[];
    // Token distance from the subtitle, not an estimate of transcription
    // quality. The entire purpose of this test is that subtitles may be wrong.
    function distance(a,b){
      let row=Array.from({length:b.length+1},(_,i)=>i);
      for(const word of a){
        const next=[row[0]+1];
        for(let i=1;i<=b.length;i++)next.push(Math.min(next[i-1]+1,row[i]+1,row[i-1]+(word!==b[i-1])));
        row=next;
      }
      return row.at(-1);
    }
    for(const size of sizes){
      for(const f of findings){
        const from=(f.from??f.cue.start)/1000,to=(f.to??f.cue.end)/1000;
        const count=Math.ceil((to-from)/size);
        const edge=i=>from+(to-from)*i/count;
        const ranges=Array.from({length:count},(_,i)=>({start:edge(i)-1.2,end:edge(i+1)+1.2}));
        const start=performance.now(),words=[];
        await desk.decode({action:'verify',file,track:-1,language:'en',ranges},
          new AbortController().signal,(n,_,{check})=>{
            for(const word of check.words){
              const mid=(word.start+word.end)/2;
              if(mid>=edge(n-1)&&mid<edge(n))words.push(word);
            }
          });
        const ms=Math.round(performance.now()-start);
        const {verdict,text}=compareCheck(f,words);
        const a=tokens(f.cue.text),b=tokens(f.speech),c=tokens(text);
        out.push({id:f.cue.index,size,count,ms,verdict,reference:a.length,first:b.length,
          second:c.length,before:distance(a,b),after:distance(a,c)});
      }
    }
    return out;
  },{srt:fs.readFileSync(root+'clean-voices.srt','utf8'),speech:baseline,ids,sizes});
  assert.equal(outbound,0);
  assert.equal(rows.length,6);
  assert.equal(calls,rows.reduce((sum,g)=>sum+g.count,0));
  for(const r of rows){
    assert.ok(r.first&&r.second&&r.ms>0);
    console.log(r.id,r.size,r.count,r.ms,r.before,r.after,r.verdict);
  }
  fs.writeFileSync('target/session-29/candidate/bench/split.json',JSON.stringify({calls,outbound,rows})+'\n');
}).catch(e=>{console.error(e.name,e.message.split('\n').at(0).slice(0,140));process.exitCode=1});
