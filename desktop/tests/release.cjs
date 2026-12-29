// Check real recorded speech and a separate text-only track in a fresh browser.
const {session}=require('../../scripts/desktop-test.cjs');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {readCues}=new Function(fs.readFileSync('gui/alignment.js','utf8')+'\nreturn {readCues}')();
const fixture=name=>path.join('desktop/tests/fixtures',name);
const output=process.env.CUEPROOF_QA_DIR||'target/desktop';
const hash=f=>createHash('sha256').update(fs.readFileSync(f)).digest('hex');

session(async p=>{
  const scans=[];
  p.on('response',response=>{
    if(response.url().endsWith('/listen'))scans.push(response.json());
  });
  async function download(name){
    const pending=p.waitForEvent('download');
    await p.click('#save');
    const result=await pending;
    assert.match(result.suggestedFilename(),/\.srt$/i);
    const file=path.join(output,name+'.srt');
    await result.saveAs(file);
    const text=new TextDecoder('utf-8',{fatal:true}).decode(fs.readFileSync(file));
    const cues=readCues(text);
    assert.ok(cues.length);
    let last=0;
    for(const [i,line] of cues.entries()){
      assert.equal(line.index,i+1);
      assert.ok(line.start>=last && line.start<line.end);
      last=line.end;
    }
    return {file,text,cues};
  }
  for(const lang of ['ru','en']){
    if(lang==='en')await p.click('#lang');
    const create=p.locator('#create');
    const check=p.locator('#listen');
    assert.equal(await create.textContent(),lang==='ru'?'Создать субтитры':'Create subtitles');
    assert.equal(await check.textContent(),lang==='ru'?'Проверить субтитры':'Check subtitles');
    await create.click();
    const media=fixture(lang+'.webm');
    const original=hash(media);
    const count=scans.length;
    await p.setInputFiles('#movie',media);
    await p.selectOption('#voice',lang);
    assert.equal(await p.isVisible('#subtitle'),false);
    await p.click('#scan');
    await p.waitForSelector('.draftTitle');
    const draft=await download(lang+'-created');
    await p.locator('.draftLine .seek').first().click();
    await p.waitForFunction(()=>!document.querySelector('#film').paused);
    await p.locator('#film').evaluate(v=>v.pause());
    assert.match(draft.text,lang==='ru'?/спутник/iu:/satellite/i);
    assert.ok(draft.cues.every(c=>c.end-c.start<=6500 && c.end<=8000));
    assert.ok(scans.length>count);
    for(const result of await Promise.all(scans.slice(count))){
      assert.equal(result.fallback,false,'Fast offline engine should be available');
      assert.ok(result.words.length>0);
    }
    const first=scans.length;
    await p.click('#audit');
    await p.waitForSelector('#draftBack');
    assert.equal(scans.length,first,'Draft check should reuse its transcript');
    await p.click('#draftBack');
    await p.waitForSelector('.draftTitle');
    assert.equal((await download(lang+'-returned')).text,draft.text);
    await p.click('#wipe');
    await check.click();
    await p.setInputFiles('#movie',media);
    await p.setInputFiles('#subtitle',draft.file);
    await p.selectOption('#voice',lang);
    await p.click('#scan');
    await p.waitForSelector('#summary .totals strong');
    assert.equal(await p.innerText('#summary .totals strong'),draft.cues.length+' / '+draft.cues.length);
    assert.equal(hash(media),original);
    await p.click('#wipe');
    console.log(lang,'video to UTF-8 SRT, fast ASR, cached check, export and fresh import OK',draft.cues.length);
  }
  const count=scans.length;
  await p.click('#create');
  await p.setInputFiles('#movie',fixture('silent.mp4'));
  await p.click('#extract');
  await p.waitForSelector('.draftTitle');
  const track=await download('text-only');
  assert.deepEqual(track.cues,readCues(fs.readFileSync(fixture('inside.srt'),'utf8')));
  assert.equal(scans.length,count,'A text track requires no ASR');
  console.log('Silent MP4 text extraction OK, 2 cues and no ASR');
}).catch(e=>{console.error(e);process.exitCode=1});
