// Verify example identity against the label ledger before aggregating.
// Only request-local identifiers, verdicts and durations leave the scratch dir.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {controlled}=require('./connector-eval.cjs');
const ratings=require('./2026-12-28-holdout-listening.json');
const prefix='target/connectors/';
const read=id=>fs.readFileSync(prefix+id+'.jsonl','utf8').trim().split('\n').map(s=>JSON.parse(s));
const valid=new Set(['check','match','asr','uncertain']);
function expected(mix){
  const cases=new Map();
  for(const lang of ['ru','en']){
    for(const [i,[important]] of controlled[lang].entries()){
      cases.set(lang+'/control-'+(i+1),important);
    }
    if(!mix){
      const marks=ratings[lang].replace(/\s/g,'');
      for(const [i,letter] of [...marks].entries()){
        if('AND'.includes(letter))cases.set(lang+'/hold-'+(i+1),letter==='D');
      }
    }
  }
  return cases;
}
function measure(items){
  const counts={important:0,flagged:0,noise:0,falseAlarm:0};
  for(const {important,verdict} of items){
    if(verdict==='error'){
      const key=important?'unratedImportant':'unratedNoise';
      counts[key]=(counts[key]||0)+1;
      continue;
    }
    counts[important?'important':'noise']++;
    if(verdict==='check')counts[important?'flagged':'falseAlarm']++;
  }
  return counts;
}
function summarize(requests,mix,model,allowFormat=false){
  const truth=expected(mix),items=[];
  for(const r of requests){
    assert.equal(r.model,model);
    assert.ok(r.reports.length&&r.reports.length<=2&&Number.isInteger(r.ms));
    if(allowFormat)assert.equal(r.reports.length,1);
    if(r.error)assert.ok(allowFormat&&r.error==='format');
    for(const [j,x] of r.reports.entries()){
      const id=r.language+'/'+x.code;
      assert.ok(truth.has(id),id);
      assert.equal(truth.get(id),x.significant);
      if(r.error){
        assert.equal(x.verdict,undefined);
        items.push({id,important:truth.get(id),verdict:'error'});
      }else{
        assert.equal(x.id,j+1);
        assert.ok(valid.has(x.verdict));
        items.push({id,important:truth.get(id),verdict:x.verdict});
      }
      truth.delete(id);
    }
  }
  assert.equal(truth.size,0);
  const latency=requests.map(t=>t.ms).sort((a,b)=>a-b);
  const stats={requests:requests.length,ms:latency.reduce((x,y)=>x+y),p50:latency[Math.floor(latency.length/2)],
    p95:latency[Math.ceil(.95*latency.length)-1]};
  for(const kind of mix?['control']:['control','hold']){
    const sample=items.filter(x=>x.id.includes('/'+kind+'-'));
    stats[kind]=Object.fromEntries(['en','ru','all'].map(lang=>[lang,
      measure(sample.filter(x=>lang==='all'||x.id.startsWith(lang+'/')))]));
  }
  return {stats,items};
}
function evaluate(data){
  const output={};
  assert.deepEqual(Object.keys(data).sort(),['06','17']);
  for(const [id,{base,mix,adapters,single}]of Object.entries(data)){
    const model='cue-test-'+id+'-chat:latest';
    const a=summarize(base,false,model),b=summarize(mix,true,model);
    assert.equal(base.length,63);
    assert.equal(mix.length,12);
    let changes=0;
    for(const item of b.items){
      const old=a.items.find(c=>c.id===item.id);
      if((old.verdict==='check')!==(item.verdict==='check'))changes++;
    }
    assert.equal(adapters.length,12);
    let both=0;
    const ids=['ollama','lmstudio','chat','responses','messages','ollama'];
    for(const [index,r] of adapters.entries()){
      assert.equal(r.model,model);
      assert.equal(r.id,ids[Math.floor(index/2)]);
      assert.equal(r.language,index%2?'en':'ru');
      assert.ok(r.found&&r.structured&&!r.error&&r.verdicts.length===2&&r.verdicts.every(v=>valid.has(v)));
      if(r.verdicts.join(',')==='check,match')both++;
    }
    output[id]={base:a.stats,mix:b.stats,changes,adapters:{valid:adapters.length,both}};
    if(id==='17')output[id].single=summarize(single,false,model,true).stats;
  }
  return output;
}
if(require.main===module){
  const file='research/2026-12-28-local-inference.json';
  const extract=process.argv.includes('--extract');
  const data=extract?{}:JSON.parse(fs.readFileSync(file));
  if(extract)for(const id of ['06','17']){
    const pick=kind=>read(kind==='single'?'single17full':'schema'+id+'-'+kind).map(({model,language,ms,reports,error})=>
      ({model,language,ms,error,reports:reports.map(({id,code,verdict,significant})=>({id,code,verdict,significant}))}));
    data[id]={base:pick('base'),mix:pick('mix'),adapters:read('adapter'+(id==='06'?'06c':'17'))};
    if(id==='17')data[id].single=pick('single');
  }
  const result=evaluate(data);
  if(extract)fs.writeFileSync(file,JSON.stringify(data)+'\n',{flag:'wx'});
  console.log(JSON.stringify(result));
}
module.exports={evaluate};
