// Keep a session live exactly as the desktop tab does during long local runs.
const assert=require('node:assert/strict');
async function watch(origin,hash){
  assert.equal(new URL(origin).hostname,'127.0.0.1');
  const session=new AbortController();
  const response=await fetch(origin+'/watch',{method:'POST',redirect:'error',signal:session.signal,
    headers:{Origin:origin,'X-Cueproof':hash.slice(1)}});
  assert.ok(response.ok);
  const reader=response.body.getReader();
  assert.ok(!(await reader.read()).done);
  (async()=>{
    try{while(!(await reader.read()).done){}}
    catch(e){if(!session.signal.aborted)process.exitCode=1}
  })();
  return session;
}
module.exports={watch};
