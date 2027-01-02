// Deterministic tests of the actual queue and ownership transfers, without
// allocating a model. Numeric and end-to-end tests exercise real workers.
const fs=require('node:fs');
const assert=require('node:assert/strict');
const factory=new Function('Worker','navigator','window','cueBundle','setTimeout','clearTimeout','matchMedia',
    fs.readFileSync('web/pool.js','utf8')+'\nreturn modelPool("local")');
const tick=()=>new Promise(done=>setImmediate(done));
function testPool(memory=16,cores=10){
  const state={workers:[],reads:{},timers:new Map(),posts:[],paused:false};
  const env={addEventListener:(event,handler)=>state[event]=handler};
  const bundle={async bytes(key){
    state.reads[key]=(state.reads[key]||0)+1;
    if(state.wait)await state.wait;
    return Uint8Array.of(1,2,3,4).buffer;
  }};
  class Mock{
    constructor(){state.workers.push(this)}
    terminate(){this.closed=true}
    postMessage(job,transfer){
      assert.ok(!this.closed,'message after terminate');
      const {init,samples}=structuredClone(job,{transfer});
      assert.equal(job.samples.byteLength,0);
      state.posts.push({kernel:init?.kernel,sample:samples[0]});
      if(state.paused)return;
      queueMicrotask(()=>{
        if(init){
          const buffers=['ortBinary','prep','graph','giga'].map(k=>init[k]);
          for(const b of buffers)assert.equal(b.byteLength,4);
          if(state.fail===this)return this.onmessage?.({data:{error:'pack'}});
          this.onmessage?.({data:structuredClone({...init,ready:true,kernel:'narrow'},{transfer:buffers})});
        }
        this.onmessage?.({data:{raw:samples,formatted:samples.slice()}});
      });
    }
  }
  const timer=(fn,ms)=>{state.timers.set(fn,ms);return fn};
  state.advance=ms=>{
    for(const [action,t] of state.timers)if(t<=ms){state.timers.delete(action);action()}
  };
  state.active=()=>state.workers.filter(w=>!w.closed).length;
  const pool=factory(Mock,{deviceMemory:memory,hardwareConcurrency:cores},env,bundle,timer,
    fn=>state.timers.delete(fn),()=>({matches:true}));
  state.post=(i,x=i)=>pool.score(i,Float32Array.of(x),new AbortController().signal);
  return Object.assign(state,pool);
}

async function run(){
  const pool=testPool();
  const n=pool.begin();
  assert.ok(n>=3&&n<=8);
  const jobs=Array.from({length:n},(_,i)=>pool.post(i));
  assert.deepEqual((await Promise.all(jobs)).map(x=>x.raw[0]),jobs.map((_,i)=>i));
  assert.deepEqual(pool.reads,{ort:1,prep:1,graph:1,giga:1});
  assert.equal(pool.posts[0].kernel,undefined);
  assert.ok(pool.posts.slice(1).every(p=>p.kernel==='narrow'));
  pool.end();
  pool.begin();
  pool.advance(90000);
  assert.equal(pool.active(),n);
  await Promise.all([pool.post(0,41),pool.post(0,42)]);
  assert.deepEqual(pool.posts.slice(-2).map(p=>p.sample),[41,42]);
  pool.end();
  pool.advance(10000);
  assert.equal(pool.active(),1);
  pool.advance(90000);
  assert.equal(pool.active(),0);
  assert.equal(testPool(2,1).begin(),1);
  assert.equal(testPool(16,4).begin(),4);
  assert.equal(testPool(8,4).begin(),3);
  assert.equal(testPool(undefined,1).begin(),1);
  assert.ok(testPool(0,8).begin()<=2);
  const small=testPool(4,8);
  assert.ok(small.begin()<=2);
  await small.post(0);
  small.end();
  small.pagehide();
  assert.equal(small.active(),0);
  for(const phase of ['bytes','request']){
    const pending=testPool();
    let resume;
    if(phase==='bytes')pending.wait=new Promise(done=>resume=done);
    else pending.paused=true;
    const w=pending.begin();
    const done=Promise.allSettled([pending.post(0),pending.post(0),pending.post(1)]);
    await tick();
    pending.pagehide();
    resume?.();
    const results=await done;
    assert.ok(results.every(r=>r.status==='rejected'&&r.reason.message==='cancelled'));
    assert.equal(pending.active(),0);
    assert.equal(pending.begin(),w);
    pending.paused=false;
    assert.equal((await pending.post(0,123)).raw[0],123);
    pending.end(true);
    assert.equal(pending.active(),0);
  }
  const failed=testPool();
  await failed.post(0);
  const job=failed.post(1);
  failed.fail=failed.workers[1];
  await assert.rejects(job,/pack/);
  assert.equal(failed.begin(),1);
  await assert.rejects(failed.post(1),/slot/);
  assert.equal((await failed.post(0,7)).raw[0],7);
  failed.end(true);
  assert.equal(failed.active(),0);
  console.log('QA RELAY',n,'workers, one inflate, reuse, trim, queued cancellation, restart and retry passed');
}

const watchdog=setTimeout(()=>{throw Error('Stalled worker queue')},5000);
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>clearTimeout(watchdog));
