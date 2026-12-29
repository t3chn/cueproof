// Independent audio reading of the cached validation and holdout examples, including misses.
const fs=require('node:fs');
const {samplesWithSpeech,joinWindow}=require('./listening-score.cjs');
const joins=process.argv.includes('--joins');
const out=samplesWithSpeech().flatMap(({f,x,name})=>{
 const range=joins?joinWindow(f,x.local,name,x.lang):null;
 if(joins&&!range)return [];
 return [{f,name,lang:x.lang,id:x.id,range}];
});
const assert=require('node:assert/strict'),{once}=require('node:events'),{spawn}=require('node:child_process');
const rate=16000;
let key='',origin='';
const path='target/focus/bench/'+(joins?'audio-joins':'audio-cases')+'.jsonl';
fs.mkdirSync('target/focus/bench',{recursive:true});
const lines=()=>fs.existsSync(path)?fs.readFileSync(path,'utf8').trim().split('\n').filter(Boolean).map(JSON.parse):[];
async function verify(x){
 const {f,lang,name}=x;
 const p='target/triage/'+name.split('-')[0]+'/'+lang+'.pcm';
 const duration=fs.statSync(p).size/(rate*2);
 let start=Math.max(0,(f.cue?.start??f.from)/1000-.25),end=Math.min(duration,(f.cue?.end??f.to)/1000+.25);
 if(x.range)({start,end}=x.range);
 else if(end-start<4){start=Math.max(0,start-1.6);end=Math.min(duration,end+1.6)}
 if(end-start>18)return {id:x.id,skip:'long'};
 const pcm=Buffer.alloc(2*Math.round((end-start)*rate));
 const fd=fs.openSync(p,'r');
 const n=fs.readSync(fd,pcm,0,pcm.length,2*Math.round(start*rate));
 fs.closeSync(fd);
 assert.ok(n>=pcm.length-2&&n>0);
 const data=new Float32Array(n/2);
 for(let i=0;i<data.length;i++)data[i]=pcm.readInt16LE(i*2)/32768;
 const t=performance.now();
 const response=await fetch(origin+'/listen',{method:'POST',redirect:'error',signal:AbortSignal.timeout(30000),
   headers:{Origin:origin,'X-Cueproof':key,'X-Window':JSON.stringify({rate,skip:0,pass:'verify',last:true,language:lang})},body:data});
 assert.ok(response.ok,'audio status '+response.status);
 const result=await response.json();
 const ms=Math.round(performance.now()-t);
 for(const w of result.words){w.start+=start;w.end+=start}
 return {id:x.id,start,end,words:result.words,ms};
}
(async()=>{
 const jobs=out.filter(x=>/^(validation|holdout)-/.test(x.name));
 const done=new Set(lines().map(x=>x.id));
 const queue=jobs.filter(x=>!done.has(x.id));
 if(queue.length===0)return;
 const app=spawn(process.argv[2],['--listen'],{stdio:['ignore','pipe','pipe']});
 app.stderr.on('data',()=>{});
 let watch;
 try{
 const [buf]=await once(app.stdout,'data',{signal:AbortSignal.timeout(30000)});
 const url=new URL(buf.toString().trim());
 assert.ok(url.protocol==='http:'&&url.hostname==='127.0.0.1'&&url.hash.length===65);
 origin=url.origin;key=url.hash.slice(1);
 watch=await require('./model-session.cjs').watch(origin,url.hash);
 console.log('Windows',queue.length,'existing',done.size);
 let n=0;
 for(const x of queue){
   const rec=await verify(x);
   fs.appendFileSync(path,JSON.stringify(rec)+'\n',{mode:0o600});
   if(++n%25===0)console.log('Complete',n);
 }
 let data=lines();console.log('Entries',data.length,'over limit',data.filter(r=>r.skip).length,'ms',data.reduce((s,r)=>s+(r.ms||0),0));
 }finally{watch?.abort();app.kill()}
})().catch(e=>{console.error('Local clip check failed',e.name);process.exitCode=1});
