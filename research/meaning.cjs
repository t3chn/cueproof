// Remove a negation already present in the reference, or change a spoken
// quantity. Use the same audio and choose edits without access to ASR output.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const {data}=require('./fleurs-score.cjs');
const {inspectSpeech,isDispute,prioritySpeech}=vm.runInNewContext(['alignment','verification']
 .map(f=>fs.readFileSync((f==='alignment'&&process.env.ALIGNMENT)||'gui/'+f+'.js','utf8')).join('\n')+
 (process.env.PREFIXES==='off'?'\n;prefixChange=()=>false;':'')+
 '\n;({inspectSpeech,isDispute,prioritySpeech})');
const negatives={не:'',not:'',cannot:'can',"can't":'can',"won't":'will',"don't":'do',
 "doesn't":'does',"didn't":'did',"isn't":'is',"aren't":'are',"wasn't":'was',"weren't":'were',
 "hasn't":'has',"haven't":'have',"hadn't":'had',"wouldn't":'would',"couldn't":'could',
 "shouldn't":'should',"mustn't":'must'};
const values={two:'three',three:'four',four:'three',five:'six',six:'five',seven:'eight',
 eight:'seven',nine:'ten',ten:'nine',fifteen:'fifty',fifty:'fifteen',twenty:'thirty',
 thirty:'twenty',million:'billion',billion:'million',thousand:'million',
 два:'три',две:'три',три:'четыре',четыре:'три',пять:'шесть',шесть:'пять',семь:'восемь',
 восемь:'семь',девять:'десять',десять:'девять',пятнадцать:'пятьдесят',пятьдесят:'пятнадцать',
 двадцать:'тридцать',тридцать:'двадцать',миллион:'миллиард',миллионов:'миллиардов',миллиард:'миллион',
 миллиона:'миллиарда',миллиарда:'миллиона',миллиардов:'миллионов'};
// Several actual references use adjectives or nouns with a negative prefix.
// These specific pairs are a constructed challenge, not random traffic.
const polarity={
 невидимой:'видимой',нелегко:'легко',небольшими:'большими',безопасности:'опасности',неспособны:'способны',безопасной:'опасной',безопасным:'опасным',необычно:'обычно',небольших:'больших',независимости:'зависимости',непросто:'просто',небольшие:'большие',невозможно:'возможно',недостаточно:'достаточно',недоступен:'доступен',недалеко:'далеко',
 unable:'able',unclear:'clear',independent:'dependent',uneducated:'educated',unfortunately:'fortunately',unnecessary:'necessary',uncertainty:'certainty',unemployment:'employment',unused:'used',unlimited:'limited',illegal:'legal',unknown:'known',unlikely:'likely',unacceptable:'acceptable',unfair:'fair',unsafe:'safe',impossible:'possible',unavailable:'available'
};
function change(row,dict){
 for(const match of row.text.matchAll(/[\p{L}\d]+(?:['’][\p{L}]+)*/gu)){
   const key=match[0].toLowerCase().replaceAll('’',"'");
   if(!Object.hasOwn(dict,key))continue;
   const text=(row.text.slice(0,match.index)+dict[key]+row.text.slice(match.index+match[0].length)).replace(/\s+/gu,' ').trim();
   if(text)return {...row,text};
 }
 return row;
}
module.exports={change,polarity,negatives,values};
if(require.main===module)for(const id of process.argv.slice(2)){
 const [lang,split]=id.split('-'),speech=data(id);
 const cues=JSON.parse(fs.readFileSync('target/corpus/'+lang+'-'+split+'.json','utf8'))
   .map(c=>split==='vox'?{...c,start:Math.round(c.begin*1000),end:Math.round(c.finish*1000)}:c);
 assert.ok(speech.duration>=cues.at(-1).end/1000-.1);
 const audit=rows=>{
   const {findings}=inspectSpeech(rows,speech,500,20);
   const words=new Map(findings.filter(f=>f.cue&&isDispute(f)).map(f=>[f.cue.index,f]));
   const detached=findings.filter(f=>!f.cue&&f.codes.includes('missing')&&f.sensitive&&prioritySpeech(f));
   return {words,detached};
 };
 const original=audit(cues);
 const base=original.words;
 const summary={};
 for(const [name,dict] of [['omitNegation',negatives],['swapValue',values],['polarity',polarity]]){
   const rows=cues.map(c=>change(c,dict));
   const {words:findings,detached}=audit(rows);
   const s=summary[name]={edits:0,wordDispute:0,priority:0,sensitive:0,newSensitive:0,previouslyClear:0,newDispute:0,newPriority:0,newDetached:0};
   for(const [i,row] of rows.entries()){
     if(row===cues[i])continue;
     const f=findings.get(row.index),before=base.get(row.index);
     s.edits++;
     // Count a separate warning only if the exact removed word sits at the
     // cue boundary and the same warning did not exist before this edit.
     if(!f&&name==='omitNegation'){
       const word=cues[i].text.toLowerCase().match(/^(не|not)(?=\s)/u)?.[0];
       const sameMark=m=>m.speech.toLowerCase()===word&&Math.abs(m.at-row.start)<=250;
       if(word&&detached.some(sameMark)&&!original.detached.some(sameMark))s.newDetached++;
     }
     if(f)s.wordDispute++;
     if(f&&prioritySpeech(f))s.priority++;
     if(f?.sensitive){
       s.sensitive++;
       if(!before?.sensitive)s.newSensitive++;
     }
     if(!before){
       s.previouslyClear++;
       if(f)s.newDispute++;
       if(f&&prioritySpeech(f))s.newPriority++;
     }
   }
 }
 console.log(JSON.stringify({id,summary}));
}
