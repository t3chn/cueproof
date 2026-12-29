// A former gap may have moved to an addressable subtitle instead of disappearing.
// Verify by time intersection. A nearby row by itself does not count as evidence.
const {readFileSync}=require('node:fs');
const assert=require('node:assert/strict');
const holdout=process.argv.includes('--holdout'),updated=process.argv.includes('--updated');
assert.ok(!(holdout&&updated));
const base='target/triage/'+(holdout?'holdout':'validation')+'/';
const read=name=>readFileSync(name,'utf8');
function load(folder,full=true){
  return new Function(['alignment','verification'].map(file=>read(folder+'/'+file+'.js')).join('\n')+
    (full?'\nreturn {inspectSpeech,prioritySpeech,isDispute,tokens,rankTokens,wordList,measures}':
       '\nreturn {inspectSpeech,isDispute}'))();
}
const engine=load(process.env.GUI||(!updated&&!holdout?'target/triage/tuning/reference':'gui'));
const prior=load('target/triage/before/gui',false);
const results={};
for(const lang of ['en','ru']){
  const get=suffix=>JSON.parse(read(base+lang+suffix+'.json'));
  const sample=get(updated?'-updated':'-score'),blind=get('-blind'),cues=get('');
  const entries=read(base+lang+'.jsonl').trim().split('\n').map(line=>JSON.parse(line));
  const data={duration:entries.at(-1).through,words:entries.flatMap(e=>e.result.words),
    formatted:entries.flatMap(e=>e.result.formatted||[])};
  const rows=engine.inspectSpeech(cues,data,500,20).findings.filter(engine.isDispute);
  // Enumerate every old identity independently, including any lost since the
  // listening sample was frozen. A missing ordinal means it was not rated.
  const getId=f=>f.cue?.index??[f.from,f.to];
  const encode=JSON.stringify;
  const current=new Set(rows.map(f=>encode(getId(f))));
  const index=new Map(sample.keys.map(([id],i)=>[encode(id),i]));
  const lost=prior.inspectSpeech(cues,data,500,20).findings.filter(prior.isDispute)
    .filter(f=>!current.has(encode(getId(f)))).map(before=>{
    const id=getId(before);
    const i=index.get(encode(id)),ordinal=i===undefined?null:i+1;
    assert.ok(ordinal!==null||updated);
    if(ordinal!==null)assert.ok(sample.keys[i][1].includes('lostFull'));
    if(Number.isInteger(id)){
      const cue=cues.find(row=>row.index===id);
      assert.ok(cue&&(ordinal===null||blind[i].start<=cue.start&&blind[i].end>=cue.end));
      return {ordinal,cue:id,interval:[cue.start,cue.end],overlap:[],tail:[],number:[]};
    }
    assert.ok(Array.isArray(id));
    const [a,b]=id;
    const attached=rows.filter(f=>f.cue&&f.from<b&&f.to>a);
    // A replacement for an old gap must include its actual words at the
    // end of the same utterance and still focus on their acoustic interval.
    const gap=engine.tokens(before.speech||'');
    const follows=attached.filter(f=>f.completion&&engine.prioritySpeech(f)&&gap.length>0&&
       encode(engine.tokens(f.speech||'').slice(-gap.length))===encode(gap)&&
       f.spans?.some(s=>s.from<b&&s.to>a));
    assert.ok(ordinal===null||blind[i].start<=a&&blind[i].end>=b);
    const heard=engine.wordList(data.words.filter(w=>Math.round(w.end*1000)>a&&Math.round(w.start*1000)<b+2400));
    const readValue=engine.rankTokens(heard.map(w=>w.key),heard);
    const numeric=attached.filter(f=>{
      // The amount must start inside the gap, continue beyond its end
      // and equal the actual first number of this line.
      const first=engine.tokens(f.cue.text)[0];
      return /^\d{2,}$/.test(first)&&readValue.keys[0]===first&&
        readValue.words[0].start>=a&&readValue.words[0].start<b&&readValue.words[0].end>b;
    });
    const result={ordinal,interval:id,overlap:attached.map(f=>f.cue.index),
      tail:follows.map(f=>f.cue.index),number:numeric.map(f=>f.cue.index)};
    // A one-letter fragment can be absent from the new span. Keep this
    // case separate from exact matches and verify the retained word and time.
    if(!follows.length&&gap.length===2&&gap[1].length===1&&
       encode(heard.slice(0,2).map(w=>w.key))===encode(gap)&&
       heard[0].start===a&&heard[1].end===b&&heard[1].end-heard[1].start<50){
      const directly=attached.filter(f=>f.completion&&engine.prioritySpeech(f)&&
        engine.tokens(f.speech||'').at(-1)===gap[0]&&
        f.spans?.some(s=>s.from===a&&s.to===heard[0].end));
      if(directly.length)result.partial={ids:directly.map(f=>f.cue.index),
        retained:gap[0],fragment:gap[1],ms:heard[1].end-heard[1].start};
    }
    if(updated||holdout){
      const around=engine.wordList(data.words.filter(w=>w.end*1000>=a-2400&&Math.round(w.start*1000)<b));
      const normalized=engine.rankTokens(around.map(w=>w.key),around);
      const last=normalized.keys.at(-1);
      if(!numeric.length){
        const same=cues.filter(c=>c.start<b&&c.end>a).filter(c=>{
          const line=engine.tokens(c.text);
          // These two cases can be explained from the caption itself, even
          // if no remaining dispute overlaps the original interval.
          const begins=/^\d{2,}$/.test(line[0])&&readValue.keys[0]===line[0]&&
            readValue.words[0].start===a&&readValue.words[0].end>b;
          const ends=/^\d{2,}$/.test(line.at(-1))&&last===line.at(-1)&&
            normalized.words.at(-1).start<a&&normalized.words.at(-1).end===b;
          return begins||ends;
        });
        if(same.length)result.captionNumber=same.map(c=>c.index);
      }
      if(engine.measures.has(last)&&normalized.words.at(-1).start>=a&&normalized.words.at(-1).end<=b){
        const pair=normalized.keys.slice(-2);
        const matches=cues.filter(c=>c.start<b&&c.end>a&&/^\d+$/.test(pair[0])&&
          encode(engine.rankTokens(engine.tokens(c.text)).keys.slice(-2))===encode(pair));
        if(matches.length)result.unit=matches.map(c=>c.index);
      }
    }
    return result;
  }).sort((a,b)=>(a.ordinal??Infinity)-(b.ordinal??Infinity));
  assert.equal(lost.length,sample.counts.lostFull);
  results[lang]=lost;
}
console.log(JSON.stringify(results));
