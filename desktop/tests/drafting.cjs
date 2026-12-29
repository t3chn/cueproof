// Run from the repository root with node --test desktop/tests/drafting.cjs.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const src=['alignment','subtitles','embedded','draft-edit'].map(x=>fs.readFileSync('gui/'+x+'.js','utf8')).join('\n');
const {readCues,generate,embeddedText,draftEdit}=new Function(src+'\nreturn {readCues,generate:subtitleDrafts.generate,embeddedText,draftEdit}')();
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
test('sparse 10 GiB MP4 probe seeks across mdat, never materializes media',()=>{
  const size=10*1024**3;
  const header=Buffer.alloc(16);
  header.writeUInt32BE(1);
  header.write('mdat',4);
  header.writeBigUInt64BE(BigInt(size-8),8);
  let total=0;
  const probe=embeddedText({name:'large.mp4',size},null,()=>{},(a,b)=>{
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
test('invalid size fields and stale reads fail closed',()=>{
  const file={name:'bad.mp4',size:18};
  assert.throws(()=>embeddedText(file,0,()=>{},()=>new ArrayBuffer(0)),/interrupted/);
  assert.throws(()=>embeddedText(file,0,()=>{},()=>{
    const b=new ArrayBuffer(18);new DataView(b).setUint32(0,4);return b;
  }),/embedded/);
  assert.deepEqual(embeddedText({name:'sound.wav',size:50}).tracks,[]);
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
