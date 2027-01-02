// Fault injection restricted to a disposable browser. The on-disk package,
// fixture and model remain unchanged.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {session}=require('./session.cjs');
const out=process.env.CUEPROOF_QA_DIR;
session(async(p,meta)=>{
  await p.evaluate(()=>{
    window.inject={count:0,corrupt:1,broken:0};
    const send=Worker.prototype.postMessage;
    Worker.prototype.postMessage=function(data,...args){
      if(data?.init?.giga&&++inject.count===inject.corrupt){
        inject.broken++;
        // The protobuf now lives separately from its external initializer
        // buffer. Corrupt its header, not unused bytes of the old container.
        new Uint8Array(data.init.graph).fill(255,0,64);
      }
      return send.call(this,data,...args);
    };
  });
  await p.click('#create');
  await p.setInputFiles('#movie','desktop/tests/fixtures/ru.webm');
  await p.selectOption('#voice','ru');
  await p.click('#scan');
  await p.waitForFunction(()=>/запустить распознавание/.test(document.querySelector('#status').innerText));
  assert.equal(await p.locator('.draftLine').count(),0);
  assert.equal(await p.isVisible('#save'),false);
  assert.equal(await p.evaluate(()=>inject.broken),1);
  // Also damage a real compressed weight member. Force the serial retry
  // to see the same bad bytes. Do not poison the original model on disk.
  await p.evaluate(async()=>{
    const original=cueBundle.resources.giga;
    const pos=Math.floor(original.size/2);
    const byte=new Uint8Array(await original.slice(pos,pos+1).arrayBuffer());
    byte[0]^=128;
    inject.original=original;
    cueBundle.resources.giga=new Blob([original.slice(0,pos),byte,original.slice(pos+1)]);
  });
  await p.click('#scan');
  await p.waitForFunction(()=>!document.querySelector('#scan').disabled&&
    /запустить распознавание/.test(document.querySelector('#status').innerText));
  assert.equal(await p.locator('.draftLine').count(),0);
  assert.equal(await p.isVisible('#save'),false);
  await p.evaluate(()=>{
    cueBundle.resources.giga=inject.original;
    delete inject.original;
  });
  await p.click('#scan');
  await p.waitForSelector('.draftTitle');
  assert.match(await p.innerText('#notes'),/спутник/iu);
  await p.click('#wipe');
  console.log('Bad graph and damaged model member refused. The original model still works.');
  if(meta.env.memory<8||!meta.env.memory||meta.env.cores<6)return;
  // One active model is already warm. Simulate failure of the next one.
  await p.evaluate(()=>{inject.corrupt=inject.count+1});
  await p.setInputFiles('#movie',path.join(process.env.MEDIA,'ru-minute.wav'));
  await p.click('#scan');
  await p.waitForSelector('.draftTitle',{timeout:120000});
  const pending=p.waitForEvent('download');
  await p.click('#save');
  const saved=path.join(out,'recovered.srt');
  await (await pending).saveAs(saved);
  meta.inject=await p.evaluate(()=>window.inject);
  assert.equal(meta.inject.broken,2);
  assert.deepEqual(fs.readFileSync(saved),fs.readFileSync(path.join(process.env.REFERENCE,'02-ru-minute.srt')));
  console.log('One parallel instance failed. Recovered all windows in order and byte-identical SRT.');
}).catch(e=>{console.error(e.stack.slice(0,600));process.exitCode=1});
