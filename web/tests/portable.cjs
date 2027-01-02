// Run the same document and real editor journeys on a new host. No download,
// rebuild or server. The independent expected SHA must come from the test plan.
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {spawnSync}=require('node:child_process');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..');
const fixture=path.join(root,'desktop/tests/fixtures');
const json=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
async function digest(file){
  const hash=createHash('sha256');
  for await(const block of fs.createReadStream(file))hash.update(block);
  return hash.digest('hex');
}
async function inputs(){
  const hashes={};
  for(const name of ['ru.webm','en.webm','silent.mp4','inside.srt']){
    hashes[name]=await digest(path.join(fixture,name));
  }
  return hashes;
}
async function main(){
  const [source,expected,family='chrome',reference,...extra]=process.argv.slice(2);
  assert.ok(source&&/^[a-f0-9]{64}$/.test(expected)&&!extra.length,
    'Usage: node web/tests/portable.cjs HTML SHA256 [chrome|edge|firefox|webkit] [baseline.json]');
  assert.ok(['chrome','edge','firefox','webkit'].includes(family));
  const html=path.resolve(source);
  assert.equal(await digest(html),expected,'Wrong HTML. Stopped before opening a browser.');
  const baseline=reference?json(reference):null;
  const before=await inputs();
  if(reference){
    assert.ok(baseline?.passed===true&&baseline.schema===1,'Expected a completed baseline');
    assert.equal(baseline.sha256,expected);
    assert.deepEqual(baseline.inputs,before);
  }
  const parent=path.join(root,'target/web-qa');
  fs.mkdirSync(parent,{recursive:true});
  const out=fs.mkdtempSync(path.join(parent,'portable-'+process.platform+'-'+family+'-'));
  console.log('Results',path.relative(root,out));
  const env={...process.env,CUEPROOF_WEB:html,CUEPROOF_QA_DIR:out,FAMILY:family};
  const report={schema:1,sha256:expected,os:process.platform,arch:process.arch,
    family,inputs:before,tests:{},exports:{},passed:false};
  const save=()=>fs.writeFileSync(path.join(out,'portable.json'),JSON.stringify(report,null,2)+'\n');
  save();
  for(const test of ['release','walkthrough','safety']){
    const cmd=test==='safety'?['web/tests/safety.cjs']:['desktop/tests/'+test+'.cjs','--web'];
    const run=spawnSync(process.execPath,cmd,{env,cwd:root,stdio:'inherit'});
    if(run.error)throw run.error;
    assert.equal(run.status,0,test+' failed');
    const r=json(path.join(out,test+'.json'));
    assert.equal(r.family,family);
    assert.ok(r.success&&r.env.offline&&r.env.protocol==='file:'&&r.env.ready>0);
    assert.ok(!r.errors.length&&!r.http.length&&!r.blocked.length);
    const scans=r.jobs.filter(j=>j.windows>0&&j.words?.length>0);
    const minimum={release:4,walkthrough:2,safety:1};
    assert.ok(scans.length>=minimum[test],test+' did not recognize all examples');
    report.tests[test]={version:r.browser,readyMs:Math.round(r.env.ready),completed:scans.length};
    save();
  }
  for(const name of ['ru-created','ru-returned','en-created','en-returned','text-only',
                     'ru-demo-fixed','en-demo-fixed','after-cancel']){
    const file=(name.endsWith('-demo-fixed')?family+'-':'')+name+'.srt';
    report.exports[name]=await digest(path.join(out,file));
  }
  save();
  assert.equal(report.exports['ru-created'],report.exports['after-cancel']);
  assert.equal(await digest(html),expected);
  assert.deepEqual(await inputs(),before);
  if(baseline)assert.deepEqual(report.exports,baseline.exports,'SRT bytes differ from baseline');
  report.compared=Boolean(baseline);
  report.passed=true;
  save();
  console.log('Passed',report.os,report.arch,family,'8 exports',baseline?'matched baseline':'without baseline');
}
main().catch(error=>{console.error(error);process.exitCode=1});
