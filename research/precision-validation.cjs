// Paired replay on two batches, with the relevant engine frozen before each
// batch. The second pass on the first batch is a development measurement.
// Keep media, transcripts and excerpts local.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {scenario,tally,encode}=require('./priority-score.cjs');
const {types}=require('./priority-trials.cjs');
const prior=require('./2026-12-28-prior-state.json');
const holdout=process.argv.includes('--holdout'),updated=process.argv.includes('--updated');
assert.ok(!(holdout&&updated));
const root=holdout?'target/triage/holdout/':'target/triage/validation/';
const read=file=>fs.readFileSync(file,'utf8');
const hash=x=>createHash('sha256').update(x).digest('hex');
const get=name=>JSON.parse(read(root+name+'.json'));
const pin=['9b1f153ad7d16244e83104863cca86b1ce1aea2e96862bf717b28b97de6bf5a3',
           '4e2ded86e68fdfbde2b0ed1f038d741226935d1c75090bf275912f1340b1cbb4'];
const blindPin=['4db65de33362b258150045fb2b225486fe437382118b6aade37af25e60fe99ad',pin[1]];
const finalPin=['823bc7b837ff958d4c23ce0197014143136697d8c6ee2fe11397b222cb03f30d',pin[1]];
const seed='cueproof:2026-12-28:'+(holdout?'holdout':'validation')+':';
const language=process.argv[2];
assert.ok(['en','ru'].includes(language));
assert.equal(hash(read('research/priority-trials.cjs')),'d63150a6456803f628b284d1c7973ad7cdb6c9c3463f9dd05883fe8c15d69d11');
function load(dir,pin){
  const source=['alignment','verification'].map(f=>read(dir+'/'+f+'.js'));
  assert.deepEqual(source.map(hash),pin);
  return new Function(source.join('\n')+'\nreturn {inspectSpeech,isDispute,prioritySpeech,tokens}')();
}
const first=load('target/triage/tuning/reference',pin);
const engines=[load('target/triage/before/gui',prior.engine),holdout||updated?load('gui',finalPin):first];
// The blind sample was drawn before testing a clipped-prefix guard on
// a separate development clip. Reject any silent shift in either dataset.
const sampled=holdout||updated?load('target/triage/tuning/try',blindPin):null;
const meta=get(language+'-stats'),run=get(language+'-speech');
const data=read(root+language+'.jsonl');
assert.equal(hash(data),run.events);
assert.equal(hash(read(root+language+'.json')),meta.cues);
const events=data.trim().split('\n').map(s=>JSON.parse(s));
const speech={duration:events.at(-1).through,words:events.flatMap(e=>e.result.words),
    formatted:events.flatMap(e=>e.result.formatted||[])};
assert.ok(speech.words.length>1000&&speech.formatted.length>1000);
assert.equal(run.blocks,events.length);
assert.ok(Math.abs(speech.duration-meta.seconds)<.1);
const cues=get(language);
assert.equal(cues.length,meta.included);
const key=f=>JSON.stringify(f.cue?.index??[f.from,f.to]);
const raw=engines.map(engine=>encode(cues,speech,engine));
if(sampled)assert.equal(hash(JSON.stringify(encode(cues,speech,sampled).result)),
                        hash(JSON.stringify(raw[1].result)),'Frozen findings changed');
const all=raw.map(({result},k)=>new Map(result.findings.filter(engines[k].isDispute).map(f=>[key(f),f])));
const priority=raw.map(({result},k)=>new Set(result.findings.filter(engines[k].prioritySpeech).map(key)));
const ids=[...new Set(all.flatMap(map=>[...map.keys()]))];
const groups={
  down:ids.filter(k=>priority[0].has(k)&&!priority[1].has(k)),
  up:ids.filter(k=>!priority[0].has(k)&&priority[1].has(k)),
  kept:ids.filter(k=>priority.every(set=>set.has(k))),
  low:ids.filter(k=>!priority.some(set=>set.has(k))),
  lostFull:ids.filter(k=>all[0].has(k)&&!all[1].has(k))
};
if(holdout){
  const earlier=encode(cues,speech,first).result.findings.filter(first.prioritySpeech).map(key);
  const priorKeys=new Set(earlier);
  groups.revised=[...new Set([...priorKeys,...priority[1]])].filter(k=>priorKeys.has(k)!==priority[1].has(k));
}
// Select by hash within each stratum, then reshuffle without exposing the
// direction or either ranking to the person listening to the excerpts.
const compare=prefix=>(a,b)=>{
  const rank=k=>hash(seed+language+':'+prefix+':'+k);
  return rank(a)<rank(b)?-1:rank(a)>rank(b)?1:0;
};
const sizes={down:42,up:16,kept:12,low:8,lostFull:Infinity,revised:24};
const selected=updated?get(language+'-score').keys.map(([id])=>JSON.stringify(id)):[...new Set(Object.entries(groups).flatMap(([type,rows])=>
  rows.sort(compare('sample')).slice(0,sizes[type])))].sort(compare('order'));
