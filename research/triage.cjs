// Each recording stays intact. A single, deterministic edit per caption tests
// the short list and the full report against the same unchanged controls.
const fs=require('node:fs'),vm=require('node:vm');
const {data}=require('./fleurs-score.cjs');
const {inspectSpeech,prioritySpeech,isDispute,readCues}=vm.runInNewContext(
  [process.env.ALIGNMENT||'gui/alignment.js','gui/verification.js'].map(k=>fs.readFileSync(k,'utf8')).join('\n')+
  '\n;({inspectSpeech,prioritySpeech,isDispute,readCues})');
const words=text=>Array.from(text.matchAll(/\p{L}+(?:['’]\p{L}+)*/gu));
function replacement(cues,i,mode,lang){
 const text=cues[i].text;
 const choices=words(text).filter(t=>t[0].length>=4);
 if(mode==='amount')return /\d/.test(text)?text.replace(/\d/,x=>(+x+1)%10):null;
 if(!choices.length)return null;
 const middle=choices[Math.floor(choices.length/2)];
 const original=middle[0];
 const begin=text.slice(0,middle.index),end=text.slice(middle.index+original.length);
 if(mode==='negative')return begin+(lang==='ru'?'не ':'not ')+original+end;
 if(mode==='drop')return begin+end;
 if(mode==='typo'){
   const p=Math.floor(original.length/2);
   const letter=lang==='ru'?'а':'a',alt=lang==='ru'?'о':'o';
   return begin+original.slice(0,p)+(original[p]===letter?alt:letter)+original.slice(p+1)+end;
 }
 if(mode==='word'){
    const candidates=words(cues[(i+1)%cues.length].text);
    const pick=candidates.find(t=>t[0].length>=4&&t[0].toLowerCase()!==original.toLowerCase());
    return pick?begin+pick[0]+end:null;
 }
 throw Error(mode);
}
module.exports={replacement};
if(require.main===module)for(const id of process.argv.slice(2)){
 const [lang,split]=id.split('-');
 const cues=split==='vox'?readCues(fs.readFileSync('target/stress/clean-voices.srt','utf8')):
   JSON.parse(fs.readFileSync('target/corpus/'+lang+'-'+split+'.json'));
 const speech=data(id);
 const review=rows=>new Map(inspectSpeech(rows,speech,500,20).findings
    .filter(f=>isDispute(f)&&f.cue).map(f=>[f.cue.index,f]));
 const clean=review(cues);
 const priority=f=>!!f&&prioritySpeech(f);
 const summary={original:{total:cues.length,all:clean.size,first:[...clean.values()].filter(priority).length,
   sensitive:[...clean.values()].filter(f=>f.sensitive).length}};
 for(const mode of ['negative','amount','word','drop','typo']){
    const changed=cues.map((c,i)=>{
       const text=replacement(cues,i,mode,lang);
       return text?{...c,text}:c;
    });
    const mixed=review(changed);
    const row=summary[mode]={total:0,all:0,first:0,cleanWithoutFlag:0,newFlag:0,firstOnClean:0,sensitive:0,newSensitive:0};
    changed.forEach((c,i)=>{
       if(c===cues[i])return;
       const f=mixed.get(c.index);
       row.total++;
       if(f)row.all++;
       if(f?.sensitive){
          row.sensitive++;
          if(!clean.get(c.index)?.sensitive)row.newSensitive++;
       }
       if(priority(f))row.first++;
       if(!clean.has(c.index)){
         row.cleanWithoutFlag++;
         if(f)row.newFlag++;
         if(priority(f))row.firstOnClean++;
       }
    });
 }
 console.log(JSON.stringify({id,summary}));
}
