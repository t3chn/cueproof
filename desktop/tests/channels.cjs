// Two real, simultaneous readings on a single stereo track.
const assert=require('node:assert/strict');
const {session}=require('../../scripts/desktop-test.cjs');
session(async p=>{
  const status=()=>p.waitForFunction(()=>!document.querySelector('#scan').disabled);
  const input={name:'challenge.srt',mimeType:'text/plain',buffer:Buffer.from('1\n00:00:00,000 --> 00:00:06,500\nplaceholder')};
  await p.setInputFiles('#movie','target/desktop/separate.wav');
  await p.setInputFiles('#subtitle',input);
  await status();
  await p.click('#options');
  assert.equal(await p.locator('#channel option').count(),3);
  assert.equal(await p.inputValue('#channel'),'-1');
  const scan=async()=>{
    await p.click('#scan');
    await status();
    return p.locator('#notes').innerText();
  };
  for(const [channel,language,word] of [['0','ru',/спутник/i],['1','en',/satellite/i]]){
    await p.selectOption('#channel',channel);
    await p.selectOption('#voice',language);
    const report=await scan();
    console.log(channel,language,report.slice(0,280));
    assert.match(report,word);
    assert.equal(await p.locator('.finding').count(),1);
    await p.locator('.seek').first().click();
    await p.waitForFunction(()=>document.querySelector('#previewInfo').textContent.includes('выбранная'));
    assert.equal(await p.locator('#film').evaluate(f=>f.muted),true);
    await p.click('#lang');await p.click('#lang');
    assert.equal(await p.inputValue('#channel'),channel);
    await p.click('#verify');
    await status();
    const whisper=await p.locator('.finding').allInnerTexts();
    assert.ok(whisper.some(f=>f.includes('Whisper с контекстом')));
    assert.ok(whisper.some(f=>word.test(f.split('Whisper с контекстом').at(-1))));
    console.log('Channel',channel,'verified independently');
  }
  await p.selectOption('#channel','-1');
  assert.equal(await p.locator('#film').evaluate(f=>f.muted),false);
  assert.equal(await p.locator('#notes').innerText(),'');
  await p.setInputFiles('#movie','desktop/examples/satellite-ru.wav');
  await status();
  assert.ok(await p.locator('#channelRow').isHidden());
  console.log('Switch to mono resets channel');
}).catch(e=>{console.error(e);process.exitCode=1});
