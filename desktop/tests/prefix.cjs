// Optional real-audio browser test. Requires the public RU and EN test
// fixtures from research/fleurs.py --test. Never include these in the app.
const {session}=require('../../scripts/desktop-test.cjs');
const {change,polarity}=require('../../research/meaning.cjs');
const fs=require('node:fs'),assert=require('node:assert/strict');
function stamp(ms){
  return new Date(ms).toISOString().slice(11,23).replace('.',',');
}
function build(lang){
  const root='target/corpus/'+lang+'-test';
  const rows=JSON.parse(fs.readFileSync(root+'.json','utf8'));
  const selected=rows.filter(r=>r!==change(r,polarity));
  const handle=fs.openSync(root+'.pcm','r');
  const parts=[];
  let size=0,clean='',edited='';
  try{
    for(const [i,row] of selected.entries()){
      const start=Math.round(row.begin*16000),end=Math.round(row.finish*16000);
      const block=Buffer.alloc((end-start)*2);
      assert.equal(fs.readSync(handle,block,0,block.length,2*start),block.length);
      const heading=(i+1)+'\n'+stamp(Math.round(size/32))+' --> '+stamp(Math.round((size+block.length)/32))+'\n';
      clean+=heading+row.text+'\n\n';
      edited+=heading+change(row,polarity).text+'\n\n';
      parts.push(block,Buffer.alloc(12800));
      size+=block.length+12800;
    }
  }finally{fs.closeSync(handle)}
  const h=Buffer.alloc(44);
  h.write('RIFF');h.writeUInt32LE(size+36,4);h.write('WAVEfmt ',8);h.writeUInt32LE(16,16);
  h.writeUInt16LE(1,20);h.writeUInt16LE(1,22);h.writeUInt32LE(16000,24);
  h.writeUInt32LE(32000,28);h.writeUInt16LE(2,32);h.writeUInt16LE(16,34);
  h.write('data',36);h.writeUInt32LE(size,40);
  return {wav:Buffer.concat([h,...parts]),clean,edited,count:selected.length};
}
session(async p=>{
  let requests=0;
  p.on('request',r=>{if(r.url().endsWith('/listen'))requests++});
  for(const lang of ['ru','en']){
    const {wav,clean,edited,count}=build(lang);
    await p.selectOption('#voice',lang);
    await p.setInputFiles('#movie',{name:lang+'.wav',mimeType:'audio/wav',buffer:wav});
    const markedLines=async selector=>{
      const button=p.getByRole('button',{name:selector});
      if(!await button.count())return null;
      await button.click();
      const found=new Set();
      for(;;){
        const labels=await p.locator('#notes .finding b').allTextContents();
        for(const label of labels){
          const number=label.match(/^#(\d+) /)?.[1];
          if(number)found.add(Number(number));
        }
        const next=p.locator('#notes .pager').first().getByRole('button',{name:'Дальше'});
        if(!await next.count()||await next.isDisabled())break;
        await next.click();
      }
      return [...found];
    };
    const scan=async(name,text)=>{
      await p.setInputFiles('#subtitle',{name:name+'.srt',mimeType:'text/plain',buffer:Buffer.from(text)});
      await p.click('#scan');
      await p.waitForSelector('#notes h2');
      const all=await markedLines(/^Слова /);
      const priority=await markedLines(/^Сначала важное /);
      const risk=await markedLines(/^Числа и отрицания /)||[];
      return {all,priority,risk};
    };
    const before=await scan('reference',clean);
    const total=requests;
    const after=await scan('reversal',edited);
    assert.equal(requests,total);
    const added=after.risk.filter(i=>!before.risk.includes(i));
    assert.ok(after.all&&after.risk.every(i=>after.all.includes(i)));
    if(after.priority)assert.ok(after.risk.every(i=>after.priority.includes(i)));
    const sample={lang,count,original:before.risk.length,marked:after.risk.length,added:added.length,
      full:after.all.length,priority:after.priority?.length??null,
      outsideRisk:after.all.filter(i=>!after.risk.includes(i))};
    console.log(JSON.stringify(sample));
    assert.ok(added.length>0);
    assert.deepEqual(sample.outsideRisk,[]);
    assert.equal(after.risk.length,count);
    assert.equal(before.risk.length,lang==='ru'?2:3);
    await p.getByRole('button',{name:/^Числа и отрицания /}).click();
    const row=p.locator('#notes .finding').filter({hasText:new RegExp('#'+added[0]+' ')}).first();
    assert.ok(await row.locator('mark').count());
    await row.locator('.seek').click();
    await p.waitForFunction(()=>!document.querySelector('#film').paused);
    await p.click('#wipe');
  }
}).catch(e=>{console.error(e);process.exitCode=1});
