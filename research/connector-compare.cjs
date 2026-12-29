// Exercise the same local Chat Completions endpoint with different batch sizes.
// Inputs are public speech corpus samples. Store only ordinals, verdicts and latency.
const assert=require('node:assert/strict'),fs=require('node:fs');
const {spawn}=require('node:child_process'),{once}=require('node:events');
const {controlled,passages}=require('./connector-eval.cjs');
const {sha}=require('./text-ranker.cjs');
const blind=require('./2026-12-28-text-listening.json');
const old=require('./2026-12-28-holdout-listening.json');
const name='cue-test-17-chat:latest';
const root='target/connectors/';
const label=process.env.VARIANT||'independent';
assert.match(label,/^[a-z0-9-]+$/);
const file=root+label+'/measurements.jsonl';
const modes=[['paired',true,2],['eight',true,8],['plain',false,2],['follow',true,2]];
function sample(withText){
  const sets=[];
  for(const lang of ['en','ru']){
    const code='control-'+lang;
    const rows=controlled[lang].map(([important,subtitle,heard],i)=>({id:lang+'/control-'+(i+1),
      tag:important?'D':'N',subtitle,heard}));
    sets.push({code,lang,rows});
    const ratings=old[lang].replace(/\s/g,'');
    const hold=[];
    for(const [i,tag] of [...ratings].entries()){
      if('AND'.includes(tag))hold.push({id:lang+'/hold-'+(i+1),tag});
    }
    if(withText){
      process.env.SAMPLE='1';
      const checks=passages(lang);
      assert.equal(hold.length,checks.length);
      for(const [i,r] of checks.entries()){
        assert.equal(hold[i].id,lang+'/'+r.code);
        assert.equal(hold[i].tag==='D',r.significant);
        Object.assign(hold[i],{subtitle:r.subtitle,heard:r.heard});
      }
    }
    sets.push({code:'hold-'+lang,lang,rows:hold});
  }
  for(const code of ['film-en','holdout-en','holdout-ru']){
    const lang=code.slice(-2);
    const tags=blind[code].ratings.replace(/\s/g,'');
    const rows=[...tags].map((tag,i)=>({id:code+'/'+(i+1),tag}));
    if(withText){
      const input=fs.readFileSync(root+code+'-blind.json');
      assert.equal(sha(input),blind[code].digest);
      const cases=JSON.parse(input);
      assert.equal(cases.length,rows.length);
      for(const [i,{text,heard,n}]of cases.entries()){
        assert.equal(n,i+1);
        Object.assign(rows[i],{subtitle:text,heard});
      }
    }
    sets.push({lang,code,rows});
  }
  assert.equal(sets.reduce((a,b)=>a+b.rows.length,0),268);
  return sets;
}
function followup(withText){
  const reference=require('./2026-12-28-contribution-listening.json');
  const tags=reference.ratings.replace(/\s/g,'');
  assert.equal(tags.length,90);
  assert.equal(sha(JSON.stringify(reference.items)),reference.meta.order);
  let payload;
  if(withText){
    const input=fs.readFileSync(root+'contribution-blind.json');
    assert.equal(sha(input),reference.meta.digest);
    payload=JSON.parse(input);
  }
  const rows=reference.items.map(({name,kind},i)=>{
    const item={id:'follow/'+(i+1),tag:tags[i],lang:name.split('-')[1],kind};
    if(withText){
      assert.equal(payload[i].n,i+1);
      assert.equal(payload[i].name,name);
      Object.assign(item,{subtitle:payload[i].text,heard:payload[i].heard});
    }
    return item;
  });
  return ['en','ru'].map(lang=>({code:'follow-'+lang,lang,rows:rows.filter(r=>r.lang===lang)}));
}
function plan(withText){
  const sets=sample(withText),all=[];
  for(const [mode,structured,size] of modes){
    for(const {lang,code,rows} of mode==='follow'?followup(withText):sets){
      if(mode==='plain'&&!code.startsWith('control-'))continue;
      for(let i=0;i<rows.length;i+=size){
        all.push({mode,structured,lang,code,subset:rows.slice(i,i+size)});
      }
    }
  }
  return all;
}
async function run(work=plan(true),destination=file){
  const port=Number(process.env.LOCAL_PORT);
  assert.ok(Number.isInteger(port)&&port>=1024&&port<65536);
  assert.equal(process.env.LOCAL_MODEL,name);
  const base='http://127.0.0.1:'+port+'/v1';
  const connection={provider:'custom',base,auth:'none',wire:'chat'};
  const exe=process.argv[2];
  assert.ok(exe);
  assert.ok(!fs.existsSync(destination),'Use an empty test directory');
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
        body:JSON.stringify(datum),redirect:'error',signal:AbortSignal.timeout(160000)});
      return res.json();
    };
    const list=await request('models',connection);
    assert.ok(list.models?.some(r=>r.id===name));
    let processed=0,errors=0;
    const fd=fs.openSync(destination,'wx');
    try{
      for(const {mode,structured,lang,code,subset} of work){
        const items=subset.map(({subtitle,heard},i)=>({id:i+1,subtitle,heard}));
        assert.ok(items.length<=8&&items.reduce((n,r)=>n+Buffer.byteLength(r.subtitle+r.heard),0)<=16000);
        const start=performance.now();
        const result=await request('review',{model:name,connection:{...connection,structured},
          items,language:lang,answer:lang});
        const ms=Math.round(performance.now()-start);
        const out={mode,code,ids:subset.map(r=>r.id),ms};
        if(result.error){
          errors++;
          assert.ok(['format','unsupported','large'].includes(result.error),result.error);
          out.error=result.error;
        }else{
          assert.equal(result.reviews.length,items.length);
          out.verdicts=result.reviews.map((r,i)=>{
            assert.equal(r.id,i+1);
            assert.ok(['check','match','uncertain','asr'].includes(r.verdict));
            return r.verdict;
          });
        }
        fs.writeSync(fd,JSON.stringify(out)+'\n');
        ++processed;
        if(processed%12===0||processed===work.length)console.log(mode,processed,'/',work.length,errors,'rejected batches');
      }
    }finally{fs.closeSync(fd)}
  }finally{
    watch?.abort();
    if(app.exitCode===null)app.kill('SIGTERM');
  }
}
if(require.main===module)run().catch(err=>{console.error(err.message.slice(0,160));process.exitCode=1});
module.exports={plan,modes,name,run};
