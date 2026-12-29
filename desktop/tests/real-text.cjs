// From the two public, continuous .webm recordings through three deliberate
// subtitle errors, an offline text review, human edits, export and re-open.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {session,check}=require('../../scripts/desktop-test.cjs');
const readCues=new Function(fs.readFileSync('gui/alignment.js','utf8')+'\nreturn readCues')();
const dir='target/connectors/';
const family=process.env.FAMILY||'chrome';
const info={
  ru:{duration:90,changes:[[3,'июня','июля'],[11,'не только','только'],[12,'рост','снижение']]},
  en:{duration:42,changes:[[5,'Hussein','James'],[6,'will','will not'],[11,'best','worst']]}
};
const sha=s=>createHash('sha256').update(s).digest('hex');
const canonical=s=>readCues(s).map(({index,start,end,text})=>({index,start,end,text}));
function fixture(lang){
  const {changes,duration}=info[lang];
  const video='target/asr/'+lang+'-'+duration+'.webm';
  const sub='target/asr/'+lang+'-real.srt';
  const original=fs.readFileSync(sub,'utf8'),clean=canonical(original);
  let mutated=original;
  for(const [idx,word,edit]of changes){
    const row=clean[idx-1];
    assert.equal(row.index,idx);
    assert.ok(row.text.includes(word));
    assert.equal(mutated.split(row.text).length,2);
    mutated=mutated.replace(row.text,row.text.replace(word,edit));
  }
  assert.deepEqual(canonical(mutated).flatMap((c,i)=>c.text===clean[i].text?[]:[c.index]),changes.map(r=>r[0]));
  return {original,clean,video,sub,mutated,changes};
}
async function test(p){
  let n=0;
  const calls=[],stats={};
  p.on('request',r=>{
    const path=new URL(r.url()).pathname;
    if(path==='/listen')n++;
    if(path.startsWith('/connectors/'))calls.push(path);
  });
  for(const lang of ['ru','en']){
    const ru=lang==='ru';
    if(!ru)await p.click('#lang');
    const phrase=(r,e)=>ru?r:e;
    const {original,clean,video,sub,mutated,changes}=fixture(lang);
    const old=n;
    const row=idx=>p.locator('.finding').filter({hasText:new RegExp('#'+idx+'\\b')});
    const captures=()=>p.locator('#summary .totals strong').innerText();
    const replace=async(data)=>{
      await p.setInputFiles('#subtitle',{name:'review-'+lang+'.srt',mimeType:'application/x-subrip',buffer:Buffer.from(data)});
      await p.click('#scan');
      await p.waitForSelector('#notes h2');
      assert.equal(await p.locator('#modelResult,.textNote').count(),0);
    };
    await check(p,video,sub,lang);
    assert.ok(n>old);
    const windows=n;
    const baseline=await captures();
    const before=[];
    for(const [idx] of changes){
      const existing=await row(idx).count();
      if(existing){
        console.log('Existing finding for #'+idx,(await row(idx).innerText()).slice(0,265));
        if(await row(idx).locator('.textQuery').count())before.push(idx);
      }
    }
    console.log('Baseline #',await p.locator('.finding').evaluateAll(els=>els.map(e=>[e.innerText.match(/#\d+/)?.[0],!!e.querySelector('.textQuery')])));
    if(before.length)console.log('Already disputed',before);
    await replace(mutated);
    const edited=await captures();
    console.log('Matching rows',baseline,'->',edited);
    assert.equal(parseInt(baseline)-parseInt(edited),3-before.length);
    const filters=p.locator('.filters button');
    await filters.filter({hasText:ru?/^Слова /:/^Words /}).click();
    const count=await p.locator('.textQuery').count();
    assert.ok(count>=3);
    for(const [idx]of changes)assert.equal(await row(idx).count(),1);
    await p.click('#askText');
    await p.waitForSelector('.modelItem');
    assert.equal(await p.inputValue('#modelProvider'),'builtin');
    assert.equal(await p.locator('.modelItem input:checked').count(),count);
    await p.click('.modelSend');
    await p.waitForSelector('#modelResult');
    assert.ok(await p.locator('#save').isDisabled());
    await filters.filter({hasText:ru?/Послушать ещё раз/:/Listen again/}).click();
    const flagged=await p.locator('.finding .textNote').count();
    for(const [idx] of changes){
      const note=row(idx).locator('.textNote');
      assert.equal(await note.count(),1);
      assert.match(await note.innerText(),ru?/Сверить на слух/:/Listen closely/);
    }
    await row(changes[0][0]).evaluate(el=>el.scrollIntoView({block:'center'}));
    await p.screenshot({path:dir+family+'-continuous-'+lang+'.png'});
    for(const [idx]of changes){
      const current=row(idx);
      await current.getByRole('button',{name:phrase('Исправить','Edit'),exact:true}).click();
      await current.locator('textarea').fill(clean[idx-1].text);
      await current.getByRole('button',{name:phrase('Применить','Apply'),exact:true}).click();
    }
    await p.click('#audit');
    await p.waitForSelector('#draft');
    assert.ok((await p.innerText('#draft')).includes(baseline));
    const pending=p.waitForEvent('download');
    await p.click('#save');
    const saved=await pending;
    const fixed=fs.readFileSync(await saved.path(),'utf8');
    assert.deepEqual(canonical(fixed),clean);
    await replace(fixed);
    assert.equal(await captures(),baseline);
    assert.equal(n,windows);
    assert.ok(await p.locator('#save').isDisabled());
    const report=stats[lang]={baseline,edited,before,words:count,flagged,checked:changes.map(c=>c[0]),
      original:sha(original),video:sha(fs.readFileSync(video)),mutated:sha(mutated),fixed:sha(fixed),
      requests:windows-old,extraRequests:n-windows};
    console.log(lang,'continuous',baseline,edited,flagged,count,report.fixed);
    await p.click('#wipe');
  }
  assert.ok(calls.every(c=>c==='/connectors/providers'));
  fs.writeFileSync(dir+family+'-continuous.json',JSON.stringify(stats)+'\n');
}
if(require.main===module)session(test).catch(e=>{console.error(e);process.exitCode=1});
module.exports={fixture};
