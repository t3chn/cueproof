// Diagnose draft priorities on stored speech. References are read only after
// generation. Exact text in a nearby reference does not verify timing or audio.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {generate,readCues}=Function(['alignment','subtitles'].map(n=>fs.readFileSync('gui/'+n+'.js','utf8')).join('\n')+
  '\nreturn {generate:subtitleDrafts.generate,readCues}')();
const read=x=>fs.readFileSync('target/triage/'+x,'utf8');
const sha=s=>createHash('sha256').update(s).digest('hex');
const key=s=>(s.toLowerCase().replace(/ё/g,'е').match(/[\p{L}\p{N}]+/gu)||[]).join(' ');
function load(id){
  if(id==='development'){
    const speech=read('latest-speech.json');
    return {input:JSON.parse(speech),hash:sha(speech)};
  }
  const contents=read('holdout/'+id+'.jsonl');
  const blocks=contents.trimEnd().split('\n').map(s=>JSON.parse(s));
  const input={duration:blocks.at(-1).through,words:blocks.flatMap(b=>b.result.words),
    formatted:blocks.flatMap(b=>b.result.formatted||[])};
  return {input,hash:sha(contents)};
}
function evaluate(id){
  const {input,hash}=load(id);
  const start=performance.now();
  const rows=generate(input);
  const composeMs=Math.round(performance.now()-start);
  const data=read(id==='development'?'clean-voices.srt':'holdout/'+id+'.json');
  const ref=id==='development'?readCues(data):JSON.parse(data);
  assert.ok(ref.length>1000&&Math.abs(ref.at(-1).end-input.duration*1000)<2000);
  const labels=ref.map(r=>key(r.text));
  const counts={};
  let i=0,priorEnd=0;
  for(const r of rows){
    assert.ok(r.start>=priorEnd&&r.start<r.end&&r.end-r.start<=6500&&r.end<=Math.round(input.duration*1000));
    assert.ok(r.text.split('\n').length<=2&&r.text.split('\n').every(s=>s&&Array.from(s).length<=42));
    priorEnd=r.end;
    while(i<ref.length&&ref[i].end<r.start-750)i++;
    const words=[];
    for(let m=i;m<ref.length&&ref[m].start<r.end+750;m++)words.push(labels[m]);
    const exact=(' '+words.join(' ')+' ').includes(' '+key(r.text)+' ');
    const count=k=>{
      const value=counts[k]??={lines:0,exactText:0};
      value.lines++;if(exact)value.exactText++;
    };
    count('all');
    const listen=r.flags.some(f=>f==='confidence'||f==='approximate');
    if(listen)count('listen');
    if(r.priority){assert.ok(listen);count('priority')}
    for(const f of r.flags)count(f);
  }
  return {id,speechSha256:hash,referenceSha256:sha(data),seconds:input.duration,words:input.words.length,composeMs,counts};
}
console.log(JSON.stringify({algorithm:sha(fs.readFileSync('gui/subtitles.js')),samples:['development','ru','en'].map(evaluate)},null,2));
