const fs=require('node:fs');
const assert=require('node:assert/strict');
const {data,tokens,edit}=require('./fleurs-score.cjs');
const read=file=>fs.readFileSync('target/corpus/'+file,'utf8');
for(const line of read(process.argv[2]||'conditions.time').trim().split('\n')){
  const item=JSON.parse(line);
  const rows=JSON.parse(read(item.id.slice(0,2)+'-test.json'));
  const used=new Set(),ref=[];
  for(const row of rows){
    if(used.has(row.id))continue;
    used.add(row.id);
    if(used.size<=(item.skip||0))continue;
    ref.push(...tokens(row.text));
    if(used.size===item.clips+(item.skip||0))break;
  }
  const audio=data(item.id);
  assert.ok(Math.abs(item.duration-audio.duration)<.01);
  for(const [name,stream] of [['written',audio.formatted],['raw',audio.words]]){
    assert.ok(stream.length);
    const errors=edit(ref,stream.flatMap(w=>tokens(w.word)));
    item[name]={words:ref.length,errors,wer:+(100*errors/ref.length).toFixed(2)};
  }
  console.log(JSON.stringify(item));
}
