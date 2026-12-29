// Sum actual playback intervals. Provider wait and editor time stay separate.
// Only the original, intact short list and the three "Listen again" queues
// are product actions. The standalone model is a counterfactual.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {corpus,rows}=require('./text-ranker.cjs');
const src=['alignment','verification','text-review','connectors'].map(name=>fs.readFileSync('gui/'+name+'.js','utf8'));
const api=new Function(src.join('\n')+'\nreturn {prioritySpeech,focusClips,textReviewClips,playbackWindow,lowTextRisk}')();

function analysis(film,doubts){
  const {cues,speech}=corpus('en','film');
  const duration=speech.duration;
  const candidates=rows(cues,speech).filter(api.prioritySpeech);
  const measured=film.replay.filter(x=>x.important);
  const selective=new Map(doubts.replay.map(x=>[x.id,x.v]));
  assert.equal(selective.size,47);
  assert.equal(candidates.length,measured.length);
  let changed=0;
  const list=candidates.map((f,i)=>{
    const m=measured[i];
    assert.equal(m.id,'track/'+JSON.stringify(f.cue?.index??[f.from,f.to]));
    assert.equal(selective.has(m.id),m.local==='uncertain');
    const slim=selective.get(m.id);
    if(slim&&slim!==m.v)++changed;
    assert.equal(api.lowTextRisk(f,m.v,m.local),false);
    const full=api.playbackWindow(f,duration);
    const clips=api.focusClips(f,duration);
    assert.deepEqual(clips,api.textReviewClips(f,duration));
    const parts=clips.length?clips:[full];
    return {...m,slim,seconds:parts.reduce((sum,c)=>sum+(c.end-c.start),0),parts:parts.length};
  });
  const row=fn=>{
    const selected=list.filter(fn);
    const tally={D:0,A:0,N:0,E:0,U:0};
    for(const item of selected)++tally[item.tag];
    return {items:selected.length,groups:tally,clips:selected.reduce((sum,item)=>sum+item.parts,0),
      audioMs:Math.round(1000*selected.reduce((sum,item)=>sum+item.seconds,0))};
  };
  const local=x=>x.local==='check';
  const check=x=>x.v==='check';
  return {duration,changed,unfiltered:row(()=>true),offline:row(local),codexOnly:row(check),
    combined:row(x=>local(x)||check(x)),focused:row(x=>local(x)||x.slim==='check'),
    agreementOnly:row(x=>local(x)&&check(x))};
}
module.exports={analysis};
if(require.main===module){
  const read=name=>JSON.parse(fs.readFileSync('target/session-29/bench/'+name+'-scored.json','utf8'));
  console.log(JSON.stringify(analysis(read('film'),read('doubts')),null,2));
}
