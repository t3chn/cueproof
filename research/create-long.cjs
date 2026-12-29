// Usage: node research/create-long.cjs <exe> <new result directory> [--replay]
// The optional replay exercises only rendering and editing with saved speech.
const {session}=require('../scripts/desktop-test.cjs');
const {execFile}=require('node:child_process');
const {createHash}=require('node:crypto');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const readCues=Function(fs.readFileSync('gui/alignment.js','utf8')+'\nreturn readCues')();
const input='target/triage/small.mp4',cache='target/triage/latest-speech.json';
const dir=process.argv[3],replay=process.argv.includes('--replay');
const file=n=>path.join(dir,n);
fs.mkdirSync(dir);
async function sha(file){
  const hash=createHash('sha256');
  for await(const bytes of fs.createReadStream(file))hash.update(bytes);
  return hash.digest('hex');
}
session(async(p,app)=>{
  const record={replay,inputBytes:fs.statSync(input).size,sha256:await sha(input),appPeakKiB:0,windows:0};
  const snap=n=>p.screenshot({path:file(n+'.png'),animations:'disabled'});
  const save=async n=>{
    const pending=p.waitForEvent('download');
    await p.click('#save');
    await (await pending).saveAs(file(n+'.srt'));
    return readCues(new TextDecoder('utf-8',{fatal:true}).decode(fs.readFileSync(file(n+'.srt'))));
  };
  p.context().on('request',r=>{if(r.url().endsWith('/listen'))record.windows++});
  await p.click('#create');await p.selectOption('#voice','en');
  if(replay){
    await p.evaluate(data=>{
      const real=desk.decode;
      desk.decode=(params,...args)=>params.action==='scan'?Promise.resolve({...data,peaks:new Uint8Array(256)}):real(params,...args);
    },JSON.parse(fs.readFileSync(cache,'utf8')));
  }
  let sampling=false;
  const timer=setInterval(()=>{
    if(sampling||process.platform==='win32')return;
    sampling=true;
    execFile('ps',['-o','rss=','-p',String(app.pid)],(err,str)=>{
      if(!err&&+str>0)record.appPeakKiB=Math.max(record.appPeakKiB,+str);
      sampling=false;
    });
  },500);
  try{
    const start=performance.now();
    await p.setInputFiles('#movie',input);
    await p.waitForSelector('#scan:enabled');
    record.openMs=Math.round(performance.now()-start);
    await p.click('#scan');
    const log=setInterval(async()=>{
      const status=await p.innerText('#status').catch(()=>'');
      console.log(record.windows,record.appPeakKiB,status);
    },30000);
    try{
      await p.waitForFunction(()=>document.querySelector('.draftLine')||
        document.querySelector('#wipe').textContent==='Очистить'&&document.querySelector('#status').innerText,
        null,{timeout:1800000});
    }finally{clearInterval(log)}
    record.openToReadyMs=Math.round(performance.now()-start);
    assert.equal(await p.innerText('#status'),'');
    assert.equal(await p.locator('.draftLine').count(),30);
    assert.ok(replay?record.windows===0:record.windows>800);
    record.summary=await p.innerText('#summary');
    const requests=record.windows;
    const saveAt=performance.now();
    const original=await save('draft');
    record.downloadAndParseMs=Math.round(performance.now()-saveAt);
    record.lines=original.length;
    assert.ok(original.length>=3000&&original[0].start<2000&&original.at(-1).end>18480000);
    let end=0;
    for(const row of original){
      assert.ok(row.start>=end&&row.end>row.start&&row.end-row.start<=6500&&row.end<=18484480);
      const lines=row.text.split('\n');
      assert.ok(lines.length<=2&&lines.every(l=>l&&Array.from(l).length<=42));
      end=row.end;
    }
    record.lastMs=end;
    record.draftHash=await sha(file('draft.srt'));
    await snap('ready');
    console.log('Ready',record.lines,record.lastMs,record.openToReadyMs,record.summary);
    await p.click('[data-queue=priority]');
    assert.match(await p.innerText('#notes'),/нескольких словах/);
    assert.equal(await p.locator('.draftLine:not(.priorityLine)').count(),0);
    record.markedOnFirstPage=await p.locator('.draftLine .wordAudio').count();
    assert.ok(record.markedOnFirstPage>0);
    const filtered=await save('filtered');
    assert.deepEqual(filtered,original);
    await snap('priority');
    await p.click('[data-queue=all]');
    await p.locator('.pager').first().getByText('Дальше',{exact:true}).click();
    assert.equal(await p.locator('.cueNumber').first().innerText(),'#31');
    const target=original.at(-1),needle=target.text.replace(/\s+/gu,' ');
    const searchAt=performance.now();
    await p.locator('.draftSearch').fill(needle);
    await p.waitForFunction(n=>document.querySelector('.cueNumber')?.innerText==='#'+n,original.length);
    record.searchMs=Math.round(performance.now()-searchAt);
    assert.equal(await p.locator('.draftLine').count(),1);
    assert.equal(await p.locator('.draftLine .lineText').textContent(),target.text);
    await p.locator('.draftSearch').fill('');
    await p.locator('#peaks').press('End');
    await p.waitForFunction(()=>document.querySelector('#film').currentTime>18480);
    await p.locator('#peaks').press('Enter');
    const last=p.locator('.draftLine').last();
    assert.equal(await last.locator('.cueNumber').innerText(),'#'+original.length);
    await last.locator('.seek').click();
    await p.waitForFunction(()=>document.querySelector('#caption').textContent);
    await p.locator('#film').evaluate(v=>v.pause());
    await snap('last');
    await last.locator('.editLine').click();
    const updated='[edited] '+target.text;
    await last.locator('textarea').fill(updated);
    await last.locator('.apply').click();
    const edited=await save('edited');
    assert.equal(edited.at(-1).text,updated);
    assert.deepEqual(edited.slice(0,-1),original.slice(0,-1));
    const audit=performance.now();
    await p.click('#audit');
    await p.waitForSelector('#draftBack');
    record.recheckMs=Math.round(performance.now()-audit);
    record.matching=await p.innerText('#summary .totals strong');
    await p.click('#draftBack');
    await p.waitForSelector('.draftTitle');
    const returned=await save('returned');
    assert.deepEqual(returned,edited);
    await p.click('#listen');
    await p.setInputFiles('#subtitle',file('edited.srt'));
    await p.click('#scan');
    await p.waitForSelector('#summary .totals strong');
    assert.equal(await p.innerText('#summary .totals strong'),record.matching);
    record.extraWindows=record.windows-requests;
    assert.equal(record.extraWindows,0);
    assert.equal(await sha(input),record.sha256);
    record.complete=true;
  }catch(error){
    console.log('Status',await p.innerText('#status').catch(()=>''),await p.innerText('#progressNote').catch(()=>''));
    await snap('problem').catch(()=>{});
    throw error;
  }finally{
    clearInterval(timer);
    fs.writeFileSync(file('result.json'),JSON.stringify(record,null,2)+'\n');
    console.log(JSON.stringify(record));
  }
}).catch(e=>{console.error(e);process.exitCode=1});
