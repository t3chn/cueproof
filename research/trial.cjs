// Corrupt one reading per held-out prompt. Other speakers serve as controls.
// Each mutation is derived from the reference text before looking at ASR.
const fs=require('node:fs');
const vm=require('node:vm');
const {data,inspectSpeech}=require('./fleurs-score.cjs');
const read=file=>fs.readFileSync(file,'utf8');
const split=process.env.TRIAL_SPLIT||'eval';
const {isDispute,applyChecks,prioritySpeech,keyAgreement}=vm.runInNewContext(read('gui/alignment.js')+'\n'+read('gui/verification.js')+
  '\n;({isDispute,applyChecks,prioritySpeech,keyAgreement})');

function plant(lang,cues){
  const refs=JSON.parse(read('target/corpus/'+lang+'-'+split+'.json'));
  const seen=new Set();
  let count=0;
  return cues.map((cue,i)=>{
    const {id,text}=refs[i];
    if(text!==cue.text)throw Error('Reference order mismatch');
    if(seen.has(id))return {...cue,kind:'untouched'};
    seen.add(id);
    if(/\d/.test(text))return {...cue,kind:'number',text:text.replace(/\d/,n=>String((+n+1)%10))};
    const words=Array.from(text.matchAll(/[\p{L}\p{N}]+/gu));
    const mid=words[Math.floor(words.length/2)];
    const negate=count++%2===0;
    const replacement=negate?(lang==='ru'?'не ':'not ')+mid[0]:(lang==='ru'?'парусник':'sailboat');
    return {...cue,kind:negate?'negate':'replace',text:text.slice(0,mid.index)+replacement+text.slice(mid.index+mid[0].length)};
  });
}
function score(lang,label){
  const id=lang+'-'+split+'-'+(process.env.PASS||'native');
  const ref=JSON.parse(read('target/corpus/'+lang+'-'+split+'.json'));
  const cues=plant(lang,ref);
  const speech=data(id);
  const {checks,ms}=JSON.parse(read('target/corpus/'+id+'-secondary-'+label+'.json'));
  const original=inspectSpeech(ref,speech,500,20).findings.filter(isDispute);
  const issues=inspectSpeech(cues,speech,500,20).findings.filter(isDispute);
  applyChecks(issues,checks);
  const summary={};
  for(const c of cues){
    const q=summary[c.kind]??={total:0,flagged:0,newFlag:0,highRisk:0,whisperForSubtitle:0,whisperForAsr:0,
      uncertain:0,skipped:0,forAsrWithExactReference:0,agreementInFirst:0,first:0};
    q.total++;
    const f=issues.find(r=>r.cue?.index===c.index);
    if(!f)continue;
    q.flagged++;
    if(!original.some(r=>r.cue?.index===c.index))q.newFlag++;
    if(f.sensitive)q.highRisk++;
    if(prioritySpeech(f))q.first++;
    const vote=f.check?.verdict;
    if(!vote)q.skipped++;
    else if(vote==='subtitle')q.whisperForSubtitle++;
    else if(vote==='speech'){
      q.whisperForAsr++;
      if(keyAgreement(f))q.agreementInFirst++;
      if(!original.some(r=>r.cue?.index===c.index))q.forAsrWithExactReference++;
    }else q.uncertain++;
  }
  console.log(JSON.stringify({id,ms,clips:checks.length,summary,
      unattached:issues.filter(r=>!r.cue).length}));
}
if(require.main===module)for(const lang of ['ru','en'])score(lang,process.env.LABEL||'trial');
module.exports=plant;
