// Speech bounds from an independent VAD model. These are not manual timestamps.
const fs=require('node:fs');
const {data,inspectSpeech}=require('./fleurs-score.cjs');
function quantile(values,p){
 const sorted=values.slice().sort((a,b)=>a-b);
 return sorted[Math.floor(sorted.length*p)];
}
for(const id of process.argv.slice(2)){
 const [lang,set]=id.split('-');
 const speech=data(id);
 for(const t of [35,55,75]){
  const base='target/corpus/'+lang+'-'+set;
  const clips=JSON.parse(fs.readFileSync(base+'-vad'+t+'.json'));
  const reference=JSON.parse(fs.readFileSync(base+'.json'));
  const bounds=new Map(clips.map(c=>[c.index,c]));
  const rows=reference.map(r=>bounds.get(r.index)||r);
  const original=inspectSpeech(rows,speech,500,20);
  const shifted=inspectSpeech(rows.map(r=>({...r,start:r.start+2000,end:r.end+2000})),speech,500,20);
  const warned=original.findings.filter(f=>f.codes.includes('shift')&&bounds.has(f.cue.index));
  const start=[],end=[];
  let outside=0;
  for(const c of clips){
    const words=speech.words.filter(w=>.5*(w.start+w.end)>=c.begin-.2&&.5*(w.start+w.end)<c.finish+.2);
    if(!words.length)continue;
    const a=Math.round(c.start-words[0].start*1000),b=Math.round(c.end-words.at(-1).end*1000);
    start.push(a);end.push(b);
    if(Math.max(Math.abs(a),Math.abs(b))>500)outside++;
  }
  const metric=arr=>[.1,.5,.9].map(p=>quantile(arr,p));
  console.log(JSON.stringify({id,t,covered:clips.length,matched:original.matched,timing:warned.length,
        shift:original.globalShift,late:shifted.globalShift,anyEdgeOver500ms:outside,
        start:metric(start),end:metric(end)}));
 }
}
