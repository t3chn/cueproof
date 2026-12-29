const {session}=require('../../scripts/desktop-test.cjs');
const assert=require('node:assert/strict');
session(async p=>{
  const stamp=s=>new Date(1000*s).toISOString().slice(11,19)+',000';
  const rows=Array.from({length:70},(_,i)=>
    (i+1)+'\n'+stamp(i+8)+' --> '+stamp(i+9)+'\n'+'Не уплатили '+(i+7)+' рублей\n');
  const srt={name:'tail.srt',mimeType:'application/x-subrip',buffer:Buffer.from(rows.join('\n'))};
  await p.setInputFiles('#movie','target/desktop/short-audio.mp4');
  await p.setInputFiles('#subtitle',srt);
  await p.click('#scan');
  await p.waitForSelector('#notes h2');
  const report=await p.locator('#notes').innerText();
  assert.match(report,/Звук заканчивается в 00:00:0[56]\.\d{3}\./);
  assert.match(report,/Строк после окончания звука: 70\./);
  assert.doesNotMatch(report,/Совпадений с речью нет/);
  assert.ok(await p.locator('#notes').getByRole('button',{name:'Время 70',exact:true}).count());
  await p.locator('#notes').getByRole('button',{name:'Время 70',exact:true}).click();
  assert.equal(await p.locator('#notes .finding').count(),30);
  assert.equal(await p.locator('.again').count(),0);
  assert.ok(await p.locator('#verify').isHidden());
  await p.locator('#notes .pager').first().getByRole('button',{name:'Конец'}).click();
  assert.match(await p.locator('#notes .finding').last().innerText(),/#70 .*После окончания звука/);
  console.log('Separate coverage warning, preserved timing access for all 70 lines, no repeated recognition.');
}).catch(e=>{console.error(e);process.exitCode=1});
