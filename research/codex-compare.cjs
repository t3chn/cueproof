// Reuse only the pinned public examples. No files, labels or identifiers go to the model.
// A paid API key, alternate endpoint or automatic retry is never used.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {spawn}=require('node:child_process'),{once}=require('node:events');
const {sha}=require('./text-ranker.cjs');
const {plan}=require('./connector-compare.cjs');
const model='gpt-6.2-sol',connection={provider:'codex'};
const choices=['check','match','uncertain','asr'];
function batches(run,text=true){
  if(run==='film'||run==='doubts'){
    const film=require('./codex-film.cjs').film(text);
    if(run==='film')return film;
    const queue=film.flatMap(b=>b.subset).filter(f=>f.important&&f.local==='uncertain');
    assert.equal(queue.length,47);
    const out=[];
    for(let i=0;i<queue.length;i+=8){
      out.push({lang:'en',mode:'track',code:'doubts',subset:queue.slice(i,i+8)});
    }
    return out;
  }
  const parts=plan(text).filter(x=>['eight','follow'].includes(x.mode));
  assert.equal(parts.length,82);
  if(run==='sample')return parts;
  assert.equal(run,'smoke');
  return [{...parts[0],subset:parts[0].subset.slice(0,2)}];
}
function pairs({subset}){
  const items=subset.map(({subtitle,heard,alternative},i)=>({id:i+1,subtitle,heard,alternative}));
  assert.ok(items.length<=8&&items.reduce((n,r)=>n+Buffer.byteLength(r.subtitle+r.heard+(r.alternative||'')),0)<=16000);
  return items;
}
function header(b){
  return {model,mode:b.mode,code:b.code,ids:b.subset.map(r=>r.id),digest:sha(JSON.stringify(pairs(b)))};
}
function verify(row,b){
  const {verdicts,ms,...key}=row;
  assert.deepEqual(key,header(b));
  assert.equal(verdicts.length,b.subset.length);
  assert.ok(verdicts.every(v=>choices.includes(v)));
  assert.ok(Number.isSafeInteger(ms)&&ms>0);
}
async function run(exe,label,limit,consent){
  assert.equal(consent,'--public-examples-via-chatgpt','Explicit consent is required for a live run');
  assert.ok(exe&&['smoke','sample','film','doubts'].includes(label));
  assert.ok(Number.isSafeInteger(limit)&&limit>0);
  const work=batches(label);
  const pinned=require('./2026-12-29-codex.json').runs;
  if(label==='smoke'){
    const first=batches('sample')[0];
    verify(pinned.sample.results[0],first);
    assert.deepEqual(work,[{...first,subset:first.subset.slice(0,2)}]);
  }else{
    const baseline=pinned[label].results;
    assert.equal(work.length,baseline.length);
    work.forEach((group,i)=>verify(baseline[i],group));
  }
  const dir='target/focus/bench';
  fs.mkdirSync(dir,{recursive:true});
  const file=dir+'/codex-'+label+'.jsonl';
  const done=fs.existsSync(file)?fs.readFileSync(file,'utf8').trim().split('\n').filter(Boolean).map(row=>JSON.parse(row)):[];
  done.forEach((row,i)=>verify(row,work[i]));
  const last=Math.min(work.length,limit);
  if(done.length>=last)return;
  const app=spawn(exe,['--listen'],{stdio:['ignore','pipe','ignore']});
  let watch;
  try{
    const [buf]=await once(app.stdout,'data',{signal:AbortSignal.timeout(20000)});
    const {origin,hash,hostname}=new URL(buf.toString().trim());
    assert.equal(hostname,'127.0.0.1');
    assert.equal(hash.length,65);
    watch=await require('./model-session.cjs').watch(origin,hash);
    const request=async(route,datum)=>{
      const res=await fetch(origin+'/connectors/'+route,{method:'POST',
        headers:{Origin:origin,'Content-Type':'application/json','X-Cueproof':hash.slice(1)},
        body:JSON.stringify(datum),redirect:'error',signal:AbortSignal.timeout(180000)});
      const result=await res.json();
      if(result.error){
        console.error('Rejected request',route,/^[A-Za-z]{1,30}$/.test(result.error)?result.error:'other');
        throw new Error('Connector rejected request');
      }
      assert.ok(res.ok);
      return result;
    };
    const t=performance.now(),list=await request('models',connection);
    console.log('Catalog',list.models?.length??0,Math.round(performance.now()-t),'ms');
    assert.ok(list.models?.some(r=>r.id===model));
    const fd=fs.openSync(file,'ax',0o600);
    try{
      for(let i=done.length;i<last;i++){
        const b=work[i],items=pairs(b);
        const start=performance.now();
        const result=await request('review',{model,connection,items,language:b.lang,answer:b.lang});
        const ms=Math.round(performance.now()-start);
        const verdicts=result.reviews.map((r,j)=>{
          assert.equal(r.id,j+1);
          return r.verdict;
        });
        const row={...header(b),ms,verdicts};
        verify(row,b);
        fs.writeSync(fd,JSON.stringify(row)+'\n');
        fs.fsyncSync(fd);
        console.log(i+1,'/',last,b.code,ms+'ms',verdicts.join(','));
      }
    }finally{fs.closeSync(fd)}
  }finally{
    watch?.abort();
    if(app.exitCode===null)app.kill('SIGTERM');
  }
}
if(require.main===module)run(process.argv[2],process.argv[3],Number(process.argv[4]),process.argv[5]).catch(err=>{
  console.error('Stopped',err.name,err.code??'',err.stack?.match(/codex-compare.cjs:(\d+)/)?.[1]??'');
  process.exitCode=1;
});
module.exports={batches,pairs,verify,model};
