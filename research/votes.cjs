// Isolate changes to the decision rule from changes in ASR.
// Run after research/recheck.cjs, with the same LABEL and input identifiers.
const fs=require('node:fs'),vm=require('node:vm');
const source=['alignment','verification'].map(n=>fs.readFileSync('gui/'+n+'.js','utf8')).join('\n');
const {applyChecks,tokens}=vm.runInNewContext(source+';({applyChecks,tokens})');
const summarize=items=>items.reduce((counts,f)=>{
  const k=f.check?.verdict||'skipped';
  counts[k]=(counts[k]||0)+1;
  return counts;
},{});
for(const id of process.argv.slice(2)){
 const label=process.env.LABEL||'run';
 const {issues,checks,ms}=JSON.parse(fs.readFileSync('target/corpus/'+id+'-secondary-'+label+'.json'));
 for(const f of issues)delete f.check;
 applyChecks(issues,checks);
 const eligible=issues.filter(f=>f.cue&&f.speech&&f.check);
 const results={};
 for(const operation of ['replace','negate','number']){
    const changed=[];
    for(const f of eligible){
      const t=f.cue.text;
      let variant;
      if(operation==='number'){
        if(!/\d/.test(t))continue;
        variant=t.replace(/\d/,n=>String((Number(n)+1)%10));
      }else{
        const words=Array.from(t.matchAll(/[\p{L}\p{N}]+/gu));
        const w=words[Math.floor(words.length/2)];
        if(!w)continue;
        const neg=id.startsWith('ru')?'не ':'not ';
        const insert=id.startsWith('ru')?'парусник':'sailboat';
        variant=t.slice(0,w.index)+(operation==='negate'?neg+w[0]:insert)+t.slice(w.index+w[0].length);
      }
      if(tokens(variant).join(' ')===tokens(t).join(' '))continue;
      changed.push({...f,check:undefined,cue:{...f.cue,text:variant}});
    }
    applyChecks(changed,checks);
    results[operation]={n:changed.length,votes:summarize(changed)};
 }
 console.log(id,JSON.stringify({ms,reference:summarize(issues),seeded:results}));
}
