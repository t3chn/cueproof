// Independent coverage check using actual highlighted words as references.
// Never call an external service or read media. Run from the repository root.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {corpus,sha}=require('./text-ranker.cjs');
const source=['alignment','verification','text-weights','text-review','connectors']
  .map(name=>fs.readFileSync('gui/'+name+'.js','utf8')).join('\n');
function add(parent,tag){
  const item={tag,children:[],append(child){this.children.push(child)},setAttribute(){}};
  if(parent)parent.append(item);
  return item;
}
const api=new Function('t','add','document',source+'\nreturn {readCues,inspectSpeech,prioritySpeech,isDispute,classifyText,highlight,playbackWindow,focusClips,textReviewClips}')(
  a=>a,add,{createTextNode:()=>({})});
function marks(f){
  if(!f.cue||!f.speech||!f.clocks)return [];
  const row=add(null,'div'),ticks=[];
  api.highlight(row,'',f.speech,f.cue.text,f.clocks,span=>ticks.push(span),true);
  function visit(el){
    if(el.tag==='button')el.onclick();
    for(const child of el.children||[])visit(child);
  }
  visit(row);
  return ticks;
}
function spans(f,duration){
  const precise=api.textReviewClips(f,duration);
  const previous=api.focusClips(f,duration);
  const basic=api.playbackWindow(f,duration);
  return {focused:!!precise.length,old:previous.length?previous:[basic],now:precise.length?precise:[basic]};
}
function report(set,lang){
  const {cues,speech}=corpus(lang,set);
  const found=api.inspectSpeech(cues,speech,500,20).findings.filter(api.isDispute);
  const main=found.filter(api.prioritySpeech);
  for(const f of main)assert.deepEqual(api.textReviewClips(f,speech.duration),api.focusClips(f,speech.duration));
  const extra=found.filter(f=>!api.prioritySpeech(f)&&api.classifyText(f,lang).verdict==='check');
  const audio=extra.map(f=>spans(f,speech.duration));
  let highlighted=0,outside=0,shortened=0,before=0,after=0,clips=0;
  const seconds=clips=>clips.reduce((length,s)=>length+s.end-s.start,0);
  const ranges=[];
  for(const [i,f] of extra.entries()){
    const {now,old,focused}=audio[i];
    const earlier=seconds(old),current=seconds(now);
    assert.ok(now.length&&now.every(c=>c.start>=0&&c.end>c.start&&c.end<=speech.duration+.001&&c.end-c.start<=27.001));
    const gaps=marks(f);
    for(const [from,to] of gaps){
      if(!now.some(c=>c.start*1000<=from+1&&c.end*1000>=to-1)){
        outside++;
        console.log('Uncovered word',set,lang,f.cue?.index,from,to);
      }
    }
    highlighted+=gaps.length;
    if(focused)shortened++;
    before+=earlier;
    after+=current;
    clips+=now.length;
    ranges.push([f.cue?.index??[f.from,f.to],now]);
  }
  const rounded=x=>Math.round(x*1000)/1000;
  return {preserved:main.length,rows:extra.length,shortened,clips,highlighted,outside,before:rounded(before),
    after:rounded(after),digest:sha(JSON.stringify(ranges))};
}
if(require.main===module){
  const results={};
  for(const [set,lang] of [['film','en'],['validation','en'],['validation','ru'],['holdout','ru'],['holdout','en']]){
    const value=results[set+'-'+lang]=report(set,lang);
    console.log(set,lang,JSON.stringify(value));
  }
  fs.writeFileSync('target/connectors/clip-coverage.json',JSON.stringify(results)+'\n');
  for(const r of Object.values(results))assert.ok(!r.outside&&r.after<r.before);
}
module.exports={report,marks,spans,api};
