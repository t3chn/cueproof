// Compare the exact same changed cue IDs across two revisions and the working tree.
// Run from a full checkout with the cached recordings. No provider or model calls.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {corpus,sha}=require('./text-ranker.cjs');
const {mutate,types}=require('./priority-trials.cjs');
const revisions=['529b3efb9a9f5b2258b01a2db671b2ddf4b75a2a','e62d530b197859ca83293cf07795ebaf13cbed6a',null];
function build(revision){
  const files=['alignment','verification','text-weights','text-review'];
  if(revision!==revisions[0])files.push('listening');
  const src=files.map(k=>{
    const file='gui/'+k+'.js';
    return revision?execFileSync('git',['show',revision+':'+file],{encoding:'utf8'}):fs.readFileSync(file,'utf8');
  }).join('\n');
  const decide=revision===revisions[0]?"v==='check'":'prepareListening(f,v).listen';
  const api=new Function(src+'\nreturn {tokens,inspectSpeech,isDispute,classifyText,select:(f,v)=>'+decide+'}')();
  return {api,picked:new Set(),revision,source:sha(src)};
}
const builds=revisions.map(build);
const {tokens}=builds.at(-1).api;
let total=0;
for(const dataset of ['validation','holdout'])for(const lang of ['ru','en']){
  const {cues,speech}=corpus(lang,dataset);
  for(const kind of types.filter(k=>!['whole','typo'].includes(k))){
    const next=cues.map((_,i)=>mutate(cues,i,lang,kind));
    const changed=new Set(cues.flatMap((c,i)=>next[i].text!==c.text&&
      tokens(next[i].text).join(' ')!==tokens(c.text).join(' ')?[c.index]:[]));
    total+=changed.size;
    if(!changed.size)continue;
    for(const {api,picked} of builds){
      for(const f of api.inspectSpeech(next,speech,500,20).findings){
        if(!f.cue||!changed.has(f.cue.index)||!api.isDispute(f))continue;
        if(api.select(f,api.classifyText(f,lang).verdict))
          picked.add([dataset,lang,kind,f.cue.index].join('/'));
      }
    }
  }
  console.log(dataset,lang,total,builds.map(b=>b.picked.size));
}
const current=builds.at(-1).picked;
const runs=builds.map(({revision,source,picked})=>{
  const lost=[...picked].filter(key=>!current.has(key));
  const added=[...current].filter(key=>!picked.has(key));
  return {revision,source,flags:picked.size,idsSha256:sha([...picked].sort().join('\n')),lost,added:added.length};
});
const result={total,runs};
console.log(JSON.stringify(result));
if(process.argv.includes('--record')){
  fs.mkdirSync('target/focus/bench',{recursive:true});
  fs.writeFileSync('target/focus/bench/paired-edits.json',JSON.stringify(result)+'\n');
}else assert.deepEqual(result,require('./2026-12-29-boundaries.json').paired);
for(const r of runs)assert.deepEqual(r.lost,[]);
