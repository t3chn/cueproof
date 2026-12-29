// The binary under test must have the UI and Whisper but no ONNX runtime.
const {session}=require('../../scripts/desktop-test.cjs');
const assert=require('node:assert/strict');
session(async p=>{
  await p.click('#hearDemo');
  await p.waitForSelector('#notes h2');
  const summary=await p.locator('#summary').innerText();
  console.log(summary);
  assert.match(summary,/только Whisper/);
  assert.ok(await p.locator('#verify').isHidden());
  assert.equal(await p.locator('.again').count(),0);
  assert.equal(await p.locator('.bulk').count(),0);
  assert.ok(await p.locator('#wave').isVisible());
  assert.doesNotMatch(await p.locator('#notes').innerText(),/обе модели/i);
  assert.ok(await p.locator('#scan').isEnabled());
}).catch(e=>{console.error(e);process.exitCode=1});
