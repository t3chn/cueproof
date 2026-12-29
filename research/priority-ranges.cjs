// Check only the faster predecessor search, independent of new boundary rules.
// Run with the previous local GUI directory as argv[2].
const fs=require('node:fs'),assert=require('node:assert/strict');
const {inputs}=require('./priority-score.cjs');
const current=fs.readFileSync('gui/alignment.js','utf8');
const reference=fs.readFileSync(process.argv[2]+'/alignment.js','utf8');
function split(s){
  const first=s.indexOf('function matchRanges(');
  const end=s.indexOf('  for(let n=before(heard.length)',first);
  assert.ok(first>0&&end>first);
  return [s.slice(0,first),s.slice(first,end),s.slice(end)];
}
const [start,search,end]=split(current),prior=split(reference)[1];
assert.notEqual(prior,search);
const load=body=>new Function(start+body+end+'\nreturn {matchRanges,inspectSpeech}')();
const a=load(prior),b=load(search);
let state=1903893;
function random(n){state=(Math.imul(state,1664525)+1013904223)>>>0;return state%n}
const iterations=6000;
for(let iter=0;iter<iterations;iter++){
  const pool=Array.from({length:1+random(6)},(_,i)=>String.fromCharCode(i+97));
  const size=1+random(9),cues=[],lines=[],heard=[];
  let at=random(400);
  for(let i=0;i<size;i++){
    at+=random(6)*200;
    cues.push({start:at,end:at+random(13)*200+200});
    lines.push(Array.from({length:random(10)},()=>pool[random(pool.length)]));
  }
  at=0;
  for(let i=0,n=random(46);i<n;i++){
    at+=random(3)*200;
    heard.push({key:pool[random(pool.length)],start:at,end:at+random(3)*200+100});
  }
  const off=(random(10)-5)*300;
  assert.deepEqual(b.matchRanges(cues,lines,heard,off),a.matchRanges(cues,lines,heard,off),'iteration '+iter);
}
const recordings={};
for(const id of ['ru-test','en-test','ru-eval','en-eval','film']){
  const {cues,speech}=inputs(id);
  assert.deepEqual(a.inspectSpeech(cues,speech,500,20),b.inspectSpeech(cues,speech,500,20),id);
  recordings[id]=cues.length;
}
console.log(JSON.stringify({iterations,recordings}));
