// Check the optional post-credits link without contacting the external site.
const {session}=require('../../scripts/desktop-test.cjs');
const assert=require('node:assert/strict');

session(async p=>{
  await p.evaluate(()=>{
    window.opened=[];
    window.open=(...args)=>{window.opened.push(args);return null};
  });
  const calls=()=>p.evaluate(()=>window.opened);
  const summary=p.locator('.credits summary');
  const link=p.getByRole('link',{name:/heurema\.dev/});
  assert.equal(await link.count(),0);
  await summary.press('Enter');
  assert.equal(await p.locator('.credits pre').isVisible(),true);
  await p.keyboard.press('Tab');
  assert.equal(await link.evaluate(el=>el===document.activeElement),true);
  assert.match(await link.getAttribute('aria-label'),/новой вкладке/);
  assert.equal(await p.isVisible('.endCredit>span'),true);
  await link.hover();
  await link.evaluate(el=>el.click());
  assert.deepEqual(await calls(),[]);
  const destination=['https://heurema.dev','_blank','noopener,noreferrer'];
  await link.press('Enter');
  assert.deepEqual(await calls(),[destination]);
  await p.click('#lang');
  await p.click('#create');
  await p.click('#diff');
  await p.click('#listen');
  assert.equal(await link.count(),1);
  assert.match(await link.getAttribute('aria-label'),/new tab/);
  assert.deepEqual(await calls(),[destination]);
  await link.click();
  assert.deepEqual(await calls(),[destination,destination]);
  await summary.click();
  assert.equal(await link.count(),0);
  console.log('Post-credits link OK: RU/EN, keyboard, pointer and explicit activation only');
}).catch(e=>{console.error(e);process.exitCode=1});
