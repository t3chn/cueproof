// Compare subtitle findings against untouched captions and planted mistakes.
// Never count an existing warning as proof that a new mistake was detected.
const fs=require('node:fs');
const {data,tokens,inspectSpeech}=require('./fleurs-score.cjs');
function evaluate(cues,speech){
  const inspect=rows=>inspectSpeech(rows,speech,500,20).findings;
  const base=inspect(cues);
  const summary={cues:cues.length};
  for(const code of ['text','unheard','missing','shift']){
    summary[code]=base.filter(f=>f.codes.includes(code)).length;
  }
  const tests={};
  for(const mode of ['shift','replace','remove','negate','number']){
    let eligible=0,seen=0,fresh=0,existing=0;
    const groups= Math.min(cues.length,9);
    // Each trial edits isolated subtitles. Keep eight untouched neighbours.
    for(let group=0;group<groups;group++){
      const changed=[];
      const rows=cues.flatMap((c,i)=>{
        if(i%groups!==group)return [c];
        let edited={...c};
        if(mode==='shift'){
          if(cues[i+1]&&c.start+1000>=cues[i+1].start)return [c];
          edited.start+=1000;edited.end+=1000;
        }else if(mode==='replace'){
          const words=[...c.text.matchAll(/[\p{L}\p{N}]+/gu)];
          const w=words[Math.floor(words.length/2)];
          if(!w)return [c];
          edited.text=c.text.slice(0,w.index)+(/[а-я]/i.test(c.text)?'проверка':'example')+c.text.slice(w.index+w[0].length);
        }else if(mode==='negate'){
          const pos=c.text.indexOf(' ')+1;
          if(!pos)return [c];
          edited.text=c.text.slice(0,pos)+(/[а-я]/i.test(c.text)?'не ':'not ')+c.text.slice(pos);
        }else if(mode==='number'){
          if(!/\d/.test(c.text))return [c];
          edited.text=c.text.replace(/\d/,d=>String((+d+1)%10));
        }
        changed.push(c);
        return mode==='remove'?[]:[edited];
      });
      if(!changed.length)continue;
      const result=inspect(rows);
      for(const c of changed){
        eligible++;
        const matches=f=>mode==='remove'
         ? f.codes.includes('missing') && f.from<c.end && f.to>c.start &&
            Math.min(f.to,c.end)-Math.max(f.from,c.start)>=Math.min(500,(c.end-c.start)*.4)
         : f.cue?.index===c.index && (mode==='shift'?f.codes.includes('shift'):
            f.codes.includes('text')&&(!['negate','number'].includes(mode)||f.sensitive));
        const before=base.some(matches),after=result.some(matches);
        if(before)existing++;
        if(after)seen++;
        if(after&&!before)fresh++;
      }
    }
    tests[mode]={eligible,seen,fresh,existing};
  }
  return {...summary,tests};
}
for(const id of process.argv.slice(2)){
 const prefix=id.split('-').slice(0,2).join('-');
 const lang=prefix.split('-')[0];
 const cues=prefix.endsWith('film')?fs.readFileSync('research/asr-'+lang+'.txt','utf8').trim().split('\n').map((line,i)=>{
   const [start,end,...text]=line.split(' ');
   return {index:i+1,start:Math.round(start*1000),end:Math.round(end*1000),text:text.join(' ')};
 }):JSON.parse(fs.readFileSync('target/corpus/'+prefix+'.json','utf8'));
 const result=evaluate(cues,data(id));
 console.log(id,JSON.stringify(result));
}
module.exports=evaluate;