// Limit listening fatigue by including all word-level differences with context.
function excerpts(text,f,start,end){
  const {tokens}=engines[1];
  const a=tokens(text),b=tokens(f.speech||'');
  const times=f.clocks;
  if(!times||times.length!==b.length||!a.length||!b.length)return [[start,end]];
  const same=Array.from({length:a.length+1},()=>new Uint16Array(b.length+1));
  for(let i=a.length-1;i>=0;i--)for(let j=b.length-1;j>=0;j--)
    same[i][j]=a[i]===b[j]?1+same[i+1][j+1]:Math.max(same[i+1][j],same[i][j+1]);
  const spans=[];
  for(let i=0,j=0;i<a.length||j<b.length;){
    if(i<a.length&&j<b.length&&a[i]===b[j]){i++;j++;continue}
    const v=j,u=i;
    while((i<a.length||j<b.length)&&a[i]!==b[j]){
      if(j===b.length||(i<a.length&&same[i+1][j]>=same[i][j+1]))i++;
      else j++;
    }
    const missing=i-u>j-v;
    const first=missing?times[v-1]?.[1]??start:times[v][0];
    const last=missing?times[j]?.[0]??end:times[j-1][1];
    const from=Math.max(start,Math.min(first,last)-980),to=Math.min(end,Math.max(first,last)+980);
    const prev=spans.at(-1);
    if(prev&&prev[1]+300>=from)prev[1]=Math.max(prev[1],to);
    else spans.push([from,to]);
  }
  return spans.length?spans:[[start,end]];
}
const clips=[];
const sample=updated?null:selected.map((k,i)=>{
  const f=all[1].get(k)||all[0].get(k);
  const row=f.cue;
  // An unheard subtitle has only the reference clock. A speech gap has only ASR times.
  const start=Math.max(0,Math.min(row?.start??f.from,f.from??row?.start)-450);
  const end=Math.min(Math.round(speech.duration*1000),Math.max(row?.end??f.to,f.to??row?.end)+450);
  assert.ok(start<end);
  clips.push(excerpts(row?.text||'',f,start,end));
  return {n:i+1,start,end,text:row?.text||'',heard:f.speech||''};
});
function save(path,object){
  const json=JSON.stringify(object)+'\n';
  if(fs.existsSync(path))assert.equal(hash(read(path)),hash(json));
  else fs.writeFileSync(path,json,{flag:'wx'});
}
if(!updated){
  save(root+language+'-blind.json',sample);
  save(root+language+'-spans.json',clips);
}
if(process.argv.includes('--sample')){
  assert.ok(!updated);
  console.log(language,sample.length,'excerpts ready');
  process.exit(0);
}
const trials={};
const original=raw.map(({states})=>cues.map(c=>states.get(c.index)||0).join(''));
const before={original:original[0]};
tally(trials,'original',before,original[1]);
for(const mode of types){
  const [prior,now]=engines.map(engine=>scenario(cues,speech,mode,language,1,engine));
  if(sampled)assert.ok(scenario(cues,speech,mode,language,1,sampled)===now,'Frozen challenge changed');
  before[mode]=prior;
  tally(trials,mode,before,now);
}
const keys=selected.map(k=>[JSON.parse(k),Object.entries(groups).filter(([,rows])=>rows.includes(k)).map(([g])=>g)]);
const counts=Object.fromEntries(Object.entries(groups).map(([group,list])=>[group,list.length]));
const report={language,meta,run,words:hash(JSON.stringify([speech.words,speech.formatted])),
  matched:raw.map(r=>r.result.matched),full:all.map(m=>m.size),priority:priority.map(m=>m.size),counts,
  keys,seed,trials};
if(sampled){
  report.filter=finalPin;
  report.sameAsSampled=blindPin;
}
save(root+language+(updated?'-updated':'-score')+'.json',report);
console.log(language,'Completed',cues.length,'utterances and',types.length,'challenges');
