// Per-clip, micro-averaged Levenshtein error. The audio runs continuously,
// without sending reference boundaries or language prompts to the recognizer.
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {edit,tokens,load,data}=require('./fleurs-score.cjs');
for(const id of process.argv.slice(2)){
 const prefix=id.split('-').slice(0,2).join('-');
 const ref=JSON.parse(fs.readFileSync('target/corpus/'+prefix+'.json'));
 const signal=data(id);
 const elapsed=load(id).reduce((n,r)=>n+r.result.elapsed_ms,0)/1000;
 assert.ok(Math.abs(signal.duration-ref.at(-1).finish-.4)<.01);
 for(const [output,words] of [['raw',signal.words],['written',signal.formatted]]){
   if(!words.length)continue;
   let i=0;
   const groups={};
   for(const cue of ref){
     const clip=[];
     while(i<words.length && (words[i].start+words[i].end)/2<cue.finish+.2)clip.push(words[i++]);
     if(cue===ref.at(-1))while(i<words.length)clip.push(words[i++]);
     const text=tokens(cue.text);
     const hyp=clip.flatMap(w=>tokens(w.word));
     const errors=edit(text,hyp);
     for(const name of ['all',cue.gold?'gold':'other']){
       const group=groups[name]??={clips:0,tokens:0,errors:0,identical:0,oneOrLess:0};
       group.clips++;
       group.tokens+=text.length;
       group.errors+=errors;
       group.identical+=+(errors===0);
       group.oneOrLess+=+(errors<=1);
     }
   }
   for(const g of Object.values(groups))g.wer=+(100*g.errors/g.tokens).toFixed(2);
   console.log(JSON.stringify({id,output,elapsed,duration:signal.duration,groups}));
 }
}
