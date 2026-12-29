// Offline, item-level replay. The local corpora and ASR cache are deliberately
// not part of the source tree. Store outcomes and digests, never speech or keys.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {corpus,rows,sha}=require('./text-ranker.cjs');
const {batches,verify}=require('./codex-compare.cjs');
const {runs}=require('./2026-12-29-codex.json');
const base='target/focus/bench/';
const src=['alignment','verification','text-weights','text-review','listening','connectors']
  .map(k=>fs.readFileSync('gui/'+k+'.js','utf8')).join('\n');
const api=new Function(src+
  '\nreturn {classifyText,prepareListening,prioritySpeech,listeningWindow,textReviewClips,playbackWindow,wordProof,confirmReading,applyReading}')();
const read=name=>fs.readFileSync(name,'utf8');
function stats(list){
  const byLabel={D:0,A:0,N:0,E:0,U:0};
  for(const item of list)++byLabel[item.tag];
  const result={count:list.length,...byLabel,falseAlarms:byLabel.A+byLabel.N};
  if(list.every(r=>r.audioUs))result.audioMs=Math.round(list.reduce((ms,r)=>ms+r.audioUs,0)/1000);
  return result;
}
function compare(list){
  const report={};
  for(const name of ['all','oldOffline','oldBoth','offline','localAudio','both','withAudio','ui','uiWithAudio']){
    if(name!=='all'&&!Object.hasOwn(list[0],name))continue;
    const chosen=name==='all'?list:list.filter(x=>x[name]);
    report[name]=stats(chosen);
    if(['oldOffline','oldBoth','all'].includes(name))continue;
    const prior=['offline','localAudio'].includes(name)?'oldOffline':'oldBoth';
    const changed=list.filter(x=>x[prior]!==x[name]);
    const remove=changed.filter(x=>!x[name]);
    const add=changed.filter(x=>x[name]);
    assert.ok(!remove.some(r=>r.tag==='D'),'A prior meaning change was lost in '+name);
    report[name].removed=stats(remove);
    report[name].added=stats(add);
  }
  return {report,items:list};
}
function score(f,item,external){
  const {id,lang,tag,local}=item;
  assert.equal(api.classifyText(f,lang).verdict,local);
  const a=api.prepareListening(f,local),b=api.prepareListening(f,local,external);
  return {id,tag,oldOffline:local==='check',oldBoth:local==='check'||item.v==='check',
    offline:a.listen,both:b.listen,why:b.why||null};
}
function samplesWithSpeech(){
  const holdout=require('./2026-12-28-precision.json').holdout;
  const follow=require('./2026-12-28-contribution-listening.json').items;
  const audit=require('./2026-12-28-connectors.json').audit.sets;
  const samples=runs.sample.replay.filter(x=>x.local);
  const cache=new Map();
  const measured=samples.map(x=>{
    const {lang,id}=x;
    const j=Number(id.split('-').at(-1).split('/').at(-1))-1;
    let name=id.split('/')[0],key;
    if(name==='follow')({name,id:key}=follow[j]);
    else if(id.includes('/hold-')){name='holdout-'+lang;key=holdout[lang].keys[j][0]}
    else key=audit[name].sampled[j].id;
    if(!cache.has(name)){
      const {cues,speech}=corpus(lang,name.split('-')[0]);
      const indexed=rows(cues,speech).map(f=>[JSON.stringify(f.cue?.index??[f.from,f.to]),f]);
      cache.set(name,new Map(indexed));
    }
    const f=cache.get(name).get(JSON.stringify(key));
    assert.ok(f);
    return {f,x,name,key};
  });
  assert.equal(measured.length,310);
  return measured;
}
function joinWindow(f,local,name,language){
  if(!f.boundary||!name.match(/^(validation|holdout)-/))return null;
  const proof=api.wordProof(f,local);
  if(!proof?.boundary)return null;
  const seconds=fs.statSync('target/triage/'+name.split('-')[0]+'/'+language+'.pcm').size/32000;
  return api.listeningWindow(f,seconds,proof);
}
function secondary(){
  // Compare only identical windows. Do not infer anything from the
  // absence of a saved clip or a different slice of the same recording.
  const audio=read(base+'audio-cases.jsonl').trim().split('\n').map(JSON.parse);
  const joins=read(base+'audio-joins.jsonl').trim().split('\n').map(JSON.parse);
  const additional=new Map(joins.map(r=>[r.id,r]));
  assert.equal(joins.length,additional.size);
  const saved=new Map(audio.map(r=>[r.id,r]));
  assert.equal(saved.size,audio.length);
  const measured=samplesWithSpeech().map(({f,x,name,key})=>{
    const result=score(f,x,x.v);
    const proof=!result.why&&api.wordProof(f,x.local);
    const r=proof?.boundary?additional.get(x.id):saved.get(x.id);
    if(proof?.boundary){
      const range=joinWindow(f,x.local,name,x.lang);
      assert.deepEqual({start:r?.start,end:r?.end},range);
      assert.ok(r.words);
      additional.delete(x.id);
    }
    const row={...result,lang:x.lang,source:name,key,localAudio:result.offline,withAudio:result.both};
    if(!proof||!r?.words)return row;
    const seconds=fs.statSync('target/triage/'+name.split('-')[0]+'/'+x.lang+'.pcm').size/32000;
    const range=api.listeningWindow(f,seconds,proof);
    if(!range||Math.abs(range.start-r.start)>.0001||Math.abs(range.end-r.end)>.0001)return row;
    const why=api.confirmReading(proof,r.words);
    const after=api.applyReading({listen:result.both},why);
    const offline=api.applyReading(api.prepareListening(f,x.local),why);
    return {...row,localAudio:offline.listen,withAudio:after.listen,audio:{why,ms:r.ms,digest:sha(JSON.stringify(r.words))}};
  });
  assert.equal(additional.size,0);
  return {...compare(measured),cases:audio.length,skipped:audio.filter(r=>r.skip).length,joins:joins.length,
    totalMs:[...audio,...joins].reduce((t,r)=>t+(r.ms||0),0)};
}
function primary(votes,replay,local,live){
  const work=batches('doubts');
  assert.equal(votes.length,work.length);
  votes.forEach((group,i)=>verify(group,work[i]));
  const external=new Map(votes.flatMap(g=>g.ids.map((id,i)=>[id,g.verdicts[i]])));
  assert.equal(live.votes.length,work.length);
  live.votes.forEach((group,i)=>verify(group,work[i]));
  const russian=new Map(live.votes.flatMap(g=>g.ids.map((id,i)=>[id,g.verdicts[i]])));
  const previous=new Map(runs.doubts.replay.map(x=>[x.id,x.v]));
  assert.deepEqual([...external.keys()],[...previous.keys()]);
  const {cues,speech}=corpus('en','film');
  const film=rows(cues,speech).filter(api.prioritySpeech);
  const known=runs.film.replay.filter(x=>x.important);
  assert.equal(film.length,known.length);
  const eligible=[];
  const result=film.map((f,i)=>{
    const x=known[i],id='track/'+JSON.stringify(f.cue?.index??[f.from,f.to]);
    assert.equal(id,x.id);
    const item=score(f,{...x,v:previous.get(id)},external.get(id));
    const proof=api.prepareListening(f,x.local).proof;
    if(proof&&api.listeningWindow(f,speech.duration)&&eligible.length<24)eligible.push(f.cue.index);
    const uiDecision=api.prepareListening(f,x.local,russian.get(id));
    const ui=uiDecision.listen;
    const checked=run=>run.confirmed.includes(f.cue?.index);
    if([replay,live.summary,local].some(checked))assert.ok(eligible.includes(f.cue.index)&&item.both&&ui&&item.offline);
    const clips=api.textReviewClips(f,speech.duration);
    const parts=clips.length?clips:[api.playbackWindow(f,speech.duration)];
    return {...item,localAudio:item.offline&&!checked(local),withAudio:item.both&&!checked(replay),
      ui,uiWhy:uiDecision.why||null,uiWithAudio:ui&&!checked(live.summary),audioUs:Math.round(1e6*parts.reduce((s,c)=>s+c.end-c.start,0))};
  });
  for(const run of [local,replay,live.summary]){
    assert.ok(run.confirmed.every(id=>eligible.includes(id)));
    assert.equal(run.checks.length,eligible.length);
    assert.ok(run.checks.every(k=>k==='verify'));
  }
  return {...compare(result),eligible};
}
function rebuild({votes,replay,local,live}){
  return {film:primary(votes,replay,local,live),secondary:secondary()};
}
function inputs(){
  const jsonl=file=>read(base+file+'.jsonl').trim().split('\n').map(JSON.parse);
  const votes=jsonl('codex-doubts');
  const ui=jsonl('ui-live');
  const {summary}=ui.pop();
  const log=mode=>JSON.parse(read(base+'replay-chrome-'+mode+'.json'));
  return {votes,live:{votes:ui,summary},replay:log('audio'),local:log('local')};
}
if(require.main===module){
  const current=process.argv.includes('--current');
  const pinned=current?null:require('./2026-12-29-listening.json');
  const result=rebuild(pinned||inputs());
  if(pinned){
    assert.deepEqual(result,pinned.outcomes);
    assert.equal(pinned.baselineSha256,sha(fs.readFileSync('research/2026-12-29-codex.json')));
  }else fs.writeFileSync(base+'outcomes.json',JSON.stringify(result)+'\n');
  for(const [name,set] of Object.entries(result)){
    for(const [mode,{count,D,falseAlarms,audioMs}] of Object.entries(set.report)){
      console.log(name,mode,count,D,falseAlarms,audioMs??'-');
    }
  }
}
module.exports={inputs,rebuild,samplesWithSpeech,joinWindow};
