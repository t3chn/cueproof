// Compare identical subtitle/ASR pairs only. No audio, API calls or network access.
// The offline classifier can also see timing and risk flags on the current finding.
// The previous sample was seen during development. Use as a regression check only.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {api,entry,rows,corpus,sha}=require('./text-ranker.cjs');
const {controlled,passages}=require('./connector-eval.cjs');
const labels=require('./2026-12-28-precision.json').holdout;
const replies=require('./2026-12-28-local-inference.json');
const weights=entry();
const compare=new Map();
for(const id of ['06','17']){
  const byKey=new Map();
  for(const {language,reports}of replies[id].base){
    for(const r of reports){
      const key=language+'/'+r.code;
      assert.ok(!byKey.has(key));
      byKey.set(key,r);
    }
  }
  assert.equal(byKey.size,124);
  compare.set(id,byKey);
}
function aggregate(records){
  const output={};
  for(const name of ['main','offline','q06','q17','offline06','offline17','mainOrOffline']){
    const yes=records.filter(row=>row[name]);
    const available=records.filter(row=>row.significant).length;
    const flagged=yes.filter(row=>row.significant).length;
    output[name]={important:available,flagged,noise:records.length-available,falseAlarm:yes.length-flagged};
  }
  return output;
}
function testPair(language,r,f){
  const main=!!f&&!!api.prioritySpeech(f);
  const local=f?api.classifyText(f,language,weights[language]):{verdict:'match',action:'noFinding'};
  const offline=local.verdict==='check';
  const external=['06','17'].map(id=>{
    const item=compare.get(id).get(language+'/'+r.code);
    assert.equal(item.significant,r.significant);
    return item.verdict==='check';
  });
  const [q06,q17]=external;
  return {language,code:r.code,significant:r.significant,main,offline,q06,q17,
    offline06:offline||q06,offline17:offline||q17,mainOrOffline:main||offline,action:local.action};
}
function groups(rows){
  return {all:aggregate(rows),en:aggregate(rows.filter(x=>x.language==='en')),
    ru:aggregate(rows.filter(x=>x.language==='ru')),digest:sha(JSON.stringify(rows))};
}
function run(){
  process.env.SAMPLE='1';
  const real=[],tests=[],omitted=[],samples={};
  for(const lang of ['en','ru']){
    const {cues,speech}=corpus(lang,'holdout');
    const found=new Map(rows(cues,speech).map(f=>[JSON.stringify(f.cue?.index??[f.from,f.to]),f]));
    const cases=passages(lang);
    samples[lang]=sha(fs.readFileSync('target/triage/holdout/'+lang+'-blind.json'));
    for(const row of cases){
      const i=Number(row.code.slice(5))-1;
      const key=JSON.stringify(labels[lang].keys[i][0]),f=found.get(key);
      if(!f){
        omitted.push({lang,code:row.code,significant:row.significant});
        continue;
      }
      assert.deepEqual([f.cue?.text||'',f.speech||''],[row.subtitle,row.heard]);
      real.push(testPair(lang,row,f));
    }
    // Exercise a complete alignment with synthetic clocks. It can split a time qualifier.
    for(const [i,[significant,subtitle,heard]]of controlled[lang].entries()){
      const cues=subtitle?[{start:0,end:3000,text:subtitle,index:1}]:[];
      const words=heard.split(' ').map((word,i,a)=>({word,start:i*3/a.length,end:(i+1)*3/a.length,conf:.95}));
      const [f]=rows(cues,{duration:5,words});
      tests.push(testPair(lang,{code:'control-'+(i+1),significant},f));
    }
  }
  assert.equal(omitted.length,24);
  assert.equal(omitted.filter(r=>r.significant).length,20);
  assert.equal(real.length,76);
  const previous=real.filter(row=>row.significant&&!row.main);
  const kept=previous.filter(row=>row.offline);
  const output={samples,real:groups(real),omitted,control:groups(tests),
    recovered:{eligible:previous.length,flagged:kept.length}};
  return output;
}
if(require.main===module)console.log(JSON.stringify(run()));
module.exports={run};
