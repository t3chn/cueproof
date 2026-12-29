// Diagnose actual missing speech by signal level, without using caption
// timestamps or reference words as inputs to either recognizer.
const fs=require('node:fs');
const {data,tokens,edit}=require('./fleurs-score.cjs');
const folder='target/corpus/';
function summarize(id){
  const source=id.split('-').slice(0,2).join('-');
  const rows=JSON.parse(fs.readFileSync(folder+source+'.json'));
  const file=fs.openSync(folder+source+'.pcm','r');
  const asr=data(id).formatted;
  const sets={};
  let pos=0;
  for(const r of rows){
    const n=Math.round((r.finish-r.begin)*16000);
    const bytes=Buffer.alloc(n*2);
    if(fs.readSync(file,bytes,0,n*2,Math.round(32000*r.begin))!==bytes.length)throw Error('short read');
    let power=0;
    for(let i=0;i<n;i++)power+=bytes.readInt16LE(i*2)**2;
    const db=10*Math.log10(power/n/32768**2);
    const key=db < -50?'belowMinus50':'atOrAboveMinus50';
    const out=sets[key]??={clips:0,words:0,errors:0,short:0,empty:0,identical:0};
    const expected=tokens(r.text),hyp=[];
    while(pos<asr.length&&(asr[pos].start+asr[pos].end)*.5<r.finish+.2){
      hyp.push(...tokens(asr[pos++].word));
    }
    const error=edit(expected,hyp);
    out.clips++;
    out.words+=expected.length;
    out.errors+=error;
    if(error===0)out.identical++;
    if(!hyp.length)out.empty++;
    if(hyp.length*2<expected.length)out.short++;
  }
  fs.closeSync(file);
  for(const o of Object.values(sets))o.wer=+(100*o.errors/o.words).toFixed(2);
  return {id,sets};
}
for(const id of process.argv.slice(2))console.log(JSON.stringify(summarize(id)));
