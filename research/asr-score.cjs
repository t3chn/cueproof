// Run from repository root. Inputs are cached under target/asr.
const fs=require('node:fs'),vm=require('node:vm');
const {inspectSpeech,tokens}=vm.runInNewContext(fs.readFileSync('gui/alignment.js','utf8')+'\n;({inspectSpeech,tokens})');
const read=f=>fs.readFileSync(f,'utf8');
function edits(a,b){
  let row=Array.from({length:b.length+1},(_,i)=>i);
  for(const x of a){
    const prev=row;
    row=[prev[0]+1];
    for(let j=0;j<b.length;j++)row.push(Math.min(row[j]+1,prev[j+1]+1,prev[j]+Number(x!==b[j])));
  }
  return row.at(-1);
}
const expansions={'16':'шестнадцатого','19':'девятнадцатого','2018':'две тысячи восемнадцатого',mr:'mister'};
for(const lang of ['ru','en','hold']){
 const cues=read('research/asr-'+lang+'.txt').trim().split('\n').map((s,i)=>{
   const [a,b,...t]=s.split(' ');
   return {start:Math.round(a*1000),end:Math.round(b*1000),index:i+1,text:t.join(' ')};
 });
 const reference=cues.flatMap(c=>tokens(c.text));
 const duration=lang==='ru'?90:lang==='hold'?44:42;
 for(const model of process.argv.slice(2)){
  const [primary,anchor]=model.split('+');
  const base='target/asr/'+lang+'-'+primary;
  if(!fs.existsSync(base+'.json'))continue;
  const r=JSON.parse(read(base+'.json'));
  let aside=false;
  const words=r.words??r.transcription.flatMap(({text,offsets})=>{
    if(/^\s*[\[(]/.test(text))aside=true;
    if(aside){if(/[)\]]/.test(text))aside=false;return []}
    text=text.replace(/(\d+)-го/g,'$1');
    text=text.replace(/2000-х/g,'двухтысячных').replace(/2020-х/g,'две тысячи двадцатых');
    const parts=tokens(text).flatMap(k=>(expansions[k]??k).split(' '));
    const pos=j=>(offsets.from+(offsets.to-offsets.from)*j/parts.length)/1000;
    return parts.map((word,j)=>({word,start:pos(j),end:pos(j+1),conf:1}));
  });
  let elapsed=Number(r.elapsed??read(base+'.time'));
  if(anchor){
    if(!fs.existsSync('target/asr/'+lang+'-'+anchor+'.json'))continue;
    const alt=JSON.parse(read('target/asr/'+lang+'-'+anchor+'.json'));
    require('./asr-anchor.cjs')(words,alt.words);
    elapsed+=alt.elapsed;
  }
  const hyp=words.flatMap(w=>tokens(w.word));
  const errors=edits(reference,hyp);
  const check=rows=>inspectSpeech(rows,{words,duration},500,20).findings;
  const findings=check(cues);
  const count=code=>findings.filter(f=>f.codes.includes(code)).length;
  const flags=findings.filter(f=>f.codes.some(c=>['text','shift','missing','unheard'].includes(c)));
  // Independent single mutations, counted only when a new warning appears.
  const tests={};
  for(const type of ['shift','text','missing']){
    let hits=0,n=0;
    for(const c of cues){
      if(type==='shift'&&cues[c.index]&&cues[c.index].start<c.start+1000)continue;
      const matches=f=>f.codes.includes(type)&&(type==='missing'?Math.abs(f.from-c.start)<800:f.cue?.index===c.index);
      n++;
      if(findings.some(matches))continue;
      const rows=cues.flatMap(x=>x!==c?[x]:type==='missing'?[]:type==='shift'?[{...x,start:x.start+1000,end:x.end+1000}]:[{...x,text:x.text.replace(/^\S+/,'XYZ')}]);
      hits+=Number(check(rows).some(matches));
    }
    tests[type]=hits+'/'+n;
  }
  console.log(lang,model,'s',elapsed.toFixed(2),'WER',errors+'/'+reference.length,(100*errors/reference.length).toFixed(1),'flags',flags.length,'text',count('text'),'shift',count('shift'),'tests',tests);
 }
}
