// A sensitivity analysis after listening. It never changes the shipped classifier.
const {api,entry,rows,corpus}=require('./text-ranker.cjs');
const {labels}=require('./text-quality.cjs');
const fs=require('node:fs'),assert=require('node:assert/strict');
const distance=new Function(fs.readFileSync('gui/text-review.js','utf8')+';return textDistance')();
const thresholds=['one-letter','one-letter-uncertain','vowels','double','short'];
const key=f=>JSON.stringify(f.cue?.index??[f.from,f.to]);
function count(a,tag){
  a.n++;a[tag||'unrated']=(a[tag||'unrated']||0)+1;
}
function run(audit){
  const weights=entry(),output={};
  for(const set of ['validation','holdout']){
    const known=labels(set,'ru'),{cues,speech}=corpus('ru',set);
    const extra=audit.sets[set+'-ru']?.sampled||[];
    for(const {id,tag} of extra){
      assert.ok(!known.has(JSON.stringify(id)));
      known.set(JSON.stringify(id),tag);
    }
    const stats={};
    for(const id of thresholds)stats[id]={n:0};
    for(const f of rows(cues,speech)){
      const {action,hint}=api.classifyText(f,'ru',weights.ru);
      if(!['name','acronym'].includes(action)||!hint)continue;
      const a=hint.a.join(''),b=hint.b.join('');
      if(!a||!b)continue;
      const letters=Math.round(distance(a,b)*Math.max(a.length,b.length));
      const tag=known.get(key(f));
      if(letters===1){
        count(stats['one-letter'],tag);
        if(f.uncertain)count(stats['one-letter-uncertain'],tag);
      }
      const vowels=s=>s.replace(/[аеёиоуыэюя]/g,'');
      if(vowels(a)===vowels(b))count(stats.vowels,tag);
      const double=s=>s.replace(/(\p{L})\1+/gu,'$1');
      if(double(a)===double(b))count(stats.double,tag);
      if(Math.max(a.length,b.length)<6)count(stats.short,tag);
    }
    output[set]=stats;
  }
  return output;
}
if(require.main===module)console.log(JSON.stringify(run(require('../target/connectors/audit.json'))));
module.exports={run};
