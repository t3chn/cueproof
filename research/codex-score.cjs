// Score the replies against the listening notes made before Codex was run.
// Replay never contacts a provider. Published rows contain ordinals only.
const assert=require('node:assert/strict'),fs=require('node:fs');
const {batches,verify,model}=require('./codex-compare.cjs');
const {api,rows,entry,corpus,sha}=require('./text-ranker.cjs');
const old=require('./2026-12-28-precision.json').holdout;
const follow=require('./2026-12-28-contribution-listening.json').items;
const audit=require('./2026-12-28-connectors.json').audit.sets;
const qwen=require('./2026-12-28-llama.json').measurements.filter(x=>['eight','follow'].includes(x.mode));
const weights=entry();
const cache=new Map();
function recording(name){
  if(!cache.has(name)){
    const [set,lang]=name.split('-');
    const {cues,speech}=corpus(lang,set);
    const index=new Map(rows(cues,speech).map(f=>[JSON.stringify(f.cue?.index??[f.from,f.to]),f]));
    cache.set(name,index);
  }
  return cache.get(name);
}
function identify(b,x){
  if(b.mode==='track'||b.code.startsWith('control'))return x;
  const j=Number(x.id.split('-').at(-1).split('/').at(-1))-1;
  let name=b.code,id;
  if(b.mode==='follow')({name,id}=follow[j]);
  else if(name.startsWith('hold-')){
    name='holdout-'+b.lang;
    id=old[b.lang].keys[j][0];
  }else{
    const sample=audit[name].sampled[j];
    assert.equal(x.tag,sample.tag);
    id=sample.id;
  }
  const f=recording(name).get(JSON.stringify(id));
  // Short gaps were merged by a later alignment version. Never treat an
  // absent identity as a local miss, a match or an extra vote.
  if(!f&&b.code.startsWith('hold-'))return {...x,absent:true};
  assert.ok(f,'missing finding for '+x.id);
  assert.ok((f.cue?.text||'')===x.subtitle&&(f.speech||'')===x.heard,'text differs for '+x.id);
  const {verdict:local,action}=api.classifyText(f,b.lang,weights[b.lang]);
  return {...x,important:api.prioritySpeech(f),local,action,sensitive:!!f.sensitive,
    solo:f.codes.length===1&&f.codes[0]==='text'&&!f.completion&&!!f.cue?.text&&!!f.speech};
}
function latency(parts){
  const ms=parts.map(r=>r.ms).sort((a,b)=>a-b);
  const pct=p=>ms[Math.ceil(p*ms.length)-1];
  return {requests:ms.length,lines:parts.reduce((s,r)=>s+r.ids.length,0),ms:ms.reduce((a,b)=>a+b,0),
    p50:pct(.5),p95:pct(.95),max:ms.at(-1)};
}
function counts(list,test){
  const t={D:0,AN:0,E:0,U:0};
  for(const r of list)if(test(r))++t['AN'.includes(r.tag)?'AN':r.tag];
  return t;
}
function rates(list){
  const rules={
    total:()=>true,check:r=>r.v==='check',match:r=>r.v==='match',asr:r=>r.v==='asr',uncertain:r=>r.v==='uncertain',
    low:r=>['match','asr'].includes(r.v)
  };
  if(list[0]?.q)Object.assign(rules,{qwenCheck:r=>r.q==='check',qwenLow:r=>['match','asr'].includes(r.q)});
  const paired=list.filter(x=>!!x.local);
  const compare={};
  if(paired.length)Object.assign(compare,{
    paired:()=>true,pairedCodex:r=>r.v==='check',
    priority:r=>r.important,local:r=>r.local==='check',bothLocal:r=>r.important||r.local==='check',
    codexOnly:r=>r.v==='check'&&!r.important&&r.local!=='check',
    misses:r=>r.v!=='check'&&!r.important&&r.local!=='check',
    localOrCodex:r=>r.local==='check'||r.v==='check',
    priorityOrCodex:r=>r.important||r.v==='check',
    consensusLow:r=>rules.low(r)&&['match','asr'].includes(r.local)&&!r.sensitive,
    uiLow:r=>rules.low(r)&&['match','asr'].includes(r.local)&&!r.sensitive&&r.solo,
    cautiousLow:r=>rules.low(r)&&r.local!=='check'&&!r.sensitive
  });
  return Object.fromEntries([...Object.entries(rules).map(([k,fn])=>[k,counts(list,fn)]),
    ...Object.entries(compare).map(([k,fn])=>[k,counts(paired,fn)])]);
}
function report(label,results){
  const samples=batches(label);
  assert.equal(samples.length,results.length);
  const available=label==='sample';
  const joined=results.flatMap((row,i)=>{
    const b=samples[i];
    verify(row,b);
    if(available){
      for(const key of ['mode','code','ids'])assert.deepEqual(row[key],qwen[i][key]);
    }
    return b.subset.map((x,j)=>({...identify(b,x),lang:b.lang,v:row.verdicts[j],
      q:available?qwen[i].verdicts[j]:null,code:b.code,request:i}));
  });
  const byId={};
  for(const x of joined){
    assert.ok(!byId[x.id]);
    byId[x.id]=x;
  }
  const sets=label==='doubts'?{doubts:joined}:available?{
    control:joined.filter(x=>x.code.startsWith('control')),
    hold:joined.filter(x=>x.code.startsWith('hold-')),
    added:joined.filter(x=>/^(film|holdout)-/.test(x.code)),
    follow:joined.filter(x=>x.code.startsWith('follow-')),
    real:joined.filter(x=>!x.code.startsWith('control')),
    ru:joined.filter(x=>!x.code.startsWith('control')&&x.lang==='ru'),
    en:joined.filter(x=>!x.code.startsWith('control')&&x.lang==='en')
  }:{
    primary:joined.filter(x=>x.important),
    old:joined.filter(x=>x.earlier),
    deferred:joined.filter(x=>!x.important),
    promoted:joined.filter(x=>!x.earlier),
    union:joined
  };
  const metrics={};
  const timing={all:latency(results),full:latency(results.filter(r=>r.ids.length===8))};
  for(const [id,items] of Object.entries(sets)){
    metrics[id]=rates(items);
    const selected=new Set(items.map(r=>r.request));
    const from=source=>source.filter((r,i)=>selected.has(i));
    if(from(results).flatMap(r=>r.ids).length===items.length){
      timing[id]=latency(from(results));
      if(available)timing[id+'Qwen']=latency(from(qwen));
    }
  }
  const distinct=new Set(joined.map(x=>JSON.stringify([x.subtitle,x.heard]))).size;
  // Omit unavailable fields in memory as well as in the JSON receipt.
  // For control pairs or merged gaps there is no local finding to grade.
  const replay=joined.map(({id,lang,tag,important,local,sensitive,solo,earlier,q,v})=>
    Object.fromEntries(Object.entries({id,lang,tag,important,local,sensitive,solo,earlier,q,v})
      .filter(([,value])=>value!==undefined)));
  return {model,distinct,metrics,timing,decisions:sha(JSON.stringify(replay)),replay};
}
function read(label){
  return fs.readFileSync('target/session-29/bench/'+label+'.jsonl','utf8').trim().split('\n').map(JSON.parse);
}
if(require.main===module){
  const label=process.argv[2]||'sample';
  const results=read(label);
  const data=report(label,results);
  fs.writeFileSync('target/session-29/bench/'+label+'-scored.json',JSON.stringify({results,...data},null,2)+'\n');
  console.log(data.timing);
  console.log(data.metrics.real||data.metrics.primary||data.metrics.doubts);
}
module.exports={read,report,latency,rates};
