// Controlled and annotated changes. Local inference only, with an existing,
// isolated Ollama loaded from a local GGUF file. Never use a remote URL here.
const fs=require('node:fs');
const path=require('node:path');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const assert=require('node:assert/strict');
const dir='target/connectors';
const exe=process.argv[2]||'target/desktop/build/release/cueproof-desktop';
const model=process.env.LOCAL_MODEL||'cue-test-06:latest';
const label=process.env.LABEL||'test';
const size=Number(process.env.BATCH_SIZE||2);
const port=Number(process.env.LOCAL_PORT||31471);
assert.ok(Number.isInteger(port)&&port>=1024&&port<65536);
assert.ok(Number.isInteger(size)&&size>0&&size<=8&&/^[-\w]+$/.test(label)&&/^cue-test-[\w.-]+:latest$/.test(model));
const url='http://127.0.0.1:'+port+'/api';
const connection={provider:'ollama',base:url};
const controlled={
  en:[
    [true,'The train leaves at six.','The train leaves at ten.'],
    [false,'We paid $30.','We paid thirty dollars.'],
    [true,'We do not recommend it.','We do recommend it.'],
    [false,'Turn left, then turn right.','turn left then turn right'],
    [true,'The parcel weighs five kilos.','The parcel weighs five grams.'],
    [false,'I will see you tomorrow.','I’ll see you tomorrow.'],
    [true,'Maria called Alice.','Maria called Anna.'],
    [false,'We arrived at 2 pm.','We arrived at two in the afternoon.'],
    [true,'You may leave.','You must leave.'],
    [false,'It costs 5 euros.','It costs five euros.'],
    [true,'Meet us on Monday.','Meet us on Sunday.'],
    [true,'','Do not open the door.']
  ],
  ru:[
    [true,'Поезд отправляется в шесть.','Поезд отправляется в десять.'],
    [false,'Мы заплатили 30 рублей.','мы заплатили тридцать рублей'],
    [true,'Я не рекомендую эту книгу.','Я рекомендую эту книгу.'],
    [false,'Сначала налево, потом направо.','сначала налево потом направо'],
    [true,'Вес посылки пять килограммов.','Вес посылки пять граммов.'],
    [false,'Ёж живёт в лесу.','еж живет в лесу'],
    [true,'Мария позвонила Алисе.','Мария позвонила Анне.'],
    [false,'Поезд пришёл в 14 часов.','Поезд пришел в два часа дня.'],
    [true,'Вы можете идти.','Вы должны идти.'],
    [false,'Это стоит €5.','Это стоит пять евро.'],
    [true,'Ждём вас в понедельник.','Ждём вас в воскресенье.'],
    [true,'','Не открывайте дверь.']
  ]
};
function passages(language){
  const read=suffix=>JSON.parse(fs.readFileSync('target/triage/holdout/'+language+suffix+'.json'));
  const blind=read('-blind');
  const down=language==='ru'?[11,52]:[10,36,70,71,73,98,100];
  const marks=JSON.parse(fs.readFileSync('research/2026-12-28-holdout-listening.json'))[language].replace(/\s/g,'');
  return blind.flatMap((row,index)=>{
    const n=index+1;
    const tag=marks[index];
    if(!down.includes(n)&&(!process.env.SAMPLE||!['A','N','D'].includes(tag)))return [];
    if(down.includes(n))assert.equal(tag,'D');
    return [{code:'hold-'+n,significant:tag==='D',missed:down.includes(n),subtitle:row.text,heard:row.heard}];
  });
}

async function evaluate(){
  fs.mkdirSync(dir,{recursive:true});
  const file=path.join(dir,label+'.jsonl');
  assert.ok(!fs.existsSync(file),'Use a fresh label');
  let session;
  const app=spawn(exe,['--listen'],{stdio:['ignore','pipe','ignore']});
  const signal=AbortSignal.timeout(15000);
  try{
    const [head]=await once(app.stdout,'data',{signal});
    const {origin,hash,hostname}=new URL(head.toString().trim());
    assert.equal(hostname,'127.0.0.1');
    assert.equal(hash.length,65);
    session=await require('./model-session.cjs').watch(origin,hash);
    const call=async(action,data)=>{
      const res=await fetch(origin+'/connectors/'+action,{method:'POST',
        headers:{'Content-Type':'application/json',Origin:origin,'X-Cueproof':hash.slice(1)},
        body:JSON.stringify(data),redirect:'error',signal:AbortSignal.timeout(160000)});
      return res.json();
    };
    const models=await call('models',connection);
    assert.ok(models.models?.some(m=>m.id===model),'Expected a tagged local model');
    for(const language of ['en','ru']){
      const sample=controlled[language].map(([significant,subtitle,heard],i)=>({code:'control-'+(i+1),significant,subtitle,heard}));
      if(process.env.MIX){
        const order=[3,6,10,8,4,1,5,9,2,0,11,7].map(i=>sample[i]);
        sample.splice(0,sample.length,...order);
      }
      const sets=process.env.CONTROL?[sample]:process.env.ONLY_HOLD?[passages(language)]:[sample,passages(language)];
      for(const set of sets){
        for(let start=0;start<set.length;start+=size){
          const portion=set.slice(start,start+size);
          const items=portion.map(({subtitle,heard},k)=>({id:k+1,subtitle,heard}));
          const begin=performance.now();
          const result=await call('review',{model,connection,language,answer:language,items});
          const ms=Math.round(performance.now()-begin);
          const reports=portion.map(({code,significant,missed},i)=>({code,significant,missed,...result.reviews?.[i]}));
          fs.appendFileSync(file,JSON.stringify({language,model,ms,error:result.error,reports})+'\n');
          console.log(language,ms,result.error||'',reports.map(r=>r.code+'='+r.verdict).join(' '));
        }
      }
    }
  }finally{
    session?.abort();
    if(app.exitCode===null)app.kill('SIGTERM');
  }
}
if(require.main===module)evaluate().catch(err=>{console.error(err.message.slice(0,150));process.exitCode=1});
module.exports={controlled,passages};
