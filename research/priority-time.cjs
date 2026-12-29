// Paired, offline timing on the same ASR. Alternate execution order after warm-up.
// Usage: node research/priority-time.cjs OLD_GUI NEW_GUI CAPTURED_SPEECH_JSON
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const [oldPath,newPath,transcript]=process.argv.slice(2);
const read=p=>fs.readFileSync(p,'utf8');
const load=path=>new Function(read(path+'/alignment.js')+'\nreturn {inspectSpeech,readCues}')();
const versions=[load(oldPath),load(newPath)];
const speech=JSON.parse(read(transcript)),srt=read('target/triage/clean-voices.srt');
const captions=versions.map(v=>v.readCues(srt));
assert.deepEqual(captions[0],captions[1]);
const hash=x=>createHash('sha256').update(x).digest('hex');
const wordHash=()=>hash(JSON.stringify([speech.words,speech.formatted]));
const original=wordHash();
const results=[[],[]];
const median=a=>{const s=a.slice().sort((a,b)=>a-b);return (s[s.length/2]+s[s.length/2-1])/2};
let expected;
const findings=[];
for(let i=-4;i<16;i++){
  for(const index of i%2?[1,0]:[0,1]){
    const start=performance.now();
    const r=versions[index].inspectSpeech(captions[index],speech,500,20);
    const elapsed=Math.round(performance.now()-start);
    if(i>=0)results[index].push(elapsed);
    const summary=[r.matched,r.globalShift,r.consistent];
    findings[index]??=r.findings.length;
    assert.equal(r.findings.length,findings[index]);
    expected??=summary;
    assert.deepEqual(summary,expected);
  }
}
assert.equal(wordHash(),original);
const report={node:process.version,words:original,cues:captions[0].length,rounds:16,alternating:true,
  matched:expected[0],shift:expected[1],anchors:expected[2],findings,
  source: [oldPath,newPath].map(p=>hash(read(p+'/alignment.js'))),
  beforeMs:results[0],afterMs:results[1],mediansMs:results.map(median)};
console.log(JSON.stringify(report,null,2));
