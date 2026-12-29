// Explicit local Codex CLI discovery in the installed Mac app. No text requests.
// The CLI checks sign-in status and reads the catalog shipped in the binary.
const assert=require('node:assert/strict'),fs=require('node:fs');
const {session}=require('../scripts/desktop-test.cjs');
assert.equal(process.argv[3],'--verify-local-catalog');
const out='target/session-29/final';
session(async p=>{
  const received=[];
  p.setDefaultTimeout(30000);
  await p.route('**/connectors/*',route=>{
    const r=route.request(),kind=new URL(r.url()).pathname.split('/').at(-1);
    received.push(kind);
    if(kind==='providers'||kind==='models'&&r.postData()==='{"provider":"codex"}')return route.continue();
    return route.abort();
  });
  const shot=name=>p.screenshot({path:out+'/ui/'+name+'.png',animations:'disabled',fullPage:true});
  await shot('Home-RU');
  await p.click('#options');
  await p.click('#slack-picker');
  await shot('Preferences-RU');
  await p.keyboard.press('Escape');
  await p.click('#options');
  await p.click('#modelOptions');
  await p.click('#modelProvider-picker');
  await shot('Providers-RU');
  await p.locator('.pickSearch').fill('Codex');
  await p.keyboard.press('Enter');
  await p.click('#listModels');
  await p.waitForFunction(()=>document.querySelector('#modelName')?.options.length>1);
  const count=await p.locator('#modelName option').count()-1;
  await p.click('#modelName-picker');
  await p.locator('.pickSearch').fill('6.2-sol');
  await p.getByRole('option',{name:'gpt-6.2-sol',exact:true}).waitFor();
  await shot('Search-RU');
  await p.getByRole('option',{name:'gpt-6.2-sol',exact:true}).click();
  assert.equal(await p.locator('#modelKey,#modelManual,#modelBase').count(),0);
  await p.click('.modelBack');
  await p.locator('dialog').waitFor({state:'detached'});
  assert.match(await p.innerText('#modelOptions'),/Codex/);
  await p.click('#modelOptions');
  await p.locator('#modelName-picker').waitFor();
  assert.equal(await p.inputValue('#modelName'),'gpt-6.2-sol');
  await p.keyboard.press('Escape');
  await p.locator('dialog').waitFor({state:'detached'});
  assert.deepEqual(received,['providers','models']);
  const stats={choices:count,selected:'gpt-6.2-sol',routes:received};
  fs.writeFileSync(out+'/bench/catalog.json',JSON.stringify(stats)+'\n');
  console.log('PASS local discovery, restored menu, no inference',count);
}).catch(e=>{console.error('Catalog check failed',e.name,e.stack?.match(/codex-catalog.cjs:(\d+)/)?.[1]);process.exitCode=1});
