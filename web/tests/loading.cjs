// Select the built-in sample before the model has finished loading. A
// truncated local copy should fail visibly, without offering a draft.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const {session}=require('./session.cjs');
session(async(p,meta)=>{
  await p.addInitScript(()=>{
    const watch=new MutationObserver(()=>{
      if(document.querySelector('#boot.reading')&&document.querySelector('#hearDemo')){
        watch.disconnect();
        window.early=performance.now();
        document.querySelector('#hearDemo').click();
      }
    });
    watch.observe(document,{subtree:true,attributes:true,attributeFilter:['class']});
  });
  await p.reload({waitUntil:'domcontentloaded',timeout:90000});
  meta.queue=await p.evaluate(()=>({early:window.early,full:performance.getEntriesByName('cueproof-ready')[0]?.startTime}));
  assert.ok(meta.queue.early<meta.queue.full);
  await p.waitForSelector('#notes .finding',{timeout:90000});
  assert.equal(await p.locator('#notes .finding').count(),3);
  await p.click('#wipe');
  const dir=fs.mkdtempSync(path.join(process.env.CUEPROOF_QA_DIR,'truncated-'));
  const copy=path.join(dir,'incomplete.html');
  try{
    const fd=fs.openSync(process.env.CUEPROOF_WEB,'r');
    const start=Buffer.alloc(16*1024*1024);
    try{assert.equal(fs.readSync(fd,start,0,start.length,0),start.length)}finally{fs.closeSync(fd)}
    assert.ok(start.includes('cueBundle.ready()</script>'));
    fs.writeFileSync(copy,start,{flag:'wx'});
    await p.goto(pathToFileURL(copy).href,{waitUntil:'domcontentloaded'});
    await p.waitForSelector('#boot[role="alert"]');
    assert.match(await p.innerText('#boot'),/скачался целиком|download finished/iu);
    assert.equal(await p.isVisible('#scan'),false);
    assert.equal(await p.isVisible('#save'),false);
    assert.equal(await p.locator('.draftLine').count(),0);
    console.log('Early sample completed. Partial download failed visibly.',meta.queue);
    await p.goto('about:blank');
  }finally{fs.rmSync(copy,{force:true});fs.rmdirSync(dir)}
}).catch(e=>{console.error(e.stack.slice(0,600));process.exitCode=1});
