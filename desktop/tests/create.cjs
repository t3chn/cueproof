// Usage: node desktop/tests/create.cjs <executable> <fixture folder> <new result folder> [--real]
const {session}=require('../../scripts/desktop-test.cjs');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {execFile}=require('node:child_process');
const {createHash}=require('node:crypto');
const {readCues}=new Function(fs.readFileSync('gui/alignment.js','utf8')+'\nreturn {readCues}')();
const fixtures=process.argv[3],out=process.argv[4];
const sample=name=>path.join(fixtures,name);
const results={browser:process.env.FAMILY||'chrome',real:[],extracted:[],appPeakKiB:null};
const sha=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
fs.mkdirSync(out);
const file=name=>path.join(out,name);
const normalize=s=>s.toLowerCase().replace(/ё/g,'е').match(/[\p{L}\p{N}]+/gu)?.join(' ')||'';
function verifyDraft(rows,duration){
  assert.ok(rows.length>0);
  let end=0;
  for(const row of rows){
    assert.ok(row.start>=end&&row.end>row.start&&row.end<=duration);
    assert.ok(row.end-row.start<=6500);
    const lines=row.text.split('\n');
    assert.ok(lines.length<=2&&lines.every(s=>s&&Array.from(s).length<=42));
    end=row.end;
  }
}
function compareTiming(rows,reference){
  const exact=[];
  for(const r of reference){
    const matching=rows.filter(c=>normalize(c.text)===normalize(r.text));
    if(matching.length===1&&reference.filter(x=>normalize(x.text)===normalize(r.text)).length===1){
      exact.push({index:r.index,start:matching[0].start-r.start,end:matching[0].end-r.end});
    }
  }
  const median=key=>exact.map(x=>Math.abs(x[key])).sort((a,b)=>a-b)[Math.floor(exact.length/2)];
  return {exactUniqueLines:exact.length,medianStartMs:median('start'),medianEndMs:median('end'),offsets:exact};
}
async function main(p,app){
  p.setDefaultTimeout(40000);
  let scans=0,checks=0,busy=false;
  p.context().on('request',r=>{
    if(!r.url().endsWith('/listen'))return;
    const config=JSON.parse(r.headers()['x-window']);
    if(config.pass==='scan')scans++;
    if(config.pass==='verify')checks++;
  });
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  const capture=async(name)=>p.screenshot({path:file(name+'.png'),animations:'disabled'});
  const visible=id=>p.isVisible('#'+id);
  const qty=()=>p.locator('.draftLine').count();
  const movie=async name=>p.setInputFiles('#movie',name);
  const uiReady=()=>p.waitForSelector('.draftTitle');
  const choose=lang=>p.selectOption('#voice',lang);
  const clear=()=>p.click('#wipe');
  const exportFile=async(name)=>{
    const pending=p.waitForEvent('download');
    await p.click('#save');
    const result=await pending;
    assert.match(result.suggestedFilename(),/\.srt$/);
    const dest=file(name+'.srt');
    await result.saveAs(dest);
    const raw=new TextDecoder('utf-8',{fatal:true}).decode(fs.readFileSync(dest));
    assert.ok(raw.endsWith('\n'));
    const rows=readCues(raw);
    assert.deepEqual(raw.trim().split('\n\n').map(x=>Number(x.split('\n')[0])),rows.map(r=>r.index));
    return {rows,raw,dest};
  };
  const recordPeak=()=>{
    if(busy||process.platform==='win32')return;
    busy=true;
    execFile('ps',['-o','rss=','-p',String(app.pid)],(err,out)=>{
      if(!err&&Number(out)>0)results.appPeakKiB=Math.max(results.appPeakKiB||0,Number(out));
      busy=false;
    });
  };
  const meter=setInterval(recordPeak,160);
  const fit=async()=>{
    const overflow=await p.evaluate(()=>{
      const bad=[];
      if(document.documentElement.scrollWidth>innerWidth+1)bad.push('page');
      for(const el of document.querySelectorAll('#modes button, .actions button, #tools button, .drop, .draftLine, .draftLine button, #embedded button')){
        const r=el.getBoundingClientRect();
        if(!r.width||!r.height)continue;
        if(r.left<-.5||r.right>innerWidth+.5)bad.push(el.id||el.className);
      }
      return bad;
    });
    assert.deepEqual(overflow,[]);
  };
  try{
    await capture('check-home');
    await p.click('#create');
    assert.equal(await p.getAttribute('#create','aria-pressed'),'true');
    assert.equal(await visible('subtitle'),false);
    await capture('create-home');
    for(const width of [320,390,565,760,920,1140,1280]){
      await p.setViewportSize({width,height:860});
      await fit();
      if(width===390)await capture('create-phone');
    }
    await p.click('#hearDemo');
    await uiReady();
    assert.ok(await qty());
    assert.match(await p.innerText('#notes'),/спутник/i);
    await capture('create-example');
    const demo=await exportFile('speech-demo');
    verifyDraft(demo.rows,5880);
    const initial=scans;
    await p.click('#audit');
    await p.waitForSelector('#draftBack');
    assert.equal(scans,initial);
    assert.match(await p.innerText('#summary'),/ту же расшифровку/);
    await p.click('#draftBack');
    await uiReady();
    assert.deepEqual((await exportFile('demo-restored')).rows,demo.rows);
    const initialLine=p.locator('.draftLine').first();
    await initialLine.locator('.editLine').click();
    await initialLine.locator('textarea').evaluate(t=>t.setSelectionRange(2,2));
    await initialLine.locator('.splitLine').click();
    assert.match(await initialLine.innerText(),/между словами/);
    await initialLine.locator('textarea').evaluate(t=>{
      const at=t.value.indexOf('вы используете');
      if(at<1)throw Error('No word boundary in the example');
      t.setSelectionRange(at,at);
    });
    await initialLine.locator('.splitLine').click();
    assert.equal(await qty(),2);
    await p.locator('.draftLine').last().locator('.editLine').click();
    await p.click('.removeLine');
    assert.equal(await qty(),1);
    await p.click('.restoreDraft');
    assert.equal(await qty(),2);
    const parts=await exportFile('split');
    verifyDraft(parts.rows,5880);
    assert.equal(parts.rows[0].end,parts.rows[1].start);
    assert.equal(parts.rows[0].start,demo.rows[0].start);
    assert.equal(parts.rows[1].end,demo.rows[0].end);
    await initialLine.locator('.editLine').click();
    await initialLine.locator('.mergeLine').click();
    const merged=await exportFile('merged');
    assert.equal(merged.rows.length,1);
    assert.equal(normalize(merged.rows[0].text),normalize(demo.rows[0].text));
    assert.equal(scans,initial);
    await clear();
    await p.click('#lang');
    await p.click('#hearDemo');
    await uiReady();
    assert.match(await p.innerText('#notes'),/satellite/i);
    await capture('create-example-en');
    await clear();
    await p.click('#lang');
    await movie(sample('quiet.wav'));
    await p.click('#scan');
    await p.waitForFunction(()=>document.querySelector('#status').innerText.includes('не распознаны'));
    assert.equal(await visible('save'),false);
    assert.equal(await qty(),0);
    await clear();
    console.log('Demo, reused transcript, empty speech OK');

    // Starting with a recording in check mode also provides a one-file path.
    await p.click('#listen');
    await movie(sample('gap.wav'));
    await p.waitForSelector('#scan:enabled');
    assert.match(await p.innerText('#scan'),/Создать/);
    await p.click('#scan');await uiReady();
    const gap=await exportFile('pause');
    verifyDraft(gap.rows,20880);
    assert.ok(gap.rows.some(r=>r.end<=6200)&&gap.rows.some(r=>r.start>=15000));
    assert.ok(gap.rows.every(r=>r.end<=6200||r.start>=15000));
    await capture('pause');
    await clear();
    await choose('en');
    await movie(sample('delayed-en.wav'));
    await p.click('#scan');await uiReady();
    const delayed=await exportFile('delayed');
    verifyDraft(delayed.rows,11660);
    assert.ok(delayed.rows[0].start>=4300);
    assert.match(delayed.raw,/satellite/i);
    await clear();
    console.log('Silent interval and leading delay OK');
    const reference=JSON.parse(fs.readFileSync(sample('expected.json'),'utf8'));
    for(const [media,expected] of Object.entries(reference)){
      const before=scans+checks;
      await movie(sample(media));
      await p.waitForSelector('#extract:enabled');
      assert.equal(await p.locator('#embeddedTrack option').count(),expected.length);
      if(media==='multi.mp4'){
        await p.click('#embeddedTrack-picker');
        await p.getByRole('option',{name:/Английский/}).click();
        assert.equal(await p.inputValue('#embeddedTrack'),'1');
        await capture('two-tracks');
      }
      for(let i=0;i<expected.length;i++){
        await p.selectOption('#embeddedTrack',String(i));
        await p.click('#extract');
        await p.waitForFunction(i=>document.querySelector('#summary small')?.dataset.language===(i===1?'eng':'rus')&&
          document.querySelector('#save:enabled'),i);
        const result=await exportFile(media+'-'+i);
        assert.deepEqual(result.rows,readCues(expected[i]));
        assert.equal(scans+checks,before);
        results.extracted.push({media,index:i,cues:result.rows.length});
        if(media==='muted.mp4'){
          assert.equal(await visible('audit'),false);
          await capture('no-audio');
        }
      }
      if(media==='multi.mp4'){
        await p.locator('.editLine').first().click();
        await p.locator('.draftLine textarea').fill('Edited embedded line.');
        await p.locator('.draftLine .apply').click();
        await choose('ru');
        assert.match(await p.innerText('#notes'),/Edited embedded line/);
        assert.equal((await exportFile('embedded-edited')).rows[0].text,'Edited embedded line.');
        assert.equal(scans+checks,before);
        await p.selectOption('#embeddedTrack','0');
        await p.click('#extract');
        await p.waitForFunction(()=>document.querySelector('#summary small')?.dataset.language==='rus'&&document.querySelector('#save:enabled'));
        await p.click('#audit');await p.waitForSelector('#draftBack');
        assert.ok(scans>before);
        await p.click('#draftBack');await uiReady();
      }
      await clear();
    }
    await movie(sample('styled.mkv'));
    await p.waitForSelector('#embeddedNote');
    assert.equal(await visible('extract'),false);
    assert.equal(await visible('save'),false);
    await clear();
    console.log('Five FFmpeg comparisons and unsupported styled subtitles OK');

    if(process.argv.includes('--real')){
      const cancelFile='target/asr/ru-90.webm';
      await choose('ru');await movie(cancelFile);
      const listening=p.context().waitForEvent('request',{predicate:r=>r.url().endsWith('/listen')});
      await p.click('#scan');await listening;
      await clear();
      await p.waitForSelector('#scan:enabled');
      assert.equal(await visible('progress'),false);
      assert.equal(await visible('save'),false);
      assert.equal(await qty(),0);
      await clear();
      console.log('Active scan cancelled, no partial export');

      for(const [lang,length] of [['ru',90],['en',42]]){
        const media='target/asr/'+lang+'-'+length+'.webm';
        const original='target/asr/'+lang+'-real.srt';
        const hash=sha(media),referenceHash=sha(original);
        if(lang==='en')await p.click('#lang');
        await choose(lang);
        const n=scans;
        const start=performance.now();
        await movie(media);
        await p.click('#scan');await uiReady();
        const elapsedMs=Math.round(performance.now()-start);
        assert.ok(scans>n);
        const cached=scans;
        await capture(lang+'-draft');
        const generated=await exportFile(lang+'-draft');
        verifyDraft(generated.rows,length*1000);
        assert.ok(generated.rows.length>5);
        const timing=compareTiming(generated.rows,readCues(fs.readFileSync(original,'utf8')));
        assert.ok(timing.exactUniqueLines>=2);
        assert.ok(timing.medianStartMs<500&&timing.medianEndMs<500);
        const warnings=await p.locator('.draftLine .warn').count();
        const metrics={lang,hash,referenceHash,seconds:length,elapsedMs,windows:cached-n,cues:generated.rows.length,
          warnings,timing,sha256:sha(generated.dest)};
        results.real.push(metrics);
        const first=p.locator('.draftLine').first();
        await first.locator('.seek').click();
        await p.waitForFunction(()=>document.querySelector('#caption').textContent.length>0,{},{timeout:6000});
        await p.locator('#film').evaluate(e=>e.pause());
        assert.equal(await p.locator('#caption').textContent(),generated.rows[0].text);
        for(const name of ['listen','fast']){
          const button=p.locator('#summary [data-queue="'+name+'"]');
          if(!await button.count())continue;
          const count=Number((await button.innerText()).split(' ').at(-1));
          await button.click();
          assert.equal(await qty(),count);
          assert.equal(await p.locator('.draftLine .warn').count(),count);
          await p.locator('#summary [data-queue="all"]').click();
          metrics[name]=count;
        }
        if(lang==='en'&&warnings){
          const word=p.locator('.draftLine .wordAudio').first();
          metrics.clips=await p.locator('.draftLine .wordAudio').count();
          assert.ok(metrics.clips>0);
          assert.deepEqual(await p.locator('.draftLine .lineText').allTextContents(),generated.rows.map(c=>c.text));
          await word.click();
          await p.waitForFunction(()=>!document.querySelector('#film').paused,null,{timeout:4000});
          const from=await p.locator('#film').evaluate(el=>el.currentTime);
          await p.waitForFunction(()=>document.querySelector('#film').paused,null,{timeout:5000});
          const to=await p.locator('#film').evaluate(el=>el.currentTime);
          assert.ok(to>from&&to-from<3,'Play the underlined word with a short margin');
          metrics.clipMs=Math.round(1000*(to-from));
          const candidate=p.locator('.draftLine').filter({has:p.locator('.warn')}).first();
          const old=checks;
          await candidate.locator('.lineWhisper').click();
          await candidate.locator('.draftReading').waitFor();
          assert.equal(checks,old+1);
          assert.equal(scans,cached);
          assert.equal((await exportFile('en-verified')).raw,generated.raw);
        }
        await first.locator('.editLine').click();
        const box=first.locator('textarea');
        const originalText=await box.inputValue();
        const value=originalText+(lang==='ru'?' [правка]':' [edited]');
        await box.fill(value);
        const time=first.locator('input').last();
        const end=await time.inputValue();
        await time.fill('00:00:21,000');
        await first.locator('.apply').click();
        assert.ok(await box.isVisible());
        assert.ok(await p.isDisabled('#save'));
        await time.fill(end);
        await first.locator('.apply').click();
        assert.equal(await first.locator('.lineText .wordAudio').count(),0);
        assert.equal(await first.locator('.lineText').textContent(),value);
        await first.locator('.editLine').click();
        assert.equal(await box.inputValue(),value);
        await box.fill(originalText);
        await first.locator('.apply').click();
        await first.locator('.undoLine').click();
        assert.equal(await first.locator('.lineText').textContent(),originalText);
        await first.locator('.editLine').click();
        await box.fill(value);
        await first.locator('.apply').click();
        let dialog=false;
        p.once('dialog',async d=>{dialog=true;await d.dismiss()});
        await clear();
        assert.ok(dialog);
        assert.equal(await first.locator('.lineText').textContent(),value);
        const edited=await exportFile(lang+'-edited');
        assert.equal(edited.rows[0].text,value);
        assert.deepEqual(edited.rows.slice(1),generated.rows.slice(1));
        await p.click('#audit');await p.waitForSelector('#draftBack');
        assert.equal(scans,cached);
        await capture(lang+'-check');
        const matched=await p.locator('#summary .totals strong').innerText();
        assert.ok(parseInt(matched)<generated.rows.length);
        await p.click('#draftBack');await uiReady();
        assert.equal((await exportFile(lang+'-returned')).raw,edited.raw);
        await p.click('#listen');
        await p.setInputFiles('#subtitle',edited.dest);
        await p.click('#scan');await p.waitForSelector('#notes h2');
        assert.equal(await p.locator('#summary .totals strong').innerText(),matched);
        assert.equal(scans,cached);
        metrics.extraScans=scans-cached;
        assert.equal(sha(media),hash);
        assert.equal(sha(original),referenceHash);
        console.log('Real input, edit, check, return, re-import',lang,length,elapsedMs,metrics.cues,matched,metrics.extraScans);
        await clear();await p.click('#create');
      }
    }
    assert.deepEqual(errors,[]);
    results.complete=true;
  }catch(err){
    await capture('failure').catch(()=>{});
    console.log('Status',await p.innerText('#status').catch(()=>''),await p.innerText('#progressNote').catch(()=>''));
    console.log('Page errors',errors);
    throw err;
  }finally{
    clearInterval(meter);
    fs.writeFileSync(file('result.json'),JSON.stringify(results,null,2)+'\n');
    console.log('Native app sampled peak KiB',results.appPeakKiB);
  }
}
session(main).catch(e=>{console.error(e);process.exitCode=1});
