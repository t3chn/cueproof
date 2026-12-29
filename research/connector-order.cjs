// Does a reply to the same text depend on where it appears in a request?
// Freeze the same groups and language. Send one item at a time, then swap
// each two-item group exactly once. Let singletons serve as repeated controls.
const assert=require('node:assert/strict'),fs=require('node:fs');
const {plan,run}=require('./connector-compare.cjs');
const variant=process.env.VARIANT||'independent';
assert.match(variant,/^[a-z0-9-]+$/);
const root='target/connectors/'+variant+'/';
const follow=require('./2026-12-28-contribution-listening.json');
const fresh=require('./2026-12-28-text-listening.json');
const ledger='research/2026-12-28-order.json';
function schedule(withText){
  const groups=plan(withText).filter(x=>x.mode==='follow'||x.mode==='paired'&&/^(film|holdout)-/.test(x.code));
  const singles=groups.flatMap(g=>g.subset.map(x=>({...g,subset:[x],mode:'individual'})));
  const reverse=groups.filter(g=>g.subset.length===2)
    .map(g=>({...g,subset:g.subset.slice().reverse(),mode:'reverse'}));
  assert.equal(singles.length,234);
  assert.equal(reverse.length,115);
  return singles.concat(reverse);
}
function index(records,mode){
  const map=new Map();
  for(const row of records.filter(x=>mode.includes(x.mode))){
    for(const [i,id]of row.ids.entries()){
      assert.ok(!map.has(id));
      const [code,n]=id.split('/');
      const set=code==='follow'?follow:fresh[code];
      const tag=set?.ratings.replace(/\s/g,'')[Number(n)-1];
      map.set(id,{tag,group:code==='follow'?'follow':'fresh',decision:row.verdicts?.[i],slot:i});
    }
  }
  return map;
}
function count(a,b){
  const changes=[],available=[];
  let first=0,second=0;
  for(const [id,x]of b){
    const y=a.get(id);
    assert.ok(y?.tag&&x.tag===y.tag);
    if(!x.decision||!y.decision)continue;
    const flag=x.decision==='check',old=y.decision==='check';
    available.push(id);
    if(flag!==old)changes.push(id);
    if(old)y.slot?second++:first++;
  }
  return {n:b.size,valid:available.length,changed:changes.length,baseFirst:first,baseSecond:second};
}
function score(data,base){
  const expected=schedule(false);
  const rows=data.measurements;
  assert.equal(rows.length,expected.length);
  const valid=v=>['check','match','asr','uncertain'].includes(v);
  for(const [index,r]of rows.entries()){
    const {mode,code,subset}=expected[index];
    assert.equal(r.mode,mode);
    assert.equal(r.code,code);
    assert.deepEqual(r.ids,subset.map(x=>x.id));
    assert.ok(Number.isInteger(r.ms)&&r.ms>=0);
    if(r.error){
      assert.ok(['format','large','unsupported'].includes(r.error)&&!r.verdicts);
    }else{
      assert.equal(r.ids.length,r.verdicts.length);
      assert.ok(r.verdicts.every(valid));
    }
  }
  const old=index(base.measurements,['paired','follow']);
  const singles=index(rows,['individual']),reverse=index(rows,['reverse']);
  const summary={};
  for(const [mode,map]of Object.entries({individual:singles,reverse})){
    const requests=rows.filter(r=>r.mode===mode);
    const result=summary[mode]={comparison:count(old,map),requests:requests.length,
      ms:requests.reduce((s,r)=>s+r.ms,0),errors:requests.filter(r=>r.error).length};
    if(mode==='individual'){
      for(const group of ['fresh','follow']){
        const selected=[...map.values()].filter(r=>r.group===group);
        const tally={};
        for(const key of 'ADENU'){
          const s=selected.filter(r=>r.tag===key);
          tally[key]={n:s.length,valid:s.filter(r=>r.decision).length,check:s.filter(r=>r.decision==='check').length};
        }
        result[group]=tally;
      }
    }
  }
  summary.examples=[40,53,61].map(i=>{
    const key='follow/'+i;
    return [key,...[old,singles,reverse].map(m=>m.has(key)?m.get(key).decision||'rejected':'singleton')];
  });
  assert.deepEqual(data.ui.map(r=>r.lang),['ru','en']);
  summary.demo=data.ui.map((r,i)=>{
    assert.equal(r.displayed,2);
    assert.equal(r.model,base.ui[i].model);
    assert.ok(valid(r.individual));
    assert.ok(r.verdicts.length===2&&r.verdicts.every(v=>v.length===2&&v.every(valid)));
    return [r.lang,r.verdicts[1][1],r.individual];
  });
  return summary;
}
if(require.main===module){
  if(process.argv.includes('--run')){
    run(schedule(true),root+'order.jsonl').catch(e=>{console.error(e.message.slice(0,150));process.exitCode=1});
  }else{
    const extract=process.argv.includes('--extract');
    const read=file=>fs.readFileSync(file,'utf8');
    const data=extract?{measurements:read(root+'order.jsonl').trim().split('\n').map(l=>JSON.parse(l)),
      ui:JSON.parse(read(root+'single-ui.json'))}:JSON.parse(read(ledger));
    const summary=score(data,require('./2026-12-28-llama.json'));
    if(extract)fs.writeFileSync(ledger,JSON.stringify(data)+'\n',{flag:'wx'});
    console.log(JSON.stringify(summary));
  }
}
module.exports={score,schedule};
