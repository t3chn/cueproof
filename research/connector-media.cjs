// Passive browser observation of the same continuous WebM and a shared PCM control.
// Compare exact raw words and detections. Do not infer the cause from browser version alone.
const {session,check}=require('../scripts/desktop-test.cjs');
const {fixture}=require('../desktop/tests/real-text.cjs');
const {api}=require('./text-clips.cjs');
const {sha}=require('./text-ranker.cjs');
const fs=require('node:fs'),assert=require('node:assert/strict');
const root='target/connectors/',family=process.env.FAMILY||'chrome';
assert.ok(['chrome','firefox','webkit'].includes(family));
const key=x=>sha(JSON.stringify(x));
const classify=(cues,speech,lang)=>{
  const result=api.inspectSpeech(cues,speech,500,20);
  const rows=result.findings.filter(api.isDispute);
  const summarize=f=>({line:f.cue?.index??[f.from,f.to],primary:!!api.prioritySpeech(f),
      text:api.classifyText(f,lang).verdict,action:api.classifyText(f,lang).action});
  return {matched:result.matched,disputes:rows.map(summarize)};
};
const actions={
  ru:[[3,'Шестнадцатого июня две тысячи восемнадцатого года','16 июня 2018 года'],
      [6,'Девятнадцатого июля','19 июля'],[18,'миллионов','тысяч']],
  en:[[7,'United States','United Nations'],[6,'I will',"I'll"],[11,'ability','ability.']]
};
session(async p=>{
  const inputs=[],stats={};
  p.on('request',r=>{
    if(r.url().endsWith('/listen')){
      const body=r.postDataBuffer();
      inputs.push(body?{bytes:body.length,sha256:sha(body)}:null);
    }
  });
  await p.evaluate(()=>{
    const send=Worker.prototype.postMessage;
    Worker.prototype.postMessage=function(m,...args){
      if(m.speech&&m.cues)window.forReview=JSON.stringify({cues:m.cues,speech:m.speech});
      return send.call(this,m,...args);
    };
  });
  for(const lang of ['ru','en']){
    const {video,original,sub,mutated,changes}=fixture(lang);
    const records=stats[lang]=[];
    for(const [i,path] of [video,video,video.replace('.webm','.wav')].entries()){
      inputs.length=0;
      await p.evaluate(()=>{window.forReview=null});
      await check(p,path,sub,lang);
      const measured=await p.evaluate(()=>window.forReview);
      assert.ok(measured);
      const {speech,cues}=JSON.parse(measured);
      const originalResult=classify(cues,speech,lang);
      const matching=parseInt(await p.innerText('#summary .totals strong'));
      assert.equal(originalResult.matched,matching);
      const planted=classify(api.readCues(mutated),speech,lang);
      assert.ok(changes.every(([idx])=>planted.disputes.some(d=>d.line===idx&&d.text==='check')));
      const extra=[];
      for(const [idx,word,edit]of actions[lang]){
        const row=cues[idx-1];
        assert.ok(row.index===idx&&row.text.includes(word));
        const changed=original.replace(row.text,row.text.replace(word,edit));
        const status=classify(api.readCues(changed),speech,lang);
        extra.push({idx,matched:status.matched,note:status.disputes.find(t=>t.line===idx)??null});
      }
      const frameCount=inputs.reduce((n,e)=>n+(e?.bytes||0)/4,0);
      assert.ok(inputs.length>0);
      const record={source:path.split('.').at(-1),file:sha(fs.readFileSync(path)),
        requests:inputs.length,pcm:inputs.every(Boolean)?key(inputs):null,frameCount,
        words:key(speech.words),lexical:key(speech.words.map(w=>w.word)),
        formatted:key(speech.formatted),decisions:key(originalResult),originalResult,planted,extra};
      records.push(record);
      fs.writeFileSync(root+family+'-'+lang+'-'+i+'-continuous-words.json',measured);
      console.log(family,lang,i,matching,record.pcm?.slice(0,8),record.lexical.slice(0,8),key(originalResult).slice(0,8));
      await p.click('#wipe');
    }
    assert.deepEqual(records[0],records[1]);
  }
  fs.writeFileSync(root+family+'-media.json',JSON.stringify(stats)+'\n');
}).catch(e=>{console.error(e);process.exitCode=1});
