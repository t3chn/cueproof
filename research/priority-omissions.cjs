// Strict trial scores use the original cue identity. For word removals at
// line boundaries, independently check the missing-word time and identity.
// Do not count an existing gap or an unrelated warning on the same line.
const {readFileSync}=require('node:fs');
const assert=require('node:assert/strict');
const {encode,inputs}=require('./priority-score.cjs');
const {mutate}=require('./priority-trials.cjs');
const read=p=>readFileSync(p,'utf8');
function load(dir){
  return new Function(['alignment','verification'].map(f=>read(dir+'/'+f+'.js')).join('\n')+
    '\nreturn {inspectSpeech,isDispute,prioritySpeech,tokens,wordList}')();
}
const [old,current]=['target/triage/before/gui','gui'].map(load);
const ids=['ru-eval','en-eval','ru-test','en-test','film'];
const output={};
function fixture(id){
  if(ids.includes(id))return inputs(id);
  const path='target/triage/'+id;
  const cues=JSON.parse(read(path+'.json'));
  const log=read(path+'.jsonl').trim().split('\n').map(row=>JSON.parse(row));
  return {cues,speech:{duration:log.at(-1).through,words:log.flatMap(x=>x.result.words),
    formatted:log.flatMap(x=>x.result.formatted||[])}};
}
function omittedWord(a,b){
  // If the text edit cannot be identified as a unique word, withhold credit.
  const keys=current.tokens(a);
  const after=current.tokens(b);
  if(after.length+1!==keys.length)return null;
  const first=keys.findIndex((k,i)=>k!==after[i]);
  if(first<0||keys.filter(k=>k===keys[first]).length!==1)return null;
  const [word]=keys.splice(first,1);
  if(keys.join(' ')!==after.join(' '))return null;
  return word;
}
function audit(id){
  const {cues,speech}=fixture(id);
  const lang=id.startsWith('ru')||id.endsWith('/ru')?'ru':'en';
  const altered=cues.map((c,i)=>mutate(cues,i,lang,'drop'));
  const baseline=encode(cues,speech,old);
  const source=current.wordList(speech.words);
  function check(engine){
    const original=engine===old?baseline:encode(cues,speech,engine);
    const changed=encode(altered,speech,engine);
    const missing=[],gaps=[];
    let seen=0,clear=0;
    let low=0;
    for(const [i,c] of cues.entries()){
      if(baseline.states.has(c.index)||altered[i]===c)continue;
      clear++;
      if(changed.states.has(c.index)){seen++;continue}
      while(low<source.length&&source[low].start<c.start-1000)low++;
      const key=omittedWord(c.text,altered[i].text);
      const words=[];
      if(key)for(let k=low;k<source.length&&source[k].start<c.end;k++){
        const w=source[k];
        const t=(w.start+w.end)/2;
        if(w.key===key&&t>=c.start&&t<c.end)words.push(w);
      }
      const w=words[0];
      const hit=f=>!f.cue&&f.codes.includes('missing')&&f.from<=w.start&&f.to>=w.end&&
        current.tokens(f.speech).includes(key);
      const separate=words.length===1&&!original.result.findings.some(hit)&&changed.result.findings.find(hit);
      if(separate)gaps.push([c.index,w.start,w.end,engine.prioritySpeech(separate)]);
      else missing.push(c.index);
    }
    assert.equal(clear,seen+gaps.length+missing.length);
    return {clear,seen,gaps,missing};
  }
  const result={prior:check(old),current:check(current)};
  assert.equal(result.prior.clear,result.current.clear);
  result.lost=result.current.missing.filter(k=>!result.prior.missing.includes(k));
  return result;
}
for(const id of ids)output[id]=audit(id);
for(const group of (process.argv.includes('--holdout')?['validation','holdout']:['validation'])){
  for(const lang of ['en','ru'])output[group+'/'+lang]=audit(group+'/'+lang);
}
console.log(JSON.stringify(output));
