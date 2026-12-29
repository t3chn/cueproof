// Long reports need direct access to the end and a short list of important changes.
const {session}=require('../../scripts/desktop-test.cjs');
const {once}=require('node:events');
const assert=require('node:assert/strict');
session(async(p,app)=>{
  const scans=[];
  p.on('request',r=>{if(r.url().endsWith('/listen'))scans.push(JSON.parse(r.headers()['x-window']).pass)});
  const time=s=>'00:'+String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0')+',000';
  const srt=rows=>rows.map(([a,n,text],i)=>(i+1)+'\n'+time(a)+' --> '+time(a+n)+'\n'+text+'\n').join('\n');
  async function run(rows){
    await p.setInputFiles('#subtitle',{name:'captions.srt',mimeType:'application/x-subrip',buffer:Buffer.from(srt(rows))});
    await p.click('#scan');
    await p.waitForSelector('#notes h2');
  }
  await p.setInputFiles('#movie','target/long.mp4');
  await run(Array.from({length:8},(_,i)=>[
    [i*15+1,2,'Сегодня хорошая погодаа'],
    [i*15+6,2,'Мы не идём гулять в парк'],
    [i*15+11,2,'Дети играют в комнате']
  ]).flat());
  const rows=p.locator('.finding');
  const count=await rows.count();
  assert.ok(count>=24);
  const first=p.getByRole('button',{name:/^Сначала важное /});
  await first.click();
  assert.ok(await rows.count()<count);
  assert.equal(await rows.filter({hasText:'погодаа'}).count(),0);
  assert.equal(await rows.filter({hasText:'Проверьте число'}).count(),8);
  await p.getByRole('button',{name:/^Все /}).click();
  assert.equal(await rows.filter({hasText:'погодаа'}).count(),8);
  assert.equal(await rows.count(),count);
  assert.ok(scans.length>0);
  const before=scans.length;
  await run(Array.from({length:120},(_,i)=>[i,1,'Проверка '+(i+1)]));
  assert.equal(scans.length,before);
  const nav=p.locator('#notes .pager').first();
  const end=nav.getByRole('button',{name:'Конец'});
  await end.click();
  console.log('Final page',await nav.innerText(), (await rows.last().innerText()).slice(0,130));
  assert.ok((await rows.last().innerText()).includes('#120 '));
  await nav.getByRole('button',{name:'Начало'}).click();
  assert.ok((await rows.first().innerText()).includes('#1 '));
  const scale=p.locator('#peaks');
  await scale.press('End');await scale.press('Enter');
  assert.ok((await rows.last().innerText()).includes('#120 '));
  assert.ok(await p.locator('.seek:focus').count());
  await scale.click({position:{x:1,y:10}});
  assert.ok((await rows.first().innerText()).includes('#1 '));
  await p.setViewportSize({width:390,height:844});
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert.equal(scans.length,before);
  console.log('Key differences, All, short edit, last page, waveform, keyboard, mobile and cached review passed');
  await p.reload();
  await p.waitForSelector('#scan');
  await runAfterReload();
  async function runAfterReload(){
    await p.click('#hearDemo');
    await p.waitForSelector('#notes h2',{timeout:20000});
    assert.equal(await rows.count(),3);
  }
  const closed=once(app,'exit',{signal:AbortSignal.timeout(16000)});
  await p.close();
  assert.equal((await closed)[0],0);
  console.log('Reload preserved the local session. Closing the tab stopped the app.');
}).catch(e=>{console.error(e);process.exitCode=1});
