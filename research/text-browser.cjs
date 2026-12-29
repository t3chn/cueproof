// Replay the long recording with its frozen speech recognition. Run the shipped
// classifier and send only a few selected public lines to our loopback mock.
const {session,check}=require('../scripts/desktop-test.cjs');
const fs=require('node:fs'),assert=require('node:assert/strict');
const {once}=require('node:events'),http=require('node:http');
const {createHash}=require('node:crypto');
const root='target/triage/',dir='target/connectors/';
const input=fs.readFileSync(root+'baseline-speech.json','utf8');
const record=JSON.parse(input);
const digest=createHash('sha256').update(JSON.stringify([record.words,record.formatted])).digest('hex');
assert.equal(digest,require('./2026-12-28-listening.json').wordsSha256);
const label=process.env.LABEL||'report';
const family=process.env.FAMILY||'chrome';
assert.match(label,/^[a-z0-9-]+$/);
const out=dir+label+'-'+family+'-text';
let requests=0,problem,attempts=[];
const mock=http.createServer(async(req,res)=>{
  try{
    assert.equal(req.url,'/v1/chat/completions');
    const raw=[];
    for await(const b of req)raw.push(b);
    const body=JSON.parse(Buffer.concat(raw));
    const {items}=JSON.parse(body.messages[1].content);
    assert.equal(body.model,'test');
    assert.ok(items.length<=8);
    assert.ok(items.every((m,i)=>m.id===i+1));
    attempts.push(items);
    if(attempts.length===2)return res.writeHead(429).end('{}');
    if(attempts.length===3)await new Promise(r=>setTimeout(r,1400));
    const content=JSON.stringify({reviews:items.map(i=>({id:i.id,verdict:'uncertain',reason:'Test only.'}))});
    res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({choices:[{message:{content},finish_reason:'stop'}]}));
  }catch(e){problem=e;res.writeHead(502).end()}
});
async function exercise(p){
  const max=30000;
  p.setDefaultTimeout(max);
  p.on('request',r=>{if(r.url().endsWith('/listen'))requests++});
  const shots=id=>p.screenshot({path:out+'-'+id+'.png'});
  await p.evaluate(value=>{window.recognize=async()=>JSON.parse(value)},input);
  await check(p,root+'small.mp4',root+'clean-voices.srt','en',max);
  const filter=text=>p.locator('.filters button').filter({hasText:text});
  const key=filter(/Сначала важное/);
  const select=p.locator('.modelSummary b');
  const send=p.locator('.modelSend');
  const answers=filter(/Ответы модели/);
  const listen=filter(/Послушать ещё раз/);
  const close=()=>p.keyboard.press('Escape');
  const extra=filter(/Вне основного списка/);
  const offline=async (expected,trigger='#askText')=>{
    await p.click(trigger);
    await p.waitForSelector('.modelItem');
    assert.equal(await p.inputValue('#modelProvider'),'builtin');
    assert.match(await select.innerText(),new RegExp('Выбрано '+expected+' '));
    const timing=await p.evaluate(()=>new Promise((resolve,reject)=>{
      const begin=performance.now();
      let last=begin,peak=0;
      const timer=setTimeout(()=>reject(Error('Timeout')),5000);
      function frame(){
        const now=performance.now();
        peak=Math.max(peak,now-last);
        last=now;
        if(!document.querySelector('#modelDialog')){
          clearTimeout(timer);
          resolve({ms:Math.round(now-begin),maxFrame:Math.round(peak)});
        }else requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
      document.querySelector('.modelSend').click();
    }));
    await p.waitForSelector('#modelResult');
    assert.equal(attempts.length,0);
    return timing;
  };
  assert.equal(await key.innerText(),'Сначала важное 337');
  assert.equal(await p.locator('#reviewOthers').count(),0);
  const first=await offline(337);
  assert.equal(await extra.count(),0);
  assert.ok(await p.locator('#reviewOthers').isVisible());
  assert.equal(await answers.innerText(),'Ответы модели 337');
  assert.equal(await listen.innerText(),'Послушать ещё раз 294');
  await listen.click();
  assert.ok(await p.locator('#sequencePlay').isVisible());
  await p.locator('#notes').evaluate(el=>el.scrollIntoView());
  await shots('first');
  assert.match(await p.innerText('#reviewOthers'),/1294/);
  const rest=await offline(1631-337,'#reviewOthers');
  assert.equal(await p.locator('#reviewOthers').count(),0);
  await filter(/^Слова /).click();
  assert.equal(await p.innerText('#quickWhisper'),'Уточнить по звуку · 24');
  assert.equal(await extra.innerText(),'Вне основного списка 45');
  await extra.click();
  assert.equal(await p.locator('#notes .finding').count(),30);
  assert.ok(await p.locator('#notes .focusClip').count()>=20);
  assert.match(await p.locator('#sequenceCount').innerText(),/3 мин/);
  assert.ok(await p.locator('#sequencePlay').isVisible());
  await p.locator('#notes').evaluate(el=>el.scrollIntoView());
  await shots('extra');
  assert.equal(await answers.innerText(),'Ответы модели 1631');
  assert.equal(await listen.innerText(),'Послушать ещё раз 339');
  assert.equal(await key.innerText(),'Сначала важное 337');
  assert.equal(await p.locator('#save').isDisabled(),true);
  assert.equal(requests,0);
  // Reload the same subtitles. Answers must not survive the new analysis.
  await p.setInputFiles('#subtitle',root+'clean-voices.srt');
  await p.click('#scan');
  await key.waitFor();
  assert.equal(await answers.count(),0);
  await p.click('#askText');
  await p.waitForSelector('.modelItem');
  await p.selectOption('#modelProvider','custom');
  await p.fill('#modelBase','http://127.0.0.1:'+mock.address().port+'/v1');
  await p.fill('#modelName','test');
  await send.click();
  assert.equal(await select.innerText(),'Выбрано 8 из 337');
  assert.equal(await p.locator('.modelPreview input:checked').count(),8);
  await p.locator('.modelPager button').last().click();
  assert.equal(await p.locator('.modelPreview input:checked').count(),0);
  await p.locator('.modelPager button').first().click();
  await p.locator('.modelSwitches button').first().click();
  assert.equal(await select.innerText(),'Выбрано 337 из 337');
  assert.match(await p.innerText('.modelUsage'),/43$/);
  assert.equal(attempts.length,0);
  await send.click();
  await p.locator('.modelError').filter({hasText:/Лимит/}).waitFor();
  assert.equal(attempts.length,2);
  assert.equal(await select.innerText(),'Выбрано 329 из 337');
  assert.equal(await p.locator('.modelPreview input:checked').count(),4);
  assert.equal(await p.locator('.modelPreview input').first().isChecked(),false);
  await send.click();
  for(let i=0;i<150&&attempts.length<3;i++)await p.waitForTimeout(20);
  assert.equal(attempts.length,3);
  assert.deepEqual(attempts[1],attempts[2]);
  await p.click('.modelBack');
  await p.waitForTimeout(1550);
  assert.equal(await select.innerText(),'Выбрано 329 из 337');
  assert.equal(attempts.length,3);
  await p.locator('.modelSwitches button').nth(1).click();
  await p.locator('.modelPreview input').nth(8).check();
  await send.click();
  await p.waitForSelector('#modelDialog',{state:'detached'});
  assert.equal(await answers.innerText(),'Ответы модели 9');
  assert.equal(attempts.length,4);
  assert.equal(attempts[3].length,1);
  assert.deepEqual(attempts[3][0],attempts[1][0]);
  assert.equal(await key.innerText(),'Сначала важное 337');
  assert.equal(await p.locator('#save').isDisabled(),true);
  assert.equal(requests,0);
  if(problem)throw problem;
  const data={family,first,rest,additional:45,groups:attempts.map(g=>g.length),requests,digest};
  fs.writeFileSync(out+'.json',JSON.stringify(data)+'\n');
  console.log('PASS',JSON.stringify(data));
}
(async()=>{
  mock.listen(0,'127.0.0.1');
  await once(mock,'listening');
  try{await session(exercise)}
  finally{mock.close();mock.closeAllConnections()}
})().catch(e=>{console.error(problem||e);process.exitCode=1});
