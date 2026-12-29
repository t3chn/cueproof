// Replay the two overlapping playlists from the same public VoxPopuli track.
// Grade a cue once even if the old and new playlists both contain it.
const assert=require('node:assert/strict');
const {corpus,rows,api,sha,entry}=require('./text-ranker.cjs');
const {labels}=require('./text-quality.cjs');
const prior=require('./2026-12-28-listening.json');
function film(text=true){
  const {cues,speech}=corpus('en','film');
  assert.equal(sha(JSON.stringify([speech.words,speech.formatted])),prior.wordsSha256);
  const known=labels('film','en');
  const old=new Set(prior.items.map(([id])=>JSON.stringify(id)));
  const groups={primary:[],deferred:[]};
  const weight=entry().en;
  for(const f of rows(cues,speech)){
    const id=JSON.stringify(f.cue?.index??[f.from,f.to]);
    const important=api.prioritySpeech(f),earlier=old.delete(id);
    if(!important&&!earlier)continue;
    assert.ok(known.has(id));
    const list=important?groups.primary:groups.deferred;
    const row={id:'track/'+id,tag:known.get(id),earlier,important,
      local:api.classifyText(f,'en',weight).verdict,sensitive:!!f.sensitive};
    if(text)Object.assign(row,{subtitle:f.cue?.text||'',heard:f.speech||''});
    row.solo=f.codes.length===1&&f.codes[0]==='text'&&!f.completion&&!!f.cue?.text&&!!f.speech;
    if(text&&f.alternative&&f.alternative!==row.heard)row.alternative=f.alternative;
    list.push(row);
  }
  assert.equal(old.size,0);
  assert.equal(groups.primary.length,337);
  assert.equal(groups.deferred.length,204);
  const result=[];
  for(const [code,list] of Object.entries(groups)){
    for(let i=0;i<list.length;i+=8){
      result.push({lang:'en',mode:'track',code,subset:list.slice(i,i+8)});
    }
  }
  return result;
}
module.exports={film};
