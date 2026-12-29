// Corpus diagnostics. Keep primary/secondary transcripts independent of subtitles.
const fs=require('node:fs'), vm=require('node:vm');
const read=path=>fs.readFileSync(path,'utf8');
const dir='target/corpus/';
let source=read(process.env.ALIGNMENT||'gui/alignment.js');
if(process.env.TIMING_RULE==='prior'){
 // Replay the previous whole-track decision on identical word clocks.
 const begin=source.indexOf('  // With too few cues for a middle-section vote');
 const end=source.indexOf('  // Check the middle as well.',begin);
 if(begin<0||end<=begin)throw Error('Unexpected alignment source');
 source=source.slice(0,begin)+source.slice(end);
}
const {inspectSpeech,tokens}=vm.runInNewContext(source+'\n;({inspectSpeech,tokens})');
function edit(a,b){
  let row=Uint32Array.from({length:b.length+1},(_,i)=>i);
  for(const w of a){
    let diagonal=row[0]++;
    for(let j=1;j<=b.length;j++){
      const before=row[j];
      row[j]=Math.min(before+1,row[j-1]+1,diagonal+(w===b[j-1]?0:1));
      diagonal=before;
    }
  }
  return row[b.length];
}
function load(id){
  return read(dir+id+'.jsonl').trim().split('\n').map(x=>JSON.parse(x));
}
function data(id){
 const records=load(id);
 return {duration:records.at(-1).through,words:records.flatMap(x=>x.result.words),formatted:records.flatMap(x=>x.result.formatted||[])};
}
function evaluate(prefix,pass){
 const cues=JSON.parse(read(dir+prefix+'.json'));
 const id=prefix+'-'+pass;
 const speech=data(id);
 if(speech.duration+0.1<cues.at(-1).finish)throw Error('incomplete run');
 const target=cues.flatMap(c=>tokens(c.text));
 const raw=cues.flatMap(c=>tokens(c.normalized));
 for (const [variant,words] of [['direct',speech.words],['display',speech.formatted]]){
   if(!words.length)continue;
   const hyp=words.flatMap(w=>tokens(w.word));
   const a=edit(target,hyp),b=edit(raw,hyp);
   let p=0,correct=0,low=0;
   for(const c of cues){
     const chunk=[];
     while(p<words.length&&(words[p].start+words[p].end)/2<c.finish+.2)chunk.push(words[p++]);
     const t=tokens(c.text),h=chunk.flatMap(w=>tokens(w.word));
     const d=edit(t,h);
     if(!d)correct++;
     if(d<=1)low++;
     if(process.env.EXAMPLES&&d>0&&c.index<Number(process.env.EXAMPLES))console.log('\n',c.index,d,t.join(' '),'\n',h.join(' '));
   }
   console.log(id,variant,'WER original',a+'/'+target.length,(100*a/target.length).toFixed(2),'normalized',b+'/'+raw.length,(100*b/raw.length).toFixed(2),'exact',correct+'/'+cues.length,'<=1',low);
 }
 const assessment=inspectSpeech(cues,speech,500,20);
 const count={};
 for(const f of assessment.findings)for(const k of f.codes)count[k]=(count[k]||0)+1;
 console.log(id,'matched',assessment.matched,count,'decoding seconds',load(id).reduce((s,x)=>s+x.result.elapsed_ms,0)/1000);
}
if(require.main===module)for(const id of process.argv.slice(2)){
 const n=id.split('-');evaluate(n.slice(0,2).join('-'),n.slice(2).join('-'));
}
module.exports={load,data,edit,tokens,inspectSpeech};
