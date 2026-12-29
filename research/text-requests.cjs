// Count requests only. Use the exact same UI grouping function. No external I/O.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {api,rows,corpus,entry}=require('./text-ranker.cjs');
const weights=entry().en;
const source=fs.readFileSync('gui/connectors.js','utf8');
const {groupTextReviews,reviewLine}=new Function(source+'\nreturn {groupTextReviews,reviewLine}')();
const rust=fs.readFileSync('desktop/src/connectors/review.rs','utf8');
assert.ok(rust.includes('pub const BATCH: usize = 8;'));
assert.ok(rust.includes('pub const MAX_TEXT: usize = 16000;'));
const {cues,speech}=corpus('en','film');
const all=rows(cues,speech);
const primary=all.filter(api.prioritySpeech);
const extra=all.filter(f=>!api.prioritySpeech(f)&&api.classifyText(f,'en',weights).verdict==='check');
assert.deepEqual([all.length,primary.length,extra.length],[1631,337,45]);
const size=row=>{
  const {subtitle,heard,alternative=''}=reviewLine(row,1);
  return Buffer.byteLength(subtitle+heard+alternative);
};
function count(list){
  const plan={rows:list.length,readingBytes:list.reduce((n,f)=>n+size(f),0)};
  for(const limit of [2,8]){
    const batches=groupTextReviews(list,limit,16000);
    assert.ok(batches.every(g=>g.length>0&&g.length<=limit&&g.reduce((n,f)=>n+size(f),0)<=16000));
    assert.ok(batches.flat().every((f,i)=>list[i]===f)&&batches.flat().length===list.length);
    plan[limit]=batches.length;
  }
  return plan;
}
console.log(JSON.stringify({all:count(all),primary:count(primary),extra:count(extra)}));
