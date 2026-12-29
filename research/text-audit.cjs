// Pin the two classifiers and the same recognizer before sampling. Identity is
// a cue number or an exact gap. The reviewer sees source audio and both texts,
// with no model output or ranking. Only the label file is needed to rescore.
const assert=require('node:assert/strict'),fs=require('node:fs');
const {api,corpus,rows,entry,sha}=require('./text-ranker.cjs');
const {labels}=require('./text-quality.cjs');
const seed='cueproof:text-audit:v1:';
const dir='target/connectors/';
const pins={
  'alignment':'823bc7b837ff958d4c23ce0197014143136697d8c6ee2fe11397b222cb03f30d',
  'verification':'4e2ded86e68fdfbde2b0ed1f038d741226935d1c75090bf275912f1340b1cbb4',
  'text-review':'c8bc63bba863caa26ebc84dc29e8fb6652bf76895c26e1284d64c77e048f6b88',
  'text-weights':'54f814d55f74667d6765caba06fd00199d38481d81e43abf4ec33419dcfee038'
};
for(const [key,digest]of Object.entries(pins))assert.equal(sha(fs.readFileSync('gui/'+key+'.js')),digest);
const weights=entry();
const key=f=>JSON.stringify(f.cue?.index??[f.from,f.to]);
function sorted(list,scope){
  const order=x=>sha(seed+scope+key(x.f));
  return list.map(x=>[x,order(x)]).sort((a,b)=>a[1]<b[1]?-1:a[1]>b[1]?1:0).map(t=>t[0]);
}
function sample(name,lang){
  const {cues,speech}=corpus(lang,name);
  const seen=labels(name,lang),scope=name+'-'+lang;
  const byGroup={};
  for(const f of rows(cues,speech)){
    if(seen.has(key(f)))continue;
    const {action,verdict}=api.classifyText(f,lang,weights[lang]);
    const check=verdict==='check',main=!!api.prioritySpeech(f);
    const group=check?(main?'both':'text'):(main?'main':'neither');
    (byGroup[group]??=[]).push({f,group,action,verdict});
  }
  // Cover every previously unrated new alert in the five-hour file and
  // mix in a sample without alerts. Elsewhere draw up to 12 in each cell.
  const selected=[];
  for(const [group,all]of Object.entries(byGroup)){
    const n=name==='film'?(group==='text'?all.length:group==='neither'?17:0):12;
    selected.push(...sorted(all,scope+group).slice(0,n));
  }
  const source=[],keys=[];
  for(const [i,{f,group,action,verdict}]of sorted(selected,scope+'shuffle').entries()){
    const start=Math.min(f.cue?.start??Infinity,f.from??Infinity);
    const end=Math.max(f.cue?.end??0,f.to??0);
    assert.ok(Number.isFinite(start)&&end>start);
    source.push({n:i+1,start,end,text:f.cue?.text||'',heard:f.speech||''});
    keys.push({id:JSON.parse(key(f)),group,action,verdict});
  }
  const size=Object.fromEntries(Object.entries(byGroup).map(([k,v])=>[k,v.length]));
  const data=JSON.stringify(source)+'\n';
  if(process.argv.includes('--prepare'))fs.writeFileSync(dir+scope+'-blind.json',data,{flag:'wx'});
  return {scope,size,n:source.length,seconds:Math.ceil(source.reduce((a,b)=>a+b.end-b.start,0)/1000),
    digest:sha(data),order:sha(JSON.stringify(keys)),keys};
}
const summary={seed,pins,sets:{}};
for(const [name,language]of [['film','en'],['holdout','en'],['holdout','ru']]){
  const {keys,scope,...info}=sample(name,language);
  console.log(scope,JSON.stringify(info));
  if(process.argv.includes('--prepare'))continue;
  const r=require('./2026-12-28-text-listening.json')[scope];
  assert.equal(info.digest,r.digest);
  assert.equal(info.order,r.order);
  const marks=r.ratings.replace(/\s/g,'');
  assert.equal(marks.length,keys.length);
  const groups={},sampled=[];
  for(const [i,k]of keys.entries()){
    const tag=marks[i];
    assert.ok(/^[ADEUN]$/.test(tag));
    const totals=groups[k.group]??={n:0,A:0,N:0,D:0,E:0,U:0};
    totals[tag]++;totals.n++;
    sampled.push({...k,tag});
  }
  console.log(scope,JSON.stringify(groups));
  summary.sets[scope]={...info,groups,sampled};
}
if(!process.argv.includes('--prepare'))fs.writeFileSync(dir+'audit.json',JSON.stringify(summary)+'\n');
