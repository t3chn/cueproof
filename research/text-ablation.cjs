// Follow-up audit. After inspecting the first table, cover every still-unrated
// *additional* alert from the fitted score and mix it with fresh controls.
// Only the shuffled payload is made available for listening, never the groups.
const assert=require('node:assert/strict'),fs=require('node:fs');
const {api,entry,corpus,rows,sha}=require('./text-ranker.cjs');
const {labels}=require('./text-quality.cjs');
const path='target/connectors/';
const audit=JSON.parse(fs.readFileSync(path+'audit.json'));
for(const [id,hash] of Object.entries(audit.pins)){
  assert.equal(sha(fs.readFileSync('gui/'+id+'.js')),hash);
}
const edit=new Function(fs.readFileSync('gui/text-review.js','utf8')+';return textEdits')();
const weights=entry();
const seed='cueproof:contribution:1:';
const sort=(input,role)=>input.map(value=>({value,order:sha(seed+role+value.name+value.id)}))
  .sort((a,b)=>a.order<b.order?-1:a.order>b.order?1:0).map(row=>row.value);
function extract(f){
  const text=f.cue?.text||'',heard=f.speech||'';
  const start=Math.min(f.cue?.start??Infinity,f.from??Infinity);
  const end=Math.max(f.cue?.end??0,f.to??0);
  const a=api.tokens(text),b=api.tokens(heard),edits=edit(a,b);
  const ranges=[];
  if(f.clocks?.length===b.length&&b.length&&edits?.length){
    for(const e of edits){
      const from=e.y===0?start:e.b.length?f.clocks[e.y][0]:f.clocks[e.y-1][1];
      const to=e.stop>=b.length?end:e.b.length?f.clocks[e.stop-1][1]:f.clocks[e.stop][0];
      const last=ranges.at(-1);
      if(last&&from<=last[1]+1900)last[1]=Math.max(to,last[1]);
      else ranges.push([from,to]);
    }
  }
  return {text,heard,start,end,ranges:ranges.length?ranges:[[start,end]]};
}
const all=[],prior={};
for(const name of ['film-en','validation-en','validation-ru','holdout-en','holdout-ru']){
  const [set,lang]=name.split('-');
  const {cues,speech}=corpus(lang,set);
  const rated=labels(set,lang);
  for(const {id,tag}of audit.sets[name]?.sampled||[])rated.set(JSON.stringify(id),tag);
  const available={rule:[],weight:[],other:[]};
  for(const f of rows(cues,speech)){
    if(api.prioritySpeech(f))continue;
    const id=JSON.stringify(f.cue?.index??[f.from,f.to]);
    const {action,verdict}=api.classifyText(f,lang,weights[lang]);
    const kind=verdict!=='check'?'other':action==='different'?'weight':'rule';
    if(rated.has(id)){
      if(kind==='weight'){
        const label=rated.get(id);
        prior[label]=(prior[label]||0)+1;
      }
    }else if(kind==='weight'||f.cue?.text&&f.speech){
      available[kind].push({name,id,kind,action,f});
    }
  }
  const n=available.weight.length;
  for(const [kind,source]of Object.entries(available)){
    assert.ok(source.length>=n);
    all.push(...sort(source,'select-'+kind).slice(0,n));
  }
}
const payload=[],keys=[];
for(const [i,{name,id,kind,action,f}]of sort(all,'mix').entries()){
  payload.push({n:i+1,name,...extract(f)});
  keys.push({name,id:JSON.parse(id),kind,action});
}
assert.equal(payload.length,90);
assert.equal(new Set(keys.map(k=>JSON.stringify([k.name,k.id]))).size,payload.length);
const input=JSON.stringify(payload)+'\n';
const meta={seed,digest:sha(input),order:sha(JSON.stringify(keys))};
if(process.argv.includes('--prepare')){
  fs.writeFileSync(path+'contribution-blind.json',input,{flag:'wx'});
  fs.writeFileSync(path+'contribution-order.json',JSON.stringify(meta)+'\n',{flag:'wx'});
  console.log(meta);
}else{
  const reference=require('./2026-12-28-contribution-listening.json');
  assert.deepEqual(meta,reference.meta);
  assert.deepEqual(keys,reference.items);
  const marks=reference.ratings.replace(/\s/g,'');
  assert.equal(marks.length,keys.length);
  const counts={},bySet={},overall={...prior};
  function add(table,key,mark){
    const level=table[key]??={n:0};
    level.n++;level[mark]=(level[mark]||0)+1;
  }
  for(const [i,{kind,name}]of keys.entries()){
    const tag=marks[i];assert.ok('ADEUN'.includes(tag));
    add(counts,kind,tag);add(bySet,name+'-'+kind,tag);
    if(kind==='weight')overall[tag]=(overall[tag]||0)+1;
  }
  console.log(JSON.stringify({meta,counts,bySet,overall,prior,keys}));
}
