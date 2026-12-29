// Attribute "check" decisions to an explicit guard or to the learned threshold.
// Preserve the earlier sample and local priority labels. No tuning or relabeling.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {api,entry,rows,corpus,examples,modes}=require('./text-ranker.cjs');
const {labels}=require('./text-quality.cjs');
const weights=entry();
const audit=JSON.parse(fs.readFileSync('target/connectors/audit.json'));
const results={};
function add(table,key,mark){
  const value=table[key]??={n:0};
  value.n++;
  const tag=mark||'unknown';
  value[tag]=(value[tag]||0)+1;
}
for(const dataset of ['film-en','holdout-ru','holdout-en','validation-en','validation-ru']){
  const [name,lang]=dataset.split('-');
  const {cues,speech}=corpus(lang,name);
  const ledger=labels(name,lang);
  const selected=new Set();
  for(const {id,tag}of audit.sets[dataset]?.sampled||[]){
    const key=JSON.stringify(id);
    assert.ok(!ledger.has(key));
    ledger.set(key,tag);
    selected.add(key);
  }
  const groups=results[dataset]={main:{},extra:{},extraByAction:{},blindExtra:{},noAlert:{}};
  for(const f of rows(cues,speech)){
    const key=JSON.stringify(f.cue?.index??[f.from,f.to]);
    const mark=ledger.get(key);
    const {verdict,action}=api.classifyText(f,lang,weights[lang]);
    const main=api.prioritySpeech(f);
    const guarded=!!api.textSignals(f).guard;
    const bucket=verdict!=='check'?'other':guarded?'rule':'weight';
    assert.equal(bucket==='weight',action==='different');
    if(main)add(groups.main,bucket,mark);
    else if(bucket!=='other'){
      add(groups.extra,bucket,mark);
      add(groups.extraByAction,action,mark);
      if(selected.has(key))add(groups.blindExtra,bucket,mark);
    }else add(groups.noAlert,action,mark);
  }
}
const synthetic={};
for(const lang of ['ru','en']){
  const {groups}=examples('validation',lang,modes);
  const report=synthetic[lang]={};
  for(const [mode,list] of Object.entries(groups)){
    if(mode==='original')continue;
    const counts=report[mode]={n:list.length,primary:0,rule:0,weight:0,other:0};
    for(const f of list){
      if(api.prioritySpeech(f)){counts.primary++;continue}
      const decision=api.classifyText(f,lang,weights[lang]);
      const label=decision.verdict!=='check'?'other':decision.action==='different'?'weight':'rule';
      counts[label]++;
    }
  }
}
console.log(JSON.stringify({natural:results,synthetic}));
