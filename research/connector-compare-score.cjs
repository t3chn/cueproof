// Re-score a local run without a model. All inputs and verdicts are identified by ordinal.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {plan,name,modes}=require('./connector-compare.cjs');
const rdir='target/connectors/';
const ledger='research/2026-12-28-llama.json';
const read=path=>fs.readFileSync(path,'utf8');
const lines=path=>read(path).trim().split('\n').map(s=>JSON.parse(s));
const truth=require('./2026-12-28-local-inference.json')['17'].base;
const valid=v=>['check','match','asr','uncertain'].includes(v);
const fired=r=>r.verdict==='check';
const tally=(cases)=>{
  const votes=cases.filter(r=>r.verdict);
  const labeled=(set,tags)=>set.filter(r=>tags.includes(r.tag)).length;
  const total=labeled(cases,'D'),other=labeled(cases,'AN');
  const yes=votes.filter(fired);
  return {n:cases.length,valid:votes.length,checks:yes.length,
    important:total,flagged:labeled(yes,'D'),unratedImportant:total-labeled(votes,'D'),
    noise:other,falseAlarm:labeled(yes,'AN'),unratedNoise:other-labeled(votes,'AN'),
    editorial:labeled(cases,'E'),editorialCheck:labeled(yes,'E'),
    unclear:labeled(cases,'U'),unclearCheck:labeled(yes,'U')};
};
function report(ledger){
  const expected=plan(false);
  assert.equal(expected.length,230);
  assert.equal(ledger.measurements.length,expected.length);
  const options={},durations={};
  for(const [i,run] of ledger.measurements.entries()){
    const {lang,code,mode,subset}=expected[i];
    assert.deepEqual([run.mode,run.code],[mode,code]);
    assert.deepEqual(run.ids,subset.map(r=>r.id));
    assert.ok(Number.isInteger(run.ms)&&run.ms>=0);
    if(run.error){
      assert.ok(['format','unsupported','large'].includes(run.error));
      assert.equal(run.verdicts,undefined);
    }else{
      assert.equal(run.verdicts.length,subset.length);
      assert.ok(run.verdicts.every(valid));
    }
    (durations[mode]??=[]).push(run.ms);
    const group=code.split('-')[0];
    for(const [pos,row] of subset.entries()){
      (options[mode]??=[]).push({id:row.id,tag:row.tag,group,kind:row.kind,lang,verdict:run.verdicts?.[pos]});
    }
  }
  const out={};
  for(const [mode] of modes){
    const rows=options[mode];
    const ms=durations[mode].sort((a,b)=>a-b);
    const errors=ledger.measurements.filter(r=>r.mode===mode&&r.error).length;
    const stats=out[mode]={requests:ms.length,ms:ms.reduce((a,b)=>a+b),errors,
      p50:ms[Math.floor(ms.length/2)],p95:ms[Math.ceil(.95*ms.length)-1],groups:{}};
    if(mode==='follow'){
      for(const kind of ['weight','rule','other']){
        const part=rows.filter(r=>r.kind===kind);
        assert.equal(part.length,30);
        stats.groups[kind]=tally(part);
      }
      stats.important=rows.filter(r=>r.tag==='D').map(r=>[r.id,r.verdict||'rejected']);
      continue;
    }
    for(const group of mode==='plain'?['control']:['control','hold','film','holdout','fresh']){
      const take=rows.filter(r=>group==='fresh'?['film','holdout'].includes(r.group):r.group===group);
      const byLanguage={all:tally(take)};
      for(const lang of ['ru','en'])byLanguage[lang]=tally(take.filter(r=>r.lang===lang));
      stats.groups[group]=byLanguage;
    }
  }
  const compare=(a,b)=>{
    const from=new Map(a.map(r=>[r.id,r]));
    const pairs=b.map(r=>[from.get(r.id),r]);
    assert.ok(pairs.every(([x,y])=>x&&x.id===y.id));
    const valid=pairs.filter(([x,y])=>x.verdict&&y.verdict);
    return {n:pairs.length,bothValid:valid.length,
      changed:valid.filter(([x,y])=>fired(x)!==fired(y)).length};
  };
  assert.deepEqual(options.paired.map(r=>r.id),options.eight.map(r=>r.id));
  out.batchEffect=compare(options.paired,options.eight);
  const old=truth.flatMap(r=>r.reports.map(p=>({id:r.language+'/'+p.code,verdict:p.verdict})));
  out.runtimeEffect=compare(options.paired,old);
  assert.equal(old.length,124);
  return out;
}
function evaluate(data){
  const summary=report(data);
  assert.equal(data.probe.length,8);
  summary.probe=[];
  for(const [i,r] of data.probe.entries()){
    const id=['lmstudio','chat','responses','messages'][Math.floor(i/2)];
    assert.deepEqual([r.id,r.language,r.model,r.structured,r.found],[id,i%2?'en':'ru',name,true,true]);
    if(r.error)assert.equal(r.verdicts,undefined);
    else assert.ok(r.verdicts.length===2&&r.verdicts.every(valid));
    summary.probe.push([id,r.language,r.error||r.verdicts.join('/')]);
  }
  assert.deepEqual(data.ui.map(r=>r.lang),['ru','en']);
  for(const result of data.ui){
    assert.equal(result.model,name);
    assert.equal(result.displayed,2);
    assert.ok(result.verdicts.length===2&&result.verdicts.every(a=>a.length===2&&a.every(valid)));
    assert.match(result.sample,/^(Ответ получен|Got a reply)/);
  }
  return summary;
}
if(require.main===module){
  const collect=process.argv.includes('--extract');
  const data=collect?{measurements:lines(rdir+'independent/measurements.jsonl'),
    probe:lines(rdir+'probe-llama.jsonl'),ui:JSON.parse(read(rdir+'independent/ui.json'))}:JSON.parse(read(ledger));
  const summary=evaluate(data);
  if(collect)fs.writeFileSync(ledger,JSON.stringify(data)+'\n',{flag:'wx'});
  console.log(JSON.stringify(summary));
}
module.exports={report,evaluate};
