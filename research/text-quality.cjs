// Replay the shipped text classifier using the results of local recognition.
// Count only identical cue identities. A merged interval is not another vote.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {api,corpus,examples,rows,entry,sha,modes}=require('./text-ranker.cjs');
const weights=entry(), read=name=>require('./2026-12-28-'+name+'.json');
const key=JSON.stringify;
function labels(set,lang){
  if(set==='film')return new Map([...read('listening').items,...read('followup-listening').film,
    ...read('outside-listening').items].map(([id,value])=>[key(id),value]));
  const sample=read('precision')[set][lang].keys;
  const blind=read(set+'-listening')[lang].replace(/\s/g,'');
  assert.equal(sample.length,blind.length);
  return new Map(sample.map(([id],i)=>[key(id),blind[i]]));
}
function score(input,lang,known=new Map()){
  const groups={},actions={},missing=new Set(known.keys());
  function add(collection,name,label){
    const g=collection[name]??={n:0};
    ++g.n;
    if(label)g[label]=(g[label]||0)+1;
  }
  const decisions=[];
  for(const f of input){
    const id=key(f.cue?.index??[f.from,f.to]);
    const tag=known.get(id);
    if(tag)assert.ok(missing.delete(id),'duplicate '+id);
    const prior=api.prioritySpeech(f);
    const {action,verdict}=api.classifyText(f,lang,weights[lang]);
    const yes=verdict==='check';
    decisions.push([id,action,verdict]);
    add(actions,action,tag);
    add(groups,'all',tag);
    if(prior)add(groups,'priority',tag);
    if(yes)add(groups,'check',tag);
    if(prior&&yes)add(groups,'both',tag);
    if(!prior&&yes)add(groups,'new',tag);
    if(prior&&!yes)add(groups,'onlyPriority',tag);
    if(!prior&&!yes)add(groups,'neither',tag);
    if(action==='different')add(groups,'learned',tag);
    if(verdict==='asr'||verdict==='match')add(groups,'low',tag);
  }
  for(const id of missing)add(groups,'absent',known.get(id));
  return {groups,actions,decisions:sha(key(decisions))};
}
function run(){
  const report={natural:{},probes:{}};
  for(const set of ['film','validation','holdout']){
    for(const lang of set==='film'?['en']:['en','ru']){
      const {cues,speech}=corpus(lang,set);
      const recording=rows(cues,speech),name=set+'-'+lang;
      const result=score(recording,lang,labels(set,lang));
      console.log(name,key(result.groups));
      report.natural[name]=result;
    }
  }
  assert.equal(report.natural['film-en'].groups.priority.n,337);
  for(const lang of ['ru','en']){
    const {cues,groups}=examples('validation',lang,modes);
    const seen=new Set(['dev','test','eval'].flatMap(s=>corpus(lang,s).cues.map(c=>key(api.tokens(c.text)))));
    const overlap=cues.filter(c=>seen.has(key(api.tokens(c.text)))).length;
    const trial={cues:cues.length,overlap,groups:{}};
    for(const [mode,items] of Object.entries(groups)){
      trial.groups[mode]=score(items,lang).groups;
    }
    report.probes[lang]=trial;
    console.log(lang,trial.cues,trial.overlap,Object.entries(trial.groups).map(([m,g])=>m+':'+(g.check?.n||0)+'/'+(g.all?.n||0)).join(' '));
  }
  return report;
}
if(require.main===module)fs.writeFileSync('target/connectors/quality.json',key(run())+'\n');
module.exports={labels,score,run};
