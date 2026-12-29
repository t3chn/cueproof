// A real earlier / later dispute on the same long line, with audio playback.
const {session}=require('../../scripts/desktop-test.cjs');
const assert=require('node:assert/strict');
session(async p=>{
  let requests=0;
  p.on('request',r=>{if(r.url().endsWith('/listen'))requests++});
  const stamp=s=>new Date(1000*s).toISOString().slice(11,19)+',000';
  const rows=Array.from({length:8},(_,i)=>
    (i+1)+'\n'+stamp(15*i+1)+' --> '+stamp(15*i+14)+'\n'+
    'Сегодня хорошая погода. Мы не идём гулять в парк. Дети не играют на улице.\n');
  await p.setInputFiles('#movie','target/long.mp4');
  await p.setInputFiles('#subtitle',{name:'review.srt',mimeType:'application/x-subrip',buffer:Buffer.from(rows.join('\n'))});
  await p.click('#scan');
  await p.waitForSelector('#notes h2',{timeout:process.env.EMULATED?360000:40000});
  const initial=requests;
  assert.ok(initial);
  const list=p.locator('#notes .finding');
  const first=p.getByRole('button',{name:/^Сначала важное /});
  if(await first.count())await first.click();
  const row=list.first();
  assert.match(await row.innerText(),/#1 .+Слова отличаются/);
  const clips=row.locator('.focusClip');
  assert.equal(await clips.count(),2,await row.innerText());
  assert.match(await clips.last().innerText(),/Фрагмент 2 · [23] с/);
  const player=p.locator('#film');
  await clips.last().click();
  await p.waitForFunction(()=>{
    const v=document.querySelector('#film');
    return !v.paused&&!v.seeking&&v.currentTime>9.7;
  },null,{timeout:6000});
  const at=await player.evaluate(v=>v.currentTime);
  assert.ok(at>9.7&&at<12,at);
  assert.match(await p.locator('#caption').innerText(),/Дети не играют/);
  await p.waitForFunction(()=>document.querySelector('#film').paused,null,{timeout:5200});
  const end=await player.evaluate(v=>v.currentTime);
  assert.ok(end>=11.8&&end-at>1&&end<14,end);
  await clips.first().click();
  await p.waitForFunction(()=>{
    const v=document.querySelector('#film');
    return !v.paused&&!v.seeking&&v.currentTime>4&&v.currentTime<7;
  },null,{timeout:5200});
  await row.locator('.seek').click();
  await p.waitForFunction(()=>{
    const v=document.querySelector('#film');
    return !v.paused&&!v.seeking&&v.currentTime<2.5;
  },null,{timeout:5200});
  await player.evaluate(v=>v.pause());
  await row.locator('.keep').click();
  assert.equal(await clips.count(),0);
  await row.getByRole('button',{name:'Вернуть'}).click();
  assert.equal(await clips.count(),2);
  const play=p.locator('#sequencePlay');
  const current=()=>p.locator('.playingRow b').innerText();
  const started=(index,part)=>p.waitForFunction(([index,part])=>{
    const el=document.querySelector('.playingRow'),v=document.querySelector('#film');
    return el?.querySelector('b')?.textContent.startsWith('#'+index+' ')&&
      el.querySelector('.playingClip')?.textContent.includes('Фрагмент '+part)&&!v.paused&&!v.seeking;
  },[index,part],{timeout:11000});
  await play.click();
  await started(1,1);
  await started(1,2);
  await play.click();
  assert.equal(await player.evaluate(v=>v.paused),true);
  assert.match(await play.innerText(),/Продолжить/);
  assert.ok(await play.evaluate(btn=>btn.getBoundingClientRect().top>=0));
  await play.click();
  await started(1,2);
  await p.click('#sequenceNext');
  await started(2,1);
  await p.click('#sequenceBack');
  await started(1,2);
  await p.keyboard.press('Escape');
  assert.equal(await player.evaluate(v=>v.paused),true);
  assert.equal(await p.locator('.playingRow').count(),0);
  await play.click();
  await started(1,2);
  await row.locator('.keep').click();
  assert.equal(await player.evaluate(v=>v.paused),true);
  await play.click();
  await started(2,1);
  assert.match(await current(),/^#2 /);
  await p.locator('.playingRow').getByRole('button',{name:'Исправить'}).click();
  assert.equal(await player.evaluate(v=>v.paused),true);
  assert.ok(await play.isDisabled());
  await p.locator('.finding:has(textarea)').getByRole('button',{name:'Закрыть'}).click();
  await row.getByRole('button',{name:'Вернуть'}).click();
  assert.ok(await play.isEnabled());
  assert.equal(await p.locator('.finding.done').count(),0);
  console.log('Queue advanced automatically, resumed, skipped reviewed, stopped for edits and Esc');
  await p.click('#lang');
  assert.match(await clips.first().innerText(),/Clip 1/);
  await p.setViewportSize({width:390,height:844});
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await p.click('#lang');
  assert.equal(await p.locator('#save').isDisabled(),true);
  assert.equal(requests,initial);
  console.log('Two clips, seek and automatic stop',at,end,'whole line, Keep/Reopen, EN, mobile, no new ASR');
}).catch(e=>{console.error(e);process.exitCode=1});
