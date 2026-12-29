// Exercise a slow second pass, interruption, a changed SRT and a filtered retry.
const {session,check}=require('../../scripts/desktop-test.cjs');
const assert=require('node:assert/strict');
const fs=require('node:fs');
session(async p=>{
  const stamp=s=>'00:'+String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0')+',000';
  const text=Array.from({length:8},(_,i)=>{
    const a=i*15;
    return [['Сегодня не хорошая погода',1],['Мы идём гулять в лес',6],['Дети играют дома',11]]
      .map(([line,d],j)=>(3*i+j+1)+'\n'+stamp(a+d)+' --> '+stamp(a+d+2)+'\n'+line+'\n').join('\n');
  }).join('\n');
  const file='target/desktop/interrupt.srt';
  fs.writeFileSync(file,text);
  await check(p,'target/long.mp4',file);
  const risk=p.getByRole('button',{name:/^Числа и отрицания/});
  await risk.click();
  const verify=p.locator('#verify');
  const issues=()=>p.locator('.finding').count();
  const n=await issues();
  assert.equal(n,8);
  assert.ok((await verify.innerText()).includes('('+n+')'));
  let calls=0;
  let unblock,reply;
  const started=new Promise(r=>reply=r);
  const wait=new Promise(r=>unblock=r);
  await p.route('**/listen',async route=>{
    const config=JSON.parse(route.request().headers()['x-window']);
    assert.equal(config.pass,'verify');
    if(++calls===2){reply();await wait;return route.abort().catch(()=>{})}
    await route.continue();
  });
  await verify.click();
  const timeout=AbortSignal.timeout(45000);
  await Promise.race([started,new Promise((_,reject)=>timeout.addEventListener('abort',()=>reject(timeout.reason)))]);
  await verify.click();
  unblock();
  const completed=await p.locator('.conclusion').count();
  assert.ok(completed>0&&completed<n);
  assert.ok((await verify.innerText()).includes('('+(n-completed)+')'));
  console.log('Before cancellation',n,'completed',completed);
  const done=()=>p.waitForFunction(()=>!document.getElementById('scan').disabled);
  await p.setInputFiles('#subtitle',{name:'changed.srt',mimeType:'text/plain',buffer:Buffer.from(text.replace('в лес','домой'))});
  await p.click('#scan');
  await done();
  await risk.click();
  assert.equal(await p.locator('.conclusion').count(),completed);
  assert.equal(calls,2);
  await verify.click();
  await done();
  assert.equal(await p.locator('.conclusion').count(),n);
  assert.ok(await verify.isHidden());
  await p.getByRole('button',{name:/^Все /}).click();
  assert.ok(await verify.isVisible());
  assert.ok(await issues()>n);
  console.log('Filtered recheck, reuse and resume passed',calls,'requests including one cancelled');
}).catch(e=>{console.error(e);process.exitCode=1});
