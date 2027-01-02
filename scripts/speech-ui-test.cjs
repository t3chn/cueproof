// Shared journeys run against Desktop unless explicitly invoked with --web.
const assert=require('node:assert/strict');
const web=process.argv[2]==='--web';
const {session}=web?require('../web/tests/session.cjs'):require('./desktop-test.cjs');

function recognition(p){
  if(web){
    assert.equal(new URL(p.url()).protocol,'file:');
    return {
      scans:()=>p.evaluate(()=>window.runs.length),
      async assertNewScans(since){
        const runs=await p.evaluate(n=>window.runs.slice(n).map(r=>[r.windows,r.ms,r.error]),since);
        assert.ok(runs.length>0,'Expected a fresh local recognition');
        for(const [windows,ms,error] of runs){
          assert.ok(windows>0&&ms>0);
          assert.equal(error,undefined);
        }
      }
    };
  }
  // The decoder worker exits as soon as it hands its transcript to the UI.
  // After that Chromium may discard its response body, even on a live page.
  const endpoint=new URL('/listen',p.url()).href;
  const scans=[];
  const completed=new Set();
  p.on('request',request=>{
    if(request.url()===endpoint)scans.push(request);
  });
  p.on('response',response=>{
    if(response.url()===endpoint&&response.status()===200)completed.add(response.request());
  });
  function assertNewScans(since){
    assert.ok(scans.length>since,'Expected a new recognition request');
    for(const scan of scans.slice(since)){
      assert.equal(scan.method(),'POST');
      assert.ok(completed.has(scan),'Recognition request did not return HTTP 200');
    }
  }
  return {scans:()=>scans.length,assertNewScans};
}
async function assertActions(p,actions){
  if(web){
    assert.equal(await p.locator('#usage,#usagePayload').count(),0);
    return;
  }
  await p.click('#usage');
  const summary=JSON.parse(await p.textContent('#usagePayload'));
  assert.deepEqual(summary.actions,actions);
  assert.equal(summary.source,'unknown');
  await p.click('#usageCancel');
}
module.exports={session,recognition,assertActions};
