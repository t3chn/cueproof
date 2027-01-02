// Run from the repository root with node --test desktop/tests/drafting.cjs.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const src=['alignment','subtitles','embedded','draft-edit'].map(x=>fs.readFileSync('gui/'+x+'.js','utf8')).join('\n');
const {readCues,inspectSpeech,numberReadings,generate,embeddedText,draftEdit}=new Function(src+'\nreturn {readCues,inspectSpeech,numberReadings,generate:subtitleDrafts.generate,embeddedText,draftEdit}')();
const word=(word,start,end,conf=.95)=>({word,start,end,conf});
function stamp(t){
  return [Math.floor(t/3600000),Math.floor(t/60000)%60,Math.floor(t/1000)%60].map(n=>String(n).padStart(2,'0')).join(':')+','+String(t%1000).padStart(3,'0');
}
function validate(rows,ms){
  assert.ok(rows.length>0);
  let end=0;
  for(const [i,row] of rows.entries()){
    assert.equal(row.index,i+1);
    assert.ok(Number.isSafeInteger(row.start)&&Number.isSafeInteger(row.end));
    assert.ok(row.start>=end&&row.start<row.end&&row.end<=ms);
    assert.ok(row.end-row.start<=6500);
    assert.ok(row.text.split('\n').length<=2);
    for(const line of row.text.split('\n'))assert.ok(line.length&&Array.from(line).length<=42);
    end=row.end;
  }
  const srt=rows.map(r=>r.index+'\n'+stamp(r.start)+' --> '+stamp(r.end)+'\n'+r.text+'\n').join('\n');
  assert.deepEqual(readCues(new TextDecoder('utf8',{fatal:true}).decode(Buffer.from(srt))),
    rows.map(({text,start,end,index})=>({text,start,end,index})));
}
test('silent and unusable clocks do not produce a plausible subtitle',()=>{
  assert.throws(()=>generate({words:[],duration:9}),/silent/);
  assert.throws(()=>generate({words:[word('x',2,3)],duration:2}),/timing/);
  assert.throws(()=>generate({words:[word('x',1,NaN)],duration:2}),/timing/);
  assert.throws(()=>generate({words:[word('x',-1,1)],duration:2}),/timing/);
  assert.throws(()=>generate({words:[word('x --> y',1,2)],duration:2}),/capacity/);
});
test('formatted numerals, punctuation and pauses keep their original timeline',()=>{
  const words=[word('семь',1,1.32),word('тысяч',1.34,1.85),word('здесь',58,58.2,.2)];
  const formatted=[word('7000.',1,1.88),word('Здесь!',58,58.2)];
  const rows=generate({words,formatted,duration:99,audioEnd:58.22});
  validate(rows,58220);
  assert.deepEqual(rows.map(r=>r.text),['7000.','Здесь!']);
  assert.ok(rows[0].end<2500&&rows[1].start>57900);
  assert.ok(rows[1].flags.includes('confidence'));
});
test('keep the spoken percentage and flag it if the formatter lost the unit',()=>{
  const scan=(spoken,printed)=>{
    const raw=spoken.split(' '),fmt=printed.split(' ');
    const clip=(items,i)=>{
      const step=1/(items.length-2);
      return i===0?word(items[i],0,.3):i===items.length-1?word(items[i],1.6,2):
        word(items[i],.4+(i-1)*step,.4+i*step);
    };
    const result=generate({words:raw.map((_,i)=>clip(raw,i)),formatted:fmt.map((_,i)=>clip(fmt,i)),duration:3});
    validate(result,3000);
    assert.equal(result.length,1);
    return result[0];
  };
  for(const [raw,shown,expected] of [
    ['paid thirty percent today','Paid 30 cent today.','Paid thirty percent today.'],
    ['paid sixty percent today','Paid 60rcet today.','Paid sixty percent today.'],
    ['ставка двадцать процентов годовых','Ставка 20 годовых.','Ставка двадцать процентов годовых.'],
  ]){
    const row=scan(raw,shown);
    assert.equal(row.text,expected);
    assert.ok(row.priority&&row.flags.includes('confidence'));
  }
  for(const [raw,shown] of [
    ['paid thirty percent today','Paid 30% today.'],
    ['paid thirty cents today','Paid 30 cents today.'],
    ['paid thirty percent today','Paid 40 today.'],
    ['paid thirty percent today','Paid 30 yesterday.'],
  ])assert.equal(scan(raw,shown).text,shown);
});
test('recover a single spelled-out number only from a matching hybrid token',()=>{
  function compose(spoken,printed,offset=0){
    const words=[word('мы',0,.22),word(spoken,.3,.75),word('здесь',.86,1.14)];
    const formatted=[word('Мы',0,.22),word(printed,.3+offset,.75+offset),word('здесь.',.86,1.14)];
    const original=structuredClone({words,formatted});
    const rows=generate({words,formatted,duration:1.5});
    assert.deepEqual({words,formatted},original);
    validate(rows,1500);
    return {...rows[0],text:rows.map(cue=>cue.text).join(' ')};
  }
  for(const [spoken,printed,tail] of [
    ['четвертое','чев4т-е,',','],['пятое','п5-е',''],['двух','д2х',''],
    ['тремя','т3я.','.'],['forty','4t0',''],['eight','e8t!','!']
  ]){
    const cue=compose(spoken,printed);
    assert.equal(cue.text,'Мы '+spoken+tail+' здесь.');
    assert.ok(cue.flags.includes('confidence')&&cue.priority);
  }
  for(const [spoken,printed,offset] of [
    ['пятое','5-е'],['пятое','п6-е'],['пятое','п05-е'],['пятое','п5-е',.095],
    ['пятое','П5-е'],['пятое','з5-е'],['два','д2х'],['двух','2х'],
    ['два','2м'],['два','+д2а'],['три','-т3и'],['forty','40kg'],
    ['two','B2B'],['two','H2O'],['two','2o'],['eight','8th'],['eight','e8-99t'],
    ['eight','E8T'],['four','4K'],['forty','4t1']
  ])assert.equal(compose(spoken,printed,offset).text,'Мы '+printed+' здесь.');
});
test('review a restored amount without trusting a changed figure, unit or sign',()=>{
  const words=['grew','by','eight','percent','since','two','thousand','and','eight']
    .map((w,i)=>word(w,i*.3,i*.3+.23));
  const formatted=[...words.slice(0,2),word('e8gt',.6,.83),...words.slice(3,5),word('2008.',1.5,2.63)];
  const speech={words,formatted,duration:3};
  const original=structuredClone(speech);
  const rows=generate(speech);
  validate(rows,3000);
  assert.equal(rows.length,1);
  assert.equal(rows[0].text,'grew by eight percent since 2008.');
  assert.ok(rows[0].priority);
  assert.equal(inspectSpeech(rows,speech,500,20).matched,1);
  for(const [from,to] of [['eight','eighteen'],['eight','e8gt'],['percent','cents'],
    ['percent',''],['2008','2009'],['2008','-2008'],['2008','02008']]){
    const edited=[{...rows[0],text:rows[0].text.replace(from,to)}];
    const copy=structuredClone(edited);
    const report=inspectSpeech(edited,speech,500,20);
    assert.equal(report.matched,0,to);
    assert.ok(report.findings.some(f=>f.sensitive&&f.codes.includes('text')),to);
    assert.deepEqual(edited,copy);
  }
  const conflict=structuredClone(speech);
  conflict.words[3].word='dollars';
  assert.ok(inspectSpeech(rows,conflict,500,20).findings.some(f=>f.sensitive));
  assert.deepEqual(speech,original);
});
test('a date spans a pause once, while serials, excess words and bad anchors remain separate',()=>{
  const words=[word('july',0,.31),word('nineteen',.42,.82),word('eighty',1.58,1.89),
    word('four',1.98,2.16),word('came',2.42,2.66),word('first',2.8,3.17)];
  const formatted=[word('July',0,.31),word('1984,',.42,.94),word('came',2.42,2.66),word('first.',2.8,3.17)];
  const speech={words,formatted,duration:4};
  const original=structuredClone(speech);
  const rows=generate(speech);
  validate(rows,4000);
  assert.equal(rows.map(c=>c.text).join(' ').replace(/\s+/g,' '),'July 1984, came first.');
  const number=rows.find(c=>c.text.includes('1984'));
  assert.ok(number.priority&&number.end>=2160);
  assert.equal(inspectSpeech(rows,speech,500,20).matched,rows.length);
  for(const text of ['July 1985, came first.','July 1984, eighty four came first.']){
    const report=inspectSpeech([{index:1,text,start:0,end:3300}],speech,500,20);
    assert.equal(report.matched,0);
    assert.ok(report.findings.some(f=>f.codes.includes('text')));
  }
  for(const change of [
    s=>s.words[0].word='code', s=>s.words[2].word='ninety', s=>s.words[3].word='not',
    s=>s.words[2].start=1.84, s=>s.formatted[2].word='went', s=>s.formatted[1].word='01984',
    s=>s.formatted[1].word='-1984', s=>s.formatted[1].word='1984th', s=>s.formatted.splice(2),
    s=>s.words.splice(4,0,word('four',2.2,2.36))
  ]){
    const test=structuredClone(speech);
    change(test);
    assert.equal(numberReadings(test.words,test.formatted),test.formatted,String(change));
  }
  assert.deepEqual(speech,original);
});
test('a partial clock on a compact measurement must not erase a conflicting value',()=>{
  const words=['here','at','five','thousand','eight','hundred','and','sixty','two','meters','today']
    .map((w,i)=>word(w,i*.32,i*.32+.22));
  const formatted=[...words.slice(0,2),word('5862',.64,1.82),words[9],word('Today.',3.2,3.42)];
  const speech={words,formatted,duration:4};
  const rows=generate(speech);
  validate(rows,4000);
  assert.equal(rows.length,1);
  assert.equal(rows[0].text,'here at 5862 meters Today.');
  assert.ok(rows[0].priority);
  assert.equal(inspectSpeech(rows,speech,500,20).matched,1);
  const edited=structuredClone(speech);
  edited.words[8].word='six';
  edited.words[10].word='tonight';
  const wrong=inspectSpeech(rows,edited,500,20);
  assert.equal(wrong.matched,0);
  assert.ok(wrong.findings.some(f=>f.codes.includes('text')&&f.sensitive&&f.substantial));
});
test('a partial formatted stream must not silently drop a raw word',()=>{
  const words=[word('call',0,.33),word('now',.79,1.02)];
  const rows=generate({words,formatted:[word('Call',0,.31)],duration:2});
  assert.equal(rows[0].text,'call now');
  assert.ok(rows[0].flags.includes('approximate'));
});
test('word overlaps, fast speech and long fallback phrases remain editable',()=>{
  const speech='A long sentence without punctuation still needs sensible word breaks across lines before export';
  const words=[word('one',0,.9),word('two',.4,.93),word(speech,2,14),word('длинное',17,65),word('слово'.repeat(20),68,69)];
  const rows=generate({words,duration:70});
  validate(rows,70000);
  assert.equal(rows.map(r=>r.text).join(' ').replace(/\s+/g,''),words.map(w=>w.word).join('').replace(/\s+/g,''));
  assert.ok(rows.some(r=>r.flags.includes('approximate')));
  assert.ok(rows.some(r=>r.flags.includes('fast')));
  assert.ok(rows.some(r=>r.text==='длинное'));
});
test('clickable words follow the displayed reading and its own timestamps',()=>{
  const words=[word('Never',.4,.8,.32),word('turn',.9,1.2),word('it',1.4,1.7),word('off.',1.75,2.12,.22)];
  const formatted=words.map(w=>({...w}));
  formatted[0].conf=.82;
  const [cue]=generate({words,formatted,duration:3});
  assert.deepEqual(cue.clips,[{i:3,start:1750,end:2120}]);
  assert.equal(cue.text.split(/\s+/u)[cue.clips[0].i],'off.');
  assert.ok(!generate({words,duration:3,fallback:true})[0].clips);
  assert.ok(!generate({words:[word('one two',0,1,.1)],duration:3})[0].clips);
  assert.ok(!generate({words:[word('unknown',0,1,-1)],duration:3})[0].clips);
});
test('five hours of timestamps round-trip with a bounded number of words per line',()=>{
  const dict=['Это','a','короткий','recording','для','testing','часов','и','длинных','интервалов.'];
  const words=Array.from({length:45000},(_,i)=>word(dict[i%dict.length],i*.4,i*.4+.32));
  const start=performance.now();
  const rows=generate({words,duration:18000});
  console.log('Synthetic words',words.length,'cues',rows.length,'compose ms',Math.round(performance.now()-start));
  validate(rows,18000000);
  assert.equal(rows.map(r=>r.text).join(' ').replace(/\n/g,' '),words.map(w=>w.word).join(' '));
  assert.ok(rows.at(-1).end>=17999900);
});
test('sparse 10 GiB MP4 probe seeks across mdat, never materializes media',async()=>{
  const size=10*1024**3;
  const header=Buffer.alloc(16);
  header.writeUInt32BE(1);
  header.write('mdat',4);
  header.writeBigUInt64BE(BigInt(size-8),8);
  let total=0;
  const probe=await embeddedText({name:'large.mp4',size},null,()=>{},(a,b)=>{
    total+=b-a;
    const data=Buffer.alloc(b-a);
    if(!a)header.copy(data);
    else if(a===size-8){data.writeUInt32BE(8);data.write('free',4)}
    else assert.fail('unexpected read');
    return data.buffer.slice(data.byteOffset,data.byteOffset+data.length);
  });
  assert.deepEqual(probe.tracks,[]);
  assert.ok(total<32768);
});
test('invalid size fields and stale reads fail closed',async()=>{
  const file={name:'bad.mp4',size:18};
  await assert.rejects(()=>embeddedText(file,0,()=>{},()=>new ArrayBuffer(0)),/interrupted/);
  await assert.rejects(()=>embeddedText(file,0,()=>{},()=>{
    const b=new ArrayBuffer(18);new DataView(b).setUint32(0,4);return b;
  }),/embedded/);
  assert.deepEqual((await embeddedText({name:'sound.wav',size:50})).tracks,[]);
});
test('split at whitespace and recombine, keeping both ends and the words',()=>{
  const original={text:'Сегодня мы идём в парк. Потом возвращаемся домой.',start:750,end:5950};
  const [first,next]=draftEdit.split(original,original.text.indexOf('Потом'));
  assert.equal(first.end,next.start);
  assert.equal(first.text,'Сегодня мы идём в парк.');
  assert.equal(next.text,'Потом возвращаемся домой.');
  assert.ok(first.flags.includes('approximate'));
  const joined=draftEdit.merge(first,next);
  assert.equal(joined.text.replace(/\n/g,' '),original.text);
  assert.equal(joined.start,original.start);
  assert.equal(joined.end,original.end);
  assert.throws(()=>draftEdit.split(original,3),/cursor/);
  assert.throws(()=>draftEdit.split(original,0),/cursor/);
  assert.throws(()=>draftEdit.merge(first,{...next,end:99999}),/fit/);
  assert.throws(()=>draftEdit.merge(first,{...next,text:'word '.repeat(22)}),/fit/);
});
test('line priority is a subset, never a textual fix',()=>{
  const words=[word('yes',1,1.3,.99),word('not',3,3.4,.52),word('here',3.5,3.8),word('the',6,6.3,.48)];
  const rows=generate({words,duration:7});
  assert.equal(rows.length,3);
  assert.ok(rows[1].priority&&rows[1].flags.includes('confidence'));
  assert.ok(!rows[2].priority&&rows[2].flags.includes('confidence'));
  assert.equal(rows.map(c=>c.text).join(' '),'yes not here the');
});
