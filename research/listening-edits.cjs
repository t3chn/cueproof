// Counterfactual substitutions on fixed public recordings. This measures
// coverage of changed rows, not precision on unmodified subtitles.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {corpus,rows,sha}=require('./text-ranker.cjs');
const {labels}=require('./text-quality.cjs');
const {mutate,types}=require('./priority-trials.cjs');
const src=['alignment','verification','text-weights','text-review','listening']
  .map(name=>fs.readFileSync('gui/'+name+'.js','utf8')).join('\n');
const {classifyText,prepareListening,tokens,prioritySpeech,wordProof,listeningWindow,confirmReading}=new Function(src+
  '\nreturn {classifyText,prepareListening,tokens,prioritySpeech,wordProof,listeningWindow,confirmReading}')();
function audioEvidence(){
  const {samplesWithSpeech}=require('./listening-score.cjs');
  const saved=fs.readFileSync('target/focus/bench/audio-cases.jsonl','utf8').trim().split('\n').map(JSON.parse);
  const index=new Map(saved.map(r=>[r.id,r]));
  const clips=new Map();
  for(const {x,name,key} of samplesWithSpeech()){
    const r=index.get(x.id);
    if(r?.words&&Number.isInteger(key))clips.set(name+'/'+key,r);
  }
  return clips;
}
function counted(list){
  const result={n:list.length,D:0,A:0,N:0,E:0,U:0};
  for(const x of list)++result[x.label];
  return result;
}
function audit(language,set,clips=new Map()){
  const {cues,speech}=corpus(language,set),origin=rows(cues,speech);
  const known=labels(set,language);
  const dirty=new Set(origin.map(f=>f.cue?.index));
  const natural=origin.flatMap(f=>{
    const id=JSON.stringify(f.cue?.index??[f.from,f.to]);
    const label=known.get(id);
    if(!label)return [];
    const local=classifyText(f,language).verdict;
    const next=prepareListening(f,local);
    return [{id,label,prior:local==='check',current:next.listen,reason:next.why||null}];
  });
  const summary={before:counted(natural.filter(r=>r.prior)),after:counted(natural.filter(r=>r.current)),
    lost:counted(natural.filter(r=>r.prior&&!r.current)),added:counted(natural.filter(r=>!r.prior&&r.current))};
  const output={set,language,count:cues.length,source:sha(JSON.stringify(cues)),natural,summary,checks:{}};
  console.log(set,language,JSON.stringify(summary));
  if(process.argv.includes('--natural'))return output;
  for(const type of types.filter(k=>!['whole','typo'].includes(k))){
    const next=cues.map((c,i)=>mutate(cues,i,language,type));
    const change=new Map();
    for(const [i,c] of cues.entries()){
      if(next[i].text!==c.text&&tokens(next[i].text).join(' ')!==tokens(c.text).join(' '))change.set(c.index,dirty.has(c.index)?'noisy':'clean');
    }
    const test=rows(next,speech);
    const totals={},seen=new Set();
    for(const group of ['clean','noisy']){
      totals[group]={edits:[...change.values()].filter(v=>v===group).length,words:0,local:0,current:0,added:0,lost:0,
        priority:0,lostBackup:0,deferrals:0,clips:0,clipLosses:0};
    }
    for(const f of test){
      const id=f.cue?.index,record=totals[change.get(id)];
      if(!record)continue;
      assert.ok(!seen.has(id));seen.add(id);
      ++record.words;
      const local=classifyText(f,language).verdict;
      const {listen}=prepareListening(f,local);
      const rejected=!listen&&local==='check';
      const any=prepareListening(f,local,'check');
      const clip=clips.get(set+'-'+language+'/'+id);
      if(clip&&any.listen&&!any.why){
        const proof=wordProof(f,local);
        const range=proof&&listeningWindow(f,speech.duration,proof);
        if(range&&Math.abs(range.start-clip.start)<.0001&&Math.abs(range.end-clip.end)<.0001){
          ++record.clips;
          if(confirmReading(proof,clip.words)==='reading')++record.clipLosses;
        }
      }
      if(prioritySpeech(f))++record.priority;
      if(!any.listen)++record.deferrals;
      if(local==='check')++record.local;
      if(listen)++record.current;
      if(listen&&local!=='check')++record.added;
      if(rejected)++record.lost;
      if(rejected&&prioritySpeech(f))++record.lostBackup;
      if((rejected||!any.listen)&&process.env.DEBUG)console.log(set,language,type,id,change.get(id),any.why);
    }
    output.checks[type]=totals;
    console.log(set,language,type,...Object.values(totals).map(g=>[g.edits,g.current,g.added,g.lost,g.deferrals].join('/')));
  }
  return output;
}
if(require.main===module){
  const result=[],clips=process.argv.includes('--audio')?audioEvidence():new Map();
  for(const set of ['validation','holdout'])for(const lang of ['ru','en'])result.push(audit(lang,set,clips));
  const dir='target/focus/bench';
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(dir+(process.argv.includes('--natural')?'/natural.json':'/edits.json'),JSON.stringify(result)+'\n');
}
module.exports={audit};
