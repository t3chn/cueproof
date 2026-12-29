// Print estimated durations and mark the audible differences in a shuffled set.
const {api,rows,corpus}=require('./text-ranker.cjs');
const fs=require('node:fs'),assert=require('node:assert/strict');
const diff=new Function(fs.readFileSync('gui/text-review.js','utf8')+';return textEdits')();
for(const name of ['film-en','holdout-ru','holdout-en']){
 const [set,lang]=name.split('-'),{cues,speech}=corpus(lang,set);
 const source=rows(cues,speech);
 const blind=JSON.parse(fs.readFileSync('target/connectors/'+name+'-blind.json','utf8'));
 for(let r of blind){
  const f=source.find(f=>(f.speech||'')===r.heard&&(f.cue?.text||'')===r.text&&Math.min(f.cue?.start??Infinity,f.from??Infinity)===r.start);
  assert.ok(f);
  const a=api.tokens(r.text),b=api.tokens(r.heard);
  const edits=diff(a,b);
  let ranges=[];
  if(f.clocks?.length===b.length&&b.length&&edits?.length){
    for(let e of edits){
      let from=e.y===0?r.start:e.b.length?f.clocks[e.y][0]:f.clocks[e.y-1][1];
      let to=e.stop>=b.length?r.end:e.b.length?f.clocks[e.stop-1][1]:f.clocks[e.stop][0];
      const prev=ranges.at(-1);
      if(prev&&from<=prev[1]+1640)prev[1]=Math.max(to,prev[1]);
      else ranges.push([from,to]);
    }
  }
  if(!ranges.length)ranges.push([r.start,r.end]);
  r.ranges=ranges;
 }
 fs.writeFileSync('target/connectors/'+name+'-parts.json',JSON.stringify(blind));
 console.log(name,blind.map(r=>Math.round(r.ranges.reduce((sum,[a,b])=>sum+b-a+1680,0)/1000)).join(' '));
}
