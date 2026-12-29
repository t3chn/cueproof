// Run from the project root. Never serialize audio, words or requests in the report.
const assert=require('node:assert/strict');
const fs=require('node:fs'),{createHash}=require('node:crypto');
const {data}=require('./fleurs-score.cjs');
const {mutate,types}=require('./priority-trials.cjs');
const before=require('./2026-12-28-prior-state.json');
const listening=require('./2026-12-28-listening.json');
const followup=require('./2026-12-28-followup-listening.json');
const outside=require('./2026-12-28-outside-listening.json');
const root='target/triage/';
const read=path=>fs.readFileSync(path,'utf8');
const hash=input=>createHash('sha256').update(input).digest('hex');
const words=s=>hash(JSON.stringify([s.words,s.formatted]));
const source=process.env.GUI||'gui';
const files=['alignment','verification'].map(k=>read(source+'/'+k+'.js'));
// Old development builds can be used to reconstruct the pinned reference states.
const api=new Function(files.join('\n')+`
  return {inspectSpeech,prioritySpeech,isDispute,readCues,applyChecks,keyAgreement,
    playbackWindow:typeof playbackWindow==='function'?playbackWindow:null,
    focusClips:typeof focusClips==='function'?focusClips:null};
`)();
const identity=f=>f.cue?.index??[f.from,f.to];
const key=id=>JSON.stringify(id);
const count=(list,predicate)=>list.reduce((n,x)=>n+Number(predicate(x)),0);
function inputs(id){
  if(id!=='film')return {cues:JSON.parse(read('target/corpus/'+id+'.json')),speech:data(id+'-ship')};
  const srt=read(root+'clean-voices.srt');
  assert.equal(hash(srt),listening.subtitleSha256);
  const speech=JSON.parse(read(process.env.SPEECH||root+'baseline-speech.json'));
  return {cues:api.readCues(srt),speech};
}
function encode(rows,speech,engine=api){
  const result=engine.inspectSpeech(rows,speech,500,20);
  const states=new Map(),gaps=[];
  for(const f of result.findings.filter(engine.isDispute)){
    const level=f.sensitive?3:engine.prioritySpeech(f)?2:1;
    if(f.cue)states.set(f.cue.index,level);
    else gaps.push([f.from,f.to,level]);
  }
  return {result,states,gaps};
}
function scenario(cues,speech,mode,lang,stride=1,engine=api){
  const levels=Array(cues.length).fill('.');
  for(let group=0;group<stride;group++){
    const edits=cues.map((c,i)=>{
      if(i%stride!==group)return c;
      if(mode==='whole'&&stride>1)return null;
      return mutate(cues,i,lang,mode);
    });
    if(edits.every((e,i)=>e===cues[i]))continue;
    const {states,gaps}=encode(edits.filter(Boolean),speech,engine);
    for(const [i,c] of cues.entries()){
      if(edits[i]===c)continue;
      if(mode!=='whole'){
        levels[i]=states.get(c.index)||0;
        continue;
      }
      // A removed line has no row. Score a speech gap only if it
      // overlaps the original location in the recording.
      levels[i]=0;
      for(const [start,end,kind] of gaps){
        if(start<c.end&&end>c.start)levels[i]=Math.max(levels[i],kind);
      }
    }
  }
  return levels.join('');
}
function tally(metrics,mode,prior,now){
  const was=prior[mode],clean=prior.original;
  assert.equal(now.length,was.length);
  const empty=()=>({n:0,before:0,after:0,fullBefore:0,fullAfter:0,down:0,up:0,lostFull:0});
  const group=metrics[mode]??={all:empty(),clear:empty()};
  for(let i=0;i<was.length;i++){
    assert.equal(was[i]==='.',now[i]==='.');
    if(was[i]==='.')continue;
    const x=Number(was[i]),y=Number(now[i]);
    for(const row of clean[i]==='0'?[group.all,group.clear]:[group.all]){
      row.n++;row.before+=x>=2;row.after+=y>=2;row.fullBefore+=x>0;row.fullAfter+=y>0;
      row.up+=x<2&&y>=2;row.down+=x>=2&&y<2;row.lostFull+=x>0&&y===0;
    }
  }
}
function listeningTime(list,duration){
  const times={findings:list.length,shortened:0,buttons:0,wholeSeconds:0,focusSeconds:0};
  for(const f of list){
    const window=api.playbackWindow(f,duration),clips=api.focusClips(f,duration);
    if(clips.length)times.shortened++;
    else clips.push(window);
    times.buttons+=clips.length;
    times.wholeSeconds+=window.end-window.start;
    for(const clip of clips)times.focusSeconds+=clip.end-clip.start;
  }
  for(const name of ['wholeSeconds','focusSeconds'])times[name]=Number(times[name].toFixed(3));
  return times;
}
function assess(result,duration){
  const all=result.findings,disputes=all.filter(api.isDispute);
  const complete=new Map(disputes.map(f=>[key(identity(f)),f]));
  const queue=all.filter(api.prioritySpeech),seen=new Set(queue.map(f=>key(identity(f))));
  const old=new Set(listening.items.map(([id])=>key(id)));
  assert.equal(old.size,510);
  function score(rows){
    const byLabel={};
    for(const [id,rating] of rows){
      assert.ok(listening.labels[rating]);
      const row=byLabel[rating]??={total:0,priority:0,full:0};
      row.total++;
      row.priority+=seen.has(key(id));row.full+=complete.has(key(id));
    }
    return byLabel;
  }
  const newOnes=queue.filter(f=>!old.has(key(identity(f))));
  const extra=new Map(followup.film.map(([id,label])=>[key(id),label]));
  const newlyFlagged=newOnes.map(f=>[identity(f),extra.get(key(identity(f)))||'unrated']);
  const unmatched=newlyFlagged.filter(([,label])=>label==='unrated');
  // A previously separate stray word can now belong to its original cue.
  // Match an interval only when its own sound is in the highlighted ending.
  const completions=queue.filter(f=>f.completion);
  function coveredByEnd([a,b]){
    return completions.find(f=>f.spans?.some(s=>s.from<b&&s.to>a))?.cue.index;
  }
  const completed=followup.incompleteTails.map(([cue,a,b])=>[cue,coveredByEnd([a,b])??null]);
  const outsideReview=rows=>rows.map(([id,label])=>[id,label,seen.has(key(id))||
    (Array.isArray(id)&&!!coveredByEnd(id))]);
  assert.equal(before.baselineButtonMs.length,old.size);
  const report={
    matched:result.matched,all:all.length,disputes:disputes.length,priority:queue.length,
    sensitive:count(disputes,f=>!!f.sensitive),
    old:score(listening.items),lateSubset:score(listening.items.filter((_,i)=>i%3===2)),
    new:score(newlyFlagged.filter(([,r])=>r!=='unrated')),unrated:unmatched.map(([id])=>id),
    addedKeys:newlyFlagged.map(([id])=>id),
    oldPlayback:{findings:old.size,wholeSeconds:before.baselineButtonMs.reduce((a,b)=>a+b,0)/1000},
    completed,outside:outsideReview(outside.items),adjacent:outsideReview(outside.adjacent),
    playback:api.focusClips?listeningTime(queue,duration):null,
    droppedImportant:listening.items.filter(([id,r])=>r==='D'&&!seen.has(key(id))).map(([id])=>id)
  };
  if(process.env.CHECKS){
    const checks=JSON.parse(read(process.env.CHECKS)).sort((a,b)=>a.start-b.start);
    api.applyChecks(all,checks);
    const rated=new Map([...listening.items,...followup.film].map(([id,label])=>[key(id),label]));
    function labels(test){
      const counts={};
      for(const f of queue.filter(test)){
        const label=rated.get(key(identity(f)))||'unrated';
        counts[label]=(counts[label]||0)+1;
      }
      return counts;
    }
    const agreementByLabel=labels(api.keyAgreement);
    report.optional={ranges:checks.length,examined:count(queue,f=>!!f.check),
      priority:count(queue,api.prioritySpeech),agree:count(queue,api.keyAgreement),agreementByLabel,
      // Counterfactuals on the original queue, retaining the original single-listener labels.
      byLabel:{retained:labels(api.prioritySpeech),sensitive:labels(f=>f.sensitive),
        uncertain:labels(f=>f.uncertain),lowConfidenceOutsideSensitive:labels(f=>f.uncertain&&!f.sensitive)},
      removed:queue.filter(f=>!api.prioritySpeech(f)).map(identity)};
  }
  return report;
}
function run(separate=false){
  const report={sources:files.map(hash),inputs:{},trials:{},otherListening:{}};
  const samples=separate?before.separateSamples:before.samples;
  const verify=process.argv.includes('--verify-prior');
  if(verify)assert.deepEqual(report.sources,before.engine);
  for(const [id,reference] of Object.entries(samples)){
    const {cues,speech}=inputs(id);
    assert.equal(words(speech),reference.words,id+' changed ASR');
    assert.equal(hash(JSON.stringify(cues.map(c=>[c.index,c.start,c.end,c.text]))),reference.cues,id+' changed captions');
    const {result,states,gaps}=encode(cues,speech);
    const control=cues.map(c=>states.get(c.index)||0).join('');
    const prior=reference.states;
    if(verify){
      assert.equal(control,prior.original,id+' initial states');
      assert.deepEqual(gaps,reference.gaps,id+' initial speech gaps');
    }
    const cut=s=>count([...s],x=>Number(x)>=2);
    const keyGaps=list=>count(list,x=>x[2]>=2);
    report.inputs[id]={cues:cues.length,old:cut(prior.original),current:cut(control),
      gapsBefore:keyGaps(reference.gaps),gapsAfter:keyGaps(gaps)};
    const gapChanges=(from,to)=>from.filter(([a,b,l])=>l>=2&&!to.some(
      ([x,y,r])=>x===a&&y===b&&r>=2)).map(([a,b])=>[a,b]);
    report.inputs[id].removedGaps=gapChanges(reference.gaps,gaps);
    report.inputs[id].addedGaps=gapChanges(gaps,reference.gaps);
    report.inputs[id].lostFull=cues.filter((_,i)=>prior.original[i]>'0'&&control[i]==='0').map(c=>c.index);
    tally(report.trials,'original',prior,control);
    if(id==='film')report.film=assess(result,speech.duration);
    else for(const [i,cue] of cues.entries()){
      const old=Number(prior.original[i])>=2;
      if(old===(Number(control[i])>=2))continue;
      const entry=followup.fleurs.find(([source,index])=>id===source&&index===cue.index);
      const group=report.otherListening[id.slice(0,2)+(old?'Down':'Up')]??={};
      const label=entry?.[2]||'unrated';
      group[label]=(group[label]||0)+1;
    }
    if(process.env.CONTROL!=='1')for(const mode of types){
      const now=scenario(cues,speech,mode,id.startsWith('ru')?'ru':'en',separate?7:1);
      if(verify)assert.equal(now,prior[mode],id+' '+mode+' states');
      tally(report.trials,mode,prior,now);
    }
  }
  return report;
}
if(require.main===module)console.log(JSON.stringify(run(process.argv.includes('--separate')),null,2));
module.exports={run,inputs,assess,tally,encode,scenario};
