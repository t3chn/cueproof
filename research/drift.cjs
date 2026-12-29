// Compare uniform correction with a cut or drift on held-out recordings.
// Use an independent activity detector for approximate reference times.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {data,inspectSpeech}=require('./fleurs-score.cjs');
function evaluate(rows,speech){
  const n=rows.length;
  const test=fn=>inspectSpeech(rows.map((r,i)=>{
    const delta=Math.round(fn(i));
    return {...r,start:r.start+delta,end:r.end+delta};
  }),speech,500,20).globalShift;
  const late=test(i=>2000);
  const span=rows.at(-1).start-rows[0].start;
  const phase=i=>(rows[i].start-rows[0].start)/span;
  return {unchanged:test(i=>0),late,early:test(i=>-2000),error:late?Math.abs(late-2000):null,
    wall600:test(i=>2000+600*phase(i)),wallReverse600:test(i=>2000-600*phase(i)),
    reverse600:test(i=>2000-600*i/(n-1)),drift600:test(i=>2000+600*i/(n-1)),drift1200:test(i=>2000+1200*i/(n-1)),
    cut600:test(i=>i<n/2?2000:2600),cut1200:test(i=>i<n/2?2000:3200),
    insert:test(i=>i>=Math.floor(n*.35)&&i<Math.ceil(n*.65)?3200:2000)};
}
for(const id of process.argv.slice(2)){
  const [lang,group]=id.split('-');
  const speech=data(id);
  if(group==='film'){
    const rows=fs.readFileSync('research/asr-'+lang+'.txt','utf8').trim().split('\n').map((line,i)=>{
      const [start,end,...parts]=line.split(' ');
      return {start:Math.round(start*1000),end:Math.round(end*1000),text:parts.join(' '),index:i+1};
    });
    const results=evaluate(rows,speech);
    console.log(JSON.stringify({id,clips:1,results}));
    continue;
  }
  const prefix='target/corpus/'+lang+'-'+group;
  const bounds=new Map(JSON.parse(fs.readFileSync(prefix+'-vad55.json')).map(c=>[c.index,c]));
  // VoxPopuli has clip edges, FLEURS also has a signal-level estimate.
  const cues=JSON.parse(fs.readFileSync(prefix+'.json')).map(row=>bounds.get(row.index)||{
    ...row,start:row.start??Math.round(row.begin*1000),end:row.end??Math.round(row.finish*1000)
  });
  const width=Number(process.env.WIDTH||17);
  assert.ok(Number.isSafeInteger(width)&&width>3);
  const records=[];
  for(let from=0;from+width<=cues.length;from+=width){
    const selected=cues.slice(from,from+width),t=selected[0].begin,last=selected.at(-1).finish;
    const rows=selected.map((r,i)=>({...r,index:i+1,start:r.start-Math.round(t*1000)+3000,end:r.end-Math.round(t*1000)+3000}));
    const slice=words=>words.filter(w=>w.end>t&&w.start<last).map(w=>({...w,start:w.start-t+3,end:w.end-t+3}));
    records.push(evaluate(rows,{words:slice(speech.words),formatted:slice(speech.formatted),duration:last-t+8}));
  }
  assert.ok(records.length);
  const offered={};
  for(const key of Object.keys(records[0]))if(key!=='error')offered[key]=records.filter(r=>r[key]!==0).length;
  const residual=records.filter(r=>r.error!==null).map(r=>r.error);
  console.log(JSON.stringify({id,clips:records.length,width,offered,maxAbsErrorWhenOfferedMs:Math.max(...residual)}));
}
