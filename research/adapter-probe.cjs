// Real, offline interoperability probe for isolated Ollama and llama.cpp servers.
// LOCAL_MODEL selects a model already loaded on the loopback test server.
const assert=require('node:assert/strict'),fs=require('node:fs');
const {spawn}=require('node:child_process'),{once}=require('node:events');
const model=process.env.LOCAL_MODEL, port=Number(process.env.LOCAL_PORT||31471);
const label=process.env.LABEL||'adapter-probe';
const dir='target/connectors/';
assert.ok(Number.isInteger(port)&&port>=1024&&port<=65535&&/^cue-test-[\w.-]+:latest$/.test(model));
assert.match(label,/^[\w-]+$/);
assert.ok(!fs.existsSync(dir+label+'.jsonl'));
const exe=process.argv[2]||'target/desktop/build/release/cueproof-desktop';
async function run(){
  let session;
  const app=spawn(exe,['--listen'],{stdio:['ignore','pipe','ignore']});
  try{
    const [buf]=await once(app.stdout,'data',{signal:AbortSignal.timeout(13000)});
    const {origin,hash,hostname}=new URL(buf.toString().trim());
    assert.equal(hostname,'127.0.0.1');
    assert.equal(hash.length,65);
    session=await require('./model-session.cjs').watch(origin,hash);
    const call=async (name,body)=>{
      const result=await fetch(origin+'/connectors/'+name,{method:'POST',body:JSON.stringify(body),
        headers:{Origin:origin,'content-type':'application/json','X-Cueproof':hash.slice(1)},
        redirect:'error',signal:AbortSignal.timeout(155000)});
      return result.json();
    };
    const host='http://127.0.0.1:'+port;
    const connections=[
      {provider:'ollama',base:host+'/api'},
      {provider:'lmstudio',base:host+'/v1'},
      ...['chat','responses','messages','ollama'].map(wire=>({provider:'custom',wire,auth:'none',
        base:host+(wire==='ollama'?'/api':'/v1')}))
    ];
    for(const connection of connections){
      const id=connection.wire||connection.provider;
      if(process.env.ONLY&&!process.env.ONLY.split(',').includes(id))continue;
      if(process.env.STRUCTURED)connection.structured=true;
      const models=await call('models',connection);
      const found=models.models?.some(m=>m.id===model)||false;
      assert.ok(found,'Missing local model for '+id);
      for(const language of ['ru','en']){
        const sample=language==='ru'?
          [['Дверь не закрыта.','Дверь закрыта.'],['Поезд прибыл.','поезд прибыл']]:
          [['The door is not closed.','The door is closed.'],['The train arrived.','the train arrived']];
        const items=sample.map(([subtitle,heard],i)=>({id:i+1,subtitle,heard}));
        const t=Date.now();
        const answer=await call('review',{model,language,answer:language,connection,items});
        const entry={model,id,language,found,structured:!!connection.structured,ms:Date.now()-t,error:answer.error,verdicts:answer.reviews?.map(m=>m.verdict)};
        console.log(JSON.stringify(entry));
        fs.appendFileSync(dir+label+'.jsonl',JSON.stringify(entry)+'\n');
      }
    }
  }finally{
    session?.abort();
    if(app.exitCode===null)app.kill('SIGTERM');
  }
}
run().catch(e=>{console.error(e.message.slice(0,150));process.exitCode=1});
