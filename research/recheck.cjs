// Inspect independent local re-listens on a fixed set of reference mistakes.
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const {readFileSync,writeFileSync}=require('node:fs');
const vm=require('node:vm');
const {data}=require('./fleurs-score.cjs');
const text=path=>readFileSync(path,'utf8');
const api=vm.runInNewContext(text('gui/alignment.js')+'\n'+text('gui/verification.js')+
  '\n;({inspectSpeech,readCues,applyChecks,verifyRanges,compareCheck,isDispute})');
const exe=process.env.EXE||'target/desktop/build/release/cueproof-desktop';
async function main(){
 const child=spawn(exe,['--listen'],{stdio:['ignore','pipe','inherit']});
 try{
  const [line]=await once(child.stdout,'data');
  const {origin,hash}=new URL(line.toString().trim());
  const infer=async(samples,language,pass='verify')=>{
    const payload=Float32Array.from(samples,n=>n/32768);
    const config={rate:16000,skip:0,last:true,language,pass};
    const res=await fetch(origin+'/listen',{method:'POST',headers:{Origin:origin,'X-Cueproof':hash.slice(1),
      'X-Window':JSON.stringify(config)},body:payload});
    if(!res.ok)throw Error('Engine status '+res.status);
    return res.json();
  };
  for(const id of process.argv.slice(2)){
    const [lang,group]=id.split('-');
    const demo=group==='demo';
    const film=group==='film';
    const name=demo?'target/desktop/ru-demo':film?'target/desktop/'+(lang==='ru'?'ru-90':'en-42'):'target/corpus/'+lang+'-'+group;
    const buffer=readFileSync(name+'.pcm');
    const pcm=new Int16Array(buffer.buffer,buffer.byteOffset,buffer.byteLength/2);
    const speech=demo?{...await infer(pcm,lang,'scan'),duration:15}:data(id);
    const cues=api.readCues(text((demo?'target/ru':film?'target/asr/'+lang+'-real':name)+'.srt'));
    const subtitles=process.env.TRIAL?require('./trial.cjs')(lang,cues):cues;
    const {findings}=api.inspectSpeech(subtitles,speech,500,20);
    const issues=findings.filter(api.isDispute);
    const ranges=api.verifyRanges(issues,speech.duration);
    const checks=[];
    const before=Date.now();
    for(const {start,end} of ranges){
       const r=await infer(pcm.subarray(Math.round(start*16000),Math.round(end*16000)),lang);
       for(const w of r.words){w.start+=start;w.end+=start}
       checks.push({start,end,elapsed_ms:r.elapsed_ms,words:r.words});
       if(process.env.SHOW_PROGRESS&&checks.length%50===0)
         console.error(id,checks.length,'of',ranges.length,Date.now()-before,'ms');
    }
    const ms=Date.now()-before;
    api.applyChecks(issues,checks);
    const votes={};
    for(const i of issues)votes[i.check?.verdict]=(votes[i.check?.verdict]||0)+1;
    console.log(id,ranges.length,ms,votes);
    if(demo)console.log(checks.map(r=>r.words.map(w=>[w.word,w.start.toFixed(2),w.end.toFixed(2)].join(' '))));
    writeFileSync('target/corpus/'+id+'-secondary-'+(process.env.LABEL||'run')+'.json',JSON.stringify({ms,votes,issues,checks}));
  }
 }finally{child.kill('SIGTERM')}
}
main().catch(e=>{console.error(e);process.exitCode=1});
