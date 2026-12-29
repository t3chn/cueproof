// Explicit opt-in for an isolated Ollama instance with the cloud disabled.
// Only the packaged demo and fixed probes are used. Never use a real API key.
const {session}=require('../../scripts/desktop-test.cjs');
const fs=require('node:fs');
const assert=require('node:assert/strict');
const folder='target/connectors',family=process.env.FAMILY||'chrome';
const port=Number(process.env.LOCAL_PORT||31471),model=process.env.LOCAL_MODEL;
const label=process.env.LABEL;
assert.ok(Number.isInteger(port)&&port>=1024&&port<=65535);
assert.match(model,/^cue-test-[\w.-]+:latest$/);
assert.match(label,/^[a-z0-9-]+$/);
const log=folder+'/'+family+'-'+label+'-observations.json';
assert.ok(!fs.existsSync(log));
session(async p=>{
  const events=[],observations=[];
  p.on('request',r=>{
    if(new URL(r.url()).pathname==='/connectors/review'){
      const body=r.postDataJSON();
      assert.equal(body.connection.base,'http://127.0.0.1:'+port+'/api');
      assert.equal(body.connection.provider,'ollama');
      assert.equal(body.model,model);
      assert.ok(!body.connection.key);
      assert.ok(body.items.length<=2);
      events.push(body);
    }
  });
  const capture=text=>p.screenshot({path:folder+'/'+family+'-'+label+'-'+text+'.png'});
  const provider=p.locator('#modelProvider');
  const send=p.locator('.modelSend');
  const close=()=>p.keyboard.press('Escape');
  for(const language of ['ru','en']){
    const ru=language==='ru';
    if(!ru)await p.click('#lang');
    const start=events.length;
    await p.click('#options');
    await p.click('#modelOptions');
    await provider.waitFor();
    if(ru){
      await provider.selectOption('ollama');
      await p.fill('#modelBase','http://127.0.0.1:'+port+'/api');
      await p.click('#listModels');
      await p.waitForSelector('select#modelName');
      await p.selectOption('#modelName',model);
    }
    assert.equal(await provider.inputValue(),'ollama');
    assert.equal(await p.inputValue('#modelName'),model);
    assert.equal(events.length,start);
    const test=p.locator('#testModel');
    await test.click();
    const verdict=p.locator('.modelStatus').filter({hasText:ru?/Ответ получен/:/Got a reply/});
    await verdict.waitFor({timeout:160000});
    const probe=await verdict.innerText();
    await capture('trial-'+language);
    assert.equal(events.length,start+1);
    assert.ok(events.at(-1).items.every(i=>!/спутник|satellite/i.test(i.heard)));
    await close();
    await p.click('#options');
    await p.click('#hearDemo');
    await p.waitForSelector('.textQuery');
    await p.click('#askText');
    await p.waitForSelector('.modelItem');
    assert.equal(await p.locator('.modelItem input:checked').count(),2);
    assert.equal(events.length,start+1);
    await capture('selection-'+language);
    await send.click();
    await p.waitForSelector('#modelResult',{timeout:160000});
    assert.equal(events.length,start+2);
    assert.equal(events.at(-1).language,language);
    assert.equal(events.at(-1).answer,language);
    assert.ok(events.at(-1).items.some(i=>/спутник|satellite/i.test(i.heard)));
    const replies=await p.locator('.textNote').allInnerTexts();
    assert.equal(replies.length,2);
    assert.ok(replies.every(line=>line.includes('Ollama')&&line.includes(model)));
    assert.ok(await p.locator('#save').isDisabled());
    await p.locator('#notes').evaluate(el=>el.scrollIntoView());
    await capture('review-'+language);
    observations.push({language,model,probe,replies});
    await p.click('#wipe');
  }
  fs.writeFileSync(log,JSON.stringify(observations,null,2)+'\n');
  console.log(family,'OK. Real Ollama via the RU/EN settings, explicit sample, speech recognition, selected text and advice.',events.length);
}).catch(e=>{console.error(e);process.exitCode=1});
