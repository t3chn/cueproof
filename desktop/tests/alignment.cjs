// Run from the repository root with node --test desktop/tests/alignment.cjs.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const source=['alignment','verification'].map(x=>fs.readFileSync('gui/'+x+'.js','utf8')).join('\n');
const {readCues,tokens,wordList,inspectSpeech,trackTiming,verifyRanges,applyChecks,compareCheck,prioritySpeech,keyAgreement,playbackWindow,focusClips,initialFilter}=vm.runInNewContext(
 source+'\n;({readCues,tokens,wordList,inspectSpeech,trackTiming,verifyRanges,applyChecks,compareCheck,prioritySpeech,keyAgreement,playbackWindow,focusClips,initialFilter})');
const words=(text,start,step=.3)=>text.split(' ').map((word,i)=>({word,start:start+i*step,end:start+(i+1)*step-.04,conf:.96}));
const cue=(text,start,end,index=1)=>({index,text,start:Math.round(start*1000),end:Math.round(end*1000)});
function check(cues,heard,formatted=[],duration=36000){
 return inspectSpeech(cues,{words:heard,formatted,duration},500,100);
}
const found=(r,code)=>r.findings.filter(f=>f.codes.includes(code));

test('SRT preserves line breaks, Unicode and markup. Incomplete input cannot pass.',()=>{
 const r=readCues('\ufeff9\r\n00:00:01,200 --> 00:00:03,450\r\n<i>Ещё</i>\r\nраз!\r\n');
 assert.equal(r[0].end,3450);
 assert.equal(r[0].text,'<i>Ещё</i>\nраз!');
 assert.equal(tokens(r[0].text).join(' '),'еще раз');
 for(const s of ['', '1\n00:00:06,000 --> 00:00:05,000\nwrong',
   '1\n00:00:00,000 --> 00:00:01,000\ntext\n2\n00:00:02,000 --> 00:00:03,000\nnext',
   '1\n00:00:00,000 --> 00:60:00,000\nbad','\u0000']){
   assert.throws(()=>readCues(s),/srt:/);
 }
});
test('identical lines choose their nearest occurrence and do not reuse words',()=>{
 const c=[cue('I am',6,6.6),cue('I am',8,8.6,2)];
 let r=check(c,[...words('I am',6),...words('I am',8)]);
 assert.equal(r.matched,2);assert.equal(r.findings.length,0);
 r=check(c,words('I am',8));
 assert.equal(r.matched,1);assert.equal(found(r,'unheard')[0].cue.index,1);
 assert.equal(check([cue('да',8,8.3)],words('да',1)).matched,0);
});
test('a cut-off line retains its missing ending and a separate phrase stays separate',()=>{
 const r=check([cue('Дети играют дома',11,11.5)],
   [...words('мы идем в парк',6),...words('дети играют на улице',11)]);
 assert.equal(found(r,'text')[0].speech,'дети играют на улице');
 assert.equal(found(r,'missing').length,1);
 assert.equal(found(r,'missing')[0].speech,'мы идем в парк');
});
test('a numeral in the written output can support a cue. Changed amounts, signs and negatives stay visible',()=>{
 const raw=words('платим шестнадцать рублей',1),fmt=words('Платим 16 рублей.',1);
 const ok=check([cue('Платим 16 рублей',1,1.9)],raw,fmt);
 assert.equal(ok.findings.length,0);
 for(const text of ['Платим 17 рублей','Платим -16 рублей','Не платим 16 рублей']){
   const result=check([cue(text,1,1.9)],raw,fmt);
   assert.equal(found(result,'text').length,1);
   assert.ok(found(result,'text')[0].sensitive,text);
 }
 for(const text of ["You can’t leave","You cannot leave","You can not leave"]){
   const f=check([cue(text,2,3)],words('you can leave',2)).findings[0];
   assert.ok(f.sensitive,text);
 }
});
test('overlap, reading speed and out-of-bounds timings are independent',()=>{
 const a=cue('extraordinarilylong',1,1.1),b=cue('why',1.05,4,2);
 const r=check([a,b],[],[],2);
 for(const name of ['fast','overlap','past'])assert.equal(found(r,name).length,1);
 assert.equal(found(r,'unheard').length,2);
});
test('constant delays are distinct from local edits and cumulative drift',()=>{
 const cues=[],sound=[];
 for(let i=0;i<12;i++){
   const text='sample number '+i;
   cues.push(cue(text,5+4*i,5.86+4*i,i+1));
   sound.push(...words(text,5+4*i));
 }
 for(const n of [1000,30000]){
   const shifted=cues.map(c=>({...c,start:c.start+n,end:c.end+n}));
   const a=check(shifted,sound);
   assert.equal(a.globalShift,n);assert.equal(a.consistent,12);
   assert.equal(found(a,'shift').length,12);
 }
 for(const delta of [i=>i<7?1400:0,i=>800+50*i,i=>i===3?900:0]){
   const b=check(cues.map((c,i)=>({...c,start:c.start+delta(i),end:c.end+delta(i)})),sound);
   assert.equal(b.globalShift,0);
 }
});
test('only disputed audio is sent to a second pass and no cue is auto-replaced',()=>{
 const original=cue('мы не придём',1,1.9);
 const a=check([original],words('мы придем',1));
 const f=found(a,'text')[0];
 const ranges=verifyRanges([{codes:['shift']},f,{codes:['text'],from:1600,to:2300}],3);
 assert.equal(ranges.length,1);
 assert.equal(ranges[0].start,0);assert.equal(ranges[0].end,3);
 applyChecks([f],[{...ranges[0],words:words('мы не придем',1)}]);
 assert.equal(f.check.verdict,'subtitle');
 assert.equal(compareCheck(f,words('мы придем',1)).verdict,'speech');
 assert.equal(compareCheck(f,[]).verdict,'none');
 assert.equal(original.text,'мы не придём');
});
test('negation at the boundary cannot be stripped as context for a vote',()=>{
 const f={cue:cue('a good idea',1,2),speech:'a better idea'};
 assert.equal(compareCheck(f,words('not a good idea',.9)).verdict,'unclear');
});
test('long repeated transcripts stay in order without building a dense matrix',()=>{
 const many=[],audio=[];
 for(let i=0;i<8000;i++){
   many.push(cue('one more line',i*3,i*3+.9,i+1));audio.push(...words('one more line',i*3));
 }
 const r=check(many,audio);
 assert.equal(r.matched,8000);assert.equal(r.findings.length,0);
});

test('a conflicting alternate reading cannot clear polarity or isolated amounts',()=>{
  for(const [raw,fmt] of [
    ['я не был дома','я был дома'],['we did not go','we did go'],
    ['итого шестнадцать рублей','Итого 60 рублей'],['pay fifty dollars','pay 15 dollars'],
    ['будет минус шесть','будет 6']
  ]){
    for(const expected of [raw,fmt]){
      const r=check([cue(expected,1,2.6)],words(raw,1),words(fmt,1));
      assert.ok(r.findings.some(f=>f.sensitive),expected);
    }
  }
  const r=check([cue('we pay 15 dollars',1,2.2)],words('we pay fifteen dollars',1),words('we pay 15 dollars',1));
  assert.equal(r.findings.length,0);
  for(const [a,b] of [['we pay fifty dollars','we pay fifteen dollars'],['мы заплатим сто','мы заплатим триста']]){
    const f=check([cue(a,1,2.2)],words(b,1)).findings[0];
    assert.ok(f.sensitive,a);
  }
});

test('a clipped or oversized passage is never advertised as recheckable',()=>{
  const ranges=verifyRanges([{codes:['text'],from:1000,to:10000},{codes:['text'],from:12000,to:40000},
    {codes:['unheard'],cue:cue('past the end',50,52)},{codes:['text'],from:5000,to:6000}],45);
  assert.equal(ranges.length,1);
  assert.equal(ranges[0].members.join(','),'0,3');
});

test('an unrelated one-word caption exposes the whole phrase without stealing the next cue',()=>{
  const voice=words('a cold winter morning comes after midnight',1);
  const subtitles=[cue('placeholder',1,2.5),cue('after midnight',2.5,3.1,2)];
  const r=check(subtitles,voice);
  assert.equal(r.matched,1);
  assert.equal(found(r,'text')[0].speech,'a cold winter morning comes');
  assert.equal(found(r,'missing').length,0);
});
test('a leading negation within the cue stays next to its verb',()=>{
  const r=check([cue('можно уходить',1,2)],words('не можно уходить',1));
  assert.equal(r.matched,0);
  assert.equal(found(r,'text')[0].speech,'не можно уходить');
  assert.ok(found(r,'text')[0].sensitive);
  assert.equal(found(r,'missing').length,0);
});

test('equivalent number notation stops at leading zeroes, grouped values and signs',()=>{
  for(const [a,b] of [['we need eight days','we need 8 days'],['скидка 20 процентов','скидка 20%']]){
    const result=check([cue(a,1,2.2)],words(b,1));
    assert.equal(result.matched,1,a);
  }
  for(const [a,b] of [['route 07','route seven'],['one two','1 2'],['минус три','3'],['3%','3']]){
    assert.equal(check([cue(a,1,1.8)],words(b,1)).matched,0,a);
  }
});

test('a short middle edit blocks a whole-track move even when the ends agree',()=>{
  const cues=[],sound=[];
  for(let i=0;i<64;i++){
    const text='sample number '+i;
    const start=6+4*i;
    const delay=i>=24&&i<32 ? 0 : 2;
    cues.push(cue(text,start+delay,start+delay+.86,i+1));
    sound.push(...words(text,start));
  }
  assert.equal(check(cues,sound).globalShift,0);
});
test('one ambiguous boundary in an otherwise consistent short clip is tolerable',()=>{
  const cues=[],sound=[];
  for(let i=0;i<17;i++){
    const text='passage number '+i;
    const start=6+4*i;
    const delay=i===9 ? 1.62 : 2;
    cues.push(cue(text,start+delay,start+delay+.86,i+1));
    if(![0,4,8,10,12,16].includes(i))sound.push(...words(text,start));
  }
  const result=check(cues,sound);
  assert.equal(result.globalShift,2000);
  assert.equal(result.consistent,11);
});

test('a spoken negative and a contraction agree but cannot become affirmative',()=>{
  for(const [a,b] of [["we won't go","we will not go"],['we cannot stop',"we can't stop"],["he didn't leave","he did not leave"]]){
    const f=check([cue(a,1,2)],words(b,1));
    assert.equal(f.matched,1);
  }
  const item={cue:cue("we can't wait",1,2),speech:'we can wait',codes:['text'],sensitive:true};
  assert.equal(compareCheck(item,words('we can not wait',1)).verdict,'subtitle');
  assert.equal(compareCheck(item,words('we can wait',1)).verdict,'speech');
  const numeric={cue:cue("we have 15 places",1,3),speech:'we have fifty places'};
  assert.equal(compareCheck(numeric,words('we have fifteen places',1)).verdict,'subtitle');
  assert.equal(compareCheck(numeric,words('we have 50 places',1)).verdict,'speech');
  assert.equal(compareCheck(numeric,words('we have 50 places',1)).exact,false);
  assert.equal(compareCheck(numeric,words('we have 015 places',1)).verdict,'unclear');
});
test('a small spelling dispute stays in All and a changed word enters Key differences',()=>{
  for(const [a,b,priority] of [
    ['поезд прошёл мимо','поезд прошел мима',false],
    ['the lights are green','the lights are blue',true],
    ['не платим сегодня','платим сегодня',true],
    ['у нас двадцать дней','у нас тридцать дней',true],
    ['they will arrive','they would arrive',true]
  ]){
    const result=check([cue(a,1,2.5)],words(b,1));
    const dispute=found(result,'text')[0];
    assert.ok(dispute);
    assert.equal(prioritySpeech(dispute),priority,a);
    if(!dispute.sensitive){
      dispute.check={verdict:'subtitle'}; assert.equal(prioritySpeech(dispute),false);
      dispute.check={verdict:'speech'}; assert.equal(prioritySpeech(dispute),priority);
    }
  }
});

test('detect a moved negation even when its count is unchanged, including a split prefix',()=>{
  for(const [left,right] of [
    ['комитет не считает это непреднамеренным','комитет считает это не преднамеренным'],
    ['влияние неподвластно не культуре','влияние не подвластно культуре'],
    ['we should not promise to publish','we should promise not to publish'],
    ["we don't want him to leave",'we do want him not to leave']
  ]){
    const result=check([cue(left,1,4)],words(right,1));
    assert.ok(found(result,'text')[0].sensitive,left);
    assert.ok(check([cue(left,1,4)],words(right,1),words(left,1)).findings.some(f=>f.sensitive));
  }
  for(const [left,right] of [
    ["we won't stay today",'we will not stay tomorrow'],
    ['он не пришел','он все же не пришел'],
    ['we may not need this','we may not need those']
  ]){
    const f=found(check([cue(left,1,3)],words(right,1)),'text')[0];
    assert.equal(f.sensitive,false,left);
  }
});
test('low evidence at the differing word lowers priority without hiding the issue',()=>{
  const line=cue('they ordered rice for dinner',1,2.5);
  const reference=words('they ordered soup for dinner',1);
  const other=words('they ordered stew for dinner',1);
  const run=(a,b,cue=line)=>found(check([cue],a,b),'text')[0];
  assert.equal(prioritySpeech(run(reference,reference)),true);
  assert.equal(prioritySpeech(run(reference,other)),false);
  const weak=reference.map((w,i)=>({...w,conf:i===2?.42:.99}));
  assert.equal(prioritySpeech(run(reference,weak)),false);
  assert.equal(prioritySpeech(run(weak,reference)),false);
  assert.equal(prioritySpeech(run(weak,reference,cue('they ordered 15 for dinner',1,2.5))),true);
  const far=reference.map((w,i)=>({...w,conf:i===4?.1:.99}));
  assert.equal(prioritySpeech(run(reference,far)),true);
});

test('the two-model shortcut requires agreement and a material difference',()=>{
  const heard=words('The launch costs fifty dollars',2);
  const amount=check([cue('The launch costs sixty dollars',2,3.5)],heard);
  const mismatch=found(amount,'text')[0];
  assert.ok(mismatch);
  assert.equal(keyAgreement(mismatch),false);
  mismatch.check=compareCheck(mismatch,heard);
  assert.equal(keyAgreement(mismatch),true);
  mismatch.check=compareCheck(mismatch,words('The launch costs sixty dollars',2));
  assert.equal(keyAgreement(mismatch),false);
  const typo=found(check([cue('The laanch costs fifty dollars',2,3.5)],heard),'text')[0];
  typo.check=compareCheck(typo,heard);
  assert.equal(typo.check.verdict,'speech');
  assert.equal(keyAgreement(typo),false);
});

const timeline=n=>Array.from({length:n},(_,i)=>({start:i*2000}));
test('a gradual drift hides inside the normal scatter of word clocks',()=>{
  // Measured offsets on 14 of 17 noisy speech cues, in milliseconds.
  const offsets=[2190,null,2109,2163,2306,2178,2219,2301,2428,2144,2451,2163,null,null,2399,2423,2438];
  const anchors=offsets.flatMap((ms,index)=>ms===null?[]:[{ms,index}]);
  for(const sign of [1,-1]){
    const directed=anchors.map(({ms,index})=>({ms:ms*sign,index}));
    assert.equal(trackTiming(directed,timeline(17),500).globalShift,0);
    const even=directed.map(a=>({...a,ms:sign*2000+(a.index%3-1)*80}));
    assert.equal(trackTiming(even,timeline(17),500).globalShift,sign*2000);
  }
});
test('a short montage with no middle anchors cannot be fixed with one move',()=>{
  const shifts=Array.from({length:9},(_,index)=>({ms:2000,index}));
  assert.equal(trackTiming(shifts.filter(s=>s.index<3||s.index>=6),timeline(9),500).globalShift,0);
  shifts[4].ms=3200;
  assert.equal(trackTiming(shifts,timeline(9),500).globalShift,0);
});
test('long tracks tolerate boundary jitter and keep stable corrections',()=>{
  const shifts=Array.from({length:120000},(_,index)=>({ms:1800+((index*17)%7-3)*20,index}));
  assert.equal(trackTiming(shifts,timeline(shifts.length),500).globalShift,1800);
});
test('a steady delay with uneven cue lengths survives codec-dependent word clocks',()=>{
  // Same 42-second video and subtitle in Chrome, WebKit and Firefox.
  const cues=[7800,9700,11000,13150,14500,17850,20450,23000,25650,28000,30400,32250,33850,37700,40700,41550,42400].map(start=>({start}));
  for(const values of [
    [2130,2025,2315,2165,null,2050,2220,2100,null,null,1750,1655,1840,2030,1955,1870],
    [2130,2025,2315,2145,1825,2050,2220,2100,null,null,1750,1655,1840,2030,1935,1870],
    [2130,2025,2315,2145,1825,2050,2220,2100,null,null,1750,1655,null,2030,1935,1870],
  ]){
    const anchors=values.flatMap((ms,index)=>ms===null?[]:[{ms,index}]);
    const delay=trackTiming(anchors,cues,500).globalShift;
    assert.ok(Math.abs(delay-2000)<100);
    const drifting=anchors.map(a=>({...a,ms:a.ms-(cues[a.index].start-cues[0].start)*.02}));
    assert.equal(trackTiming(drifting,cues,500).globalShift,0);
  }
});

test('a word with a negative prefix cannot hide among spelling changes',()=>{
  for(const [negative,positive] of [
    ['этот путь небезопасен','этот путь безопасен'],
    ['запрос недоступен','запрос доступен'],
    ['это невозможно','это возможно'],
    ['вход бесплатный','вход платный'],
    ['this is unsafe','this is safe'],
    ['illegally','legally'],
    ['an inaccurate figure','an accurate figure'],
    ['the offer is impossible','the offer is possible'],
    ['we strongly disagree','we strongly agree']
  ]){
    for(const [line,spoken] of [[negative,positive],[positive,negative]]){
      const r=check([cue(line,1,2.4)],words(spoken,1));
      const f=found(r,'text')[0];
      assert.ok(f&&f.sensitive&&prioritySpeech(f),line+' vs '+spoken);
    }
  }
});
test('shared word endings do not automatically establish polarity',()=>{
  for(const [a,b] of [
    ['no disease','no ease'],['we improve','we prove'],['one inside','one side'],
    ['nonbinding','non binding'],['important to us','portant to us'],
    ['this is information','this is formation']
  ]){
    const r=check([cue(a,1,2)],words(b,1));
    assert.ok(!r.findings.some(f=>f.sensitive),a);
  }
});
test('a second spelling stream cannot silently discard a reversal of meaning',()=>{
  const a=words('this is unsafe',1),b=words('this is safe',1);
  for(const line of ['this is safe','this is unsafe']){
    const r=check([cue(line,1,1.9)],a,b);
    assert.equal(r.matched,0);
    assert.ok(found(r,'text')[0].sensitive);
  }
});

function compareLine(text,raw,formatted){
  const utterance=s=>s?words(s,1,3/s.split(' ').length):[];
  const result=check([cue(text,1,4)],utterance(raw),utterance(formatted));
  return found(result,'text')[0];
}
test('clipped negative adjectives need aligned readings and anchors on both sides',()=>{
  for(const stem of ['able','available','likely','safe']){
    const cue='they were '+stem+' to proceed';
    const heard='they were n'+stem+' to proceed';
    const f=compareLine(cue,heard,heard);
    assert.ok(f?.sensitive&&prioritySpeech(f),stem);
    assert.equal(f.spans.length,1);
    assert.equal(f.spans[0].kind,'risk');
    assert.ok(f.spans[0].from<=2200&&f.spans[0].to>=2750,stem);
    assert.ok(!compareLine(cue,heard)?.sensitive);
    assert.ok(!compareLine(cue,heard,cue)?.sensitive);
    assert.ok(!compareLine('they were un'+stem+' to proceed',heard,heard)?.sensitive);
  }
  for(const [caption,speech] of [
    ['they are ear to ear','they are near to ear'],
    ['they are earphones today','they are nearphones today'],
    ['they say able to come','they say nable to come'],
    ['we are able to come','we are nable for work'],
    ['we are able','we are nable'],
    ['they are nable to come','they are able to come']
  ])assert.ok(!compareLine(caption,speech,speech)?.sensitive,caption);
});
test('equivalent readings keep the actual words and clocks in the full report',()=>{
  for(const [text,spoken] of [
    ['send 125 invitations','send one hundred and twenty five invitations'],
    ['осенью 2009 года','осенью две тысячи девятого года'],
    ['in 2015 people','in two thousand and fifteen people'],['in 2015','in two thousand and fifteen'],
    ['they paid €25 yesterday','they paid twenty five euros yesterday'],
    ['5 kg','five kilograms'],['5kg','5 kg'],['5 мг','пять миллиграммов'],
    ['5.5 percent','five point five per cent'],['в 7:00 утра','в 7 часов утра'],
    ['мы выплатили 50000 рублей','мы выплатили пятьдесят тысяч рублей'],
    ['до ста двадцати дней','до 120 дней'],['финишировал 7-м','финишировал седьмым'],
    ['мы работаем с 2018 года','мы работаем с две тысячи восемнадцать года'],
    ['очень нелегко здесь','очень не легко здесь'],['we do not work today','we do n\'t work today']
  ]){
    const f=compareLine(text,spoken);
    assert.ok(f,text);
    assert.equal(prioritySpeech(f),false,text);
    assert.equal(f.speech,spoken);
    assert.equal(f.cue.text,text);
    assert.equal(f.clocks.length,spoken.split(' ').length);
  }
});
test('numbers, units, negative signs and scope survive misleading alternative readings',()=>{
  for(const args of [
    ['pay -$25','pay $25'],['35mm','45mm','35 mm'],['the length is 45mm','the length is fhirty five mim','the length is 45 mim'],
    ['take 5 mg','take 5 kg'],['take 5 mg','take 5 ng','take 5 mg'],['мы передали 5 кг','мы передали 5'],
    ['в 7:00 утра','в 7:30 утра'],['at 5 pm','at 5 am'],['высота 7 м','высота седьмым'],
    ['the debt is 25 dollars','the debt is twenty six dollars','the debt was 25 dollars'],
    ['на встрече 25 человек','на встрече двадцать шесть человек','на встрече 25 человек'],
    ['the fee is 5.5 percent','the fee is five point six per cent'],
    ['доля 7 процентов','доля 7'],['we pay €10','we pay ten dollars'],
    ['на складе 12 коробок','на складе one two коробок'],['год 2019 уже близко','год две тысячи девятнадцать или двадцать уже близко'],
    ['we do not work','we do work'],['сегодня никогда','сегодня не'],
    ['we do this for you','we dont do this for you'],
    ['I do not care and I do care','I do care and I do not care'],
    ['this choice is virtually possible','this choice is close to impossible']
  ]){
    const f=compareLine(...args);
    assert.ok(f&&f.sensitive&&prioritySpeech(f),args.join(' | '));
    f.check={verdict:'subtitle'};
    assert.ok(prioritySpeech(f));
  }
});
test('short but material changes outrank rephrasing and repetition',()=>{
  for(const [a,b] of [
    ['on the left','on the right'],['take the blue line','take the red line'],
    ['he can come','he must come'],['he came','she came'],['near the north gate','near the south gate'],
    ['buy now','sell now'],['включи свет','выключи свет'],
    ['send it to them','send it to you'],['оплачено нами','оплачено вами'],
    ['pick either of the dates','pick both dates'],['pay neither invoice','pay either invoice'],
    ['we have no tea nor coffee','we have no tea and coffee'],['люблю тебя','люблю ее'],['идем до работы','идем после работы'],
    ['сегодня','завтра'],['выше','ниже'],['они должны уйти','они могут уйти'],['день или ночь','день и ночь']
  ]){
    assert.ok(prioritySpeech(compareLine(a,b)),a+' vs '+b);
  }
  for(const [a,b] of [
    ['we could begin today','we could start today'],['I think the train is late','the train is late'],
    ['an example of this','the example of this'],['мы едем в город','мы едем едем в город']
  ]){
    assert.equal(prioritySpeech(compareLine(a,b)),false,a);
  }
});
test('attach only unclaimed leading negatives within timestamp jitter',()=>{
  const heard=[{word:'не',start:.9,end:.98},...words('трогайте прибор',1.1)];
  const r=check([cue('трогайте прибор',1,1.7)],heard);
  assert.equal(found(r,'missing').length,0);
  assert.ok(found(r,'text')[0].sensitive);
  const other=check([cue('не',.8,.99),cue('трогайте прибор',1,1.7,2)],heard);
  assert.equal(other.matched,2);
  assert.equal(found(other,'text').length,0);
  const far=check([cue('трогайте прибор',1,1.7)],[{word:'не',start:.5,end:.7},...heard.slice(1)]);
  assert.equal(found(far,'missing')[0].speech,'не');
  assert.equal(far.matched,1);
});
test('a single high-impact finding can be the first view in a long speech report',()=>{
  const typo={codes:['text'],substantial:false};
  const noisy=Array(100).fill(typo),risk={...typo,sensitive:true};
  assert.equal(initialFilter(noisy),'all');
  assert.equal(initialFilter([...noisy,risk]),'first');
  assert.equal(initialFilter([typo,risk]),'all');
  assert.equal(initialFilter([...noisy,risk,...Array(100).fill({codes:['shift']})]),'all');
});
test('seek the actual changed word and an omitted word near the end, even past the preview cap',()=>{
  const text=Array.from({length:45},(_,i)=>'word'+i);
  const heard=words(text.join(' '),.1,.85);
  const label=text.slice();
  label[0]='word900';label[42]='word901';
  const f=found(check([cue(label.join(' '),.1,38.3)],heard),'text')[0];
  assert.equal(playbackWindow(f,42).end,27);
  const clips=focusClips(f,42);
  assert.equal(clips.length,2);
  assert.equal(clips[0].start,0);
  assert.ok(clips[1].start>34&&clips[1].start<heard[42].start&&clips[1].end>heard[42].end);
  text.splice(43,0,'not');
  const gap=found(check([cue(text.join(' '),.1,38.3)],heard),'text')[0];
  const boundary=focusClips(gap,38.3);
  assert.equal(boundary.length,1);
  assert.ok(boundary[0].start<heard[42].end&&boundary[0].end>heard[43].start);
  assert.ok(boundary[0].end<=38.3);
  assert.equal(focusClips({from:100,to:1700,spans:[{from:500,to:900}]},3).length,0);
  const long=focusClips({from:0,to:61000,spans:[{from:800,to:61000}]},61);
  assert.ok(long.every(c=>c.end-c.start<=27));
  assert.equal(long.at(-1).end,61);
});
test('a lost clause near the end still needs review with weak recognition',()=>{
  const anchor='the forest covers both sides of the mountain';
  const cueText=anchor+' and connects the neighboring valleys with a footbridge';
  const heard=words(anchor,1).map(w=>({...w,conf:.28}));
  const result=check([cue(cueText,1,10)],heard,heard);
  const f=found(result,'text')[0];
  assert.equal(prioritySpeech(f),true);
  assert.equal(f.sensitive,false);
  const clips=focusClips(f,12);
  assert.ok(clips.length>0);
  assert.ok(clips[0].start<=heard.at(-1).end);
  assert.ok(clips.at(-1).end>=10);
  assert.ok(clips.at(-1).end<=12);
});
test('a short audio track has one coverage gap and retains all timing issues',()=>{
  const captions=[cue('inside',1,2),cue('partly heard',3,5,2),cue('missing amount 75',5,8,3),
    cue('нет 50',7,13,4)];
  const inspect=audioEnd=>inspectSpeech(captions,{words:[],audioEnd,duration:12},500,100);
  const report=inspect(4);
  assert.equal(found(report,'unheard').length,2);
  const tail=found(report,'uncovered');
  assert.equal(tail.length,2);
  assert.ok(tail.every(f=>!prioritySpeech(f)));
  assert.ok(tail[1].codes.includes('overlap')&&tail[1].codes.includes('past'));
  assert.ok(verifyRanges(report.findings,12).every(r=>r.members.every(i=>i<2)));
  for(const end of [undefined,11.6,12]){
    const normal=inspect(end);
    assert.equal(found(normal,'uncovered').length,0);
    assert.equal(found(normal,'unheard').length,4);
  }
});
test('weak recognition far away cannot clear a precise local substitution',()=>{
  const spoken='we packed the telescope before crossing the frozen lake';
  const raw=words(spoken,1);
  const written=raw.map(w=>({...w}));
  written.at(-1).word='lakes';
  written.at(-1).conf=.1;
  const f=found(check([cue(spoken.replace('telescope','blanket'),1,3.7)],raw,written),'text')[0];
  assert.equal(f.uncertain,true);
  assert.equal(prioritySpeech(f),true);
  assert.ok(f.spans.some(s=>s.from<=raw[3].start*1000&&s.to>=raw[3].end*1000));
});
test('a number that straddles the end of its line is not a separate missing phrase',()=>{
  const rows=items=>items.map(([word,start,end])=>({word,start,end,conf:.99}));
  const parts=[['принято',.1,.52],['за',.55,.71]];
  const ratio=(text,spoken,tail=[])=>check([cue(text,.1,1.38)],
    rows([...parts,['три',.77,.93],['к',1.05,1.13],[spoken,1.29,1.47],...tail]),
    rows([...parts,['3',.78,.94],['к',1.06,1.14],['2.',1.36,1.42]]));
  const original=ratio('принято за 3:2','двум');
  assert.equal(found(original,'missing').length,0);
  assert.equal(original.findings.filter(prioritySpeech).length,0);
  assert.match(found(original,'text')[0].alternative,/три к двум$/);
  const repeat=ratio('принято за 3:2','двум',[['двум',1.6,1.78]]);
  assert.equal(found(repeat,'missing')[0].speech,'двум');
  assert.ok(prioritySpeech(found(repeat,'missing')[0]));
  for(const r of [ratio('принято за 3:4','двум'),ratio('принято за 3:2','трем')]){
    assert.ok(found(r,'text').some(f=>f.sensitive&&prioritySpeech(f)));
  }
});
test('a formatted year cannot swallow a conflicting final word or the next amount',()=>{
  const rows=items=>items.map(([word,start,end])=>({word,start,end,conf:.96}));
  const parts=[['the',.1,.4],['fort',.45,.7],['stood',.8,1],['in',1.1,1.21]];
  const inspect=(number,unit,tail=[])=>check([cue('the fort stood in '+number,.1,1.6)],
    rows([...parts,['seventeen',1.24,1.43],['fifty',1.55,1.74],[unit,1.9,2.1],...tail]),
    rows([...parts,['1755.',1.26,2.11]]));
  assert.equal(found(inspect('1755','five'),'missing').length,0);
  const disagreement=found(inspect('1755','six'),'text')[0];
  assert.ok(disagreement.sensitive&&prioritySpeech(disagreement));
  assert.match(disagreement.speech,/fifty six$/);
  assert.ok(found(inspect('1753','five'),'text').some(prioritySpeech));
  const repeat=inspect('1755','five',[['five',2.25,2.55]]);
  assert.equal(found(repeat,'missing')[0].from,2250);
});
test('a short missing ending is editable in its original row, even with low confidence',()=>{
  for(const [text,last] of [
    ['we should','leave'],['please find the','parcel'],['мы едем в','Петербург'],['я иду за','письмом']
  ]){
    const raw=words(text+' '+last,.25);
    raw.at(-1).conf=.52;
    const written=raw.map(w=>({...w}));
    const line=cue(text,.25,raw.at(-1).end);
    const result=check([line],raw,written);
    const f=found(result,'text')[0];
    assert.ok(f&&f.completion&&prioritySpeech(f),text);
    assert.equal(f.cue.index,1);
    assert.ok(f.speech.endsWith(last));
    assert.equal(f.spans.at(-1).from,Math.round(1000*raw.at(-1).start));
    assert.equal(found(result,'missing').length,0);
    for(const condition of ['absent','different','pause','quiet','punctuation']){
      const old={...line},spoken=raw.map(w=>({...w})),other=written.map(w=>({...w}));
      if(condition==='absent')other.pop();
      if(condition==='different')other.at(-1).word='other';
      if(condition==='quiet')other.at(-1).conf=.1;
      if(condition==='pause')for(const stream of [spoken,other]){
        stream.at(-1).start+=.6;stream.at(-1).end+=.6;
      }
      if(condition==='punctuation')old.text+='.';
      assert.ok(!check([old],spoken,other).findings.some(f=>f.completion),condition);
    }
  }
});
test('a following subtitle or an entire missing phrase keeps its own words',()=>{
  const raw=words('they will return tomorrow',1);
  const line=cue('they will',1,2.2);
  const missing=check([line],raw,raw);
  assert.equal(found(missing,'missing')[0].speech,'return tomorrow');
  assert.equal(missing.matched,1);
  const complete=check([cue('they will',1,1.6),cue('return tomorrow',1.6,2.2,2)],raw,raw);
  assert.equal(complete.matched,2);
  assert.equal(complete.findings.length,0);
});
test('check the role of a noun, question words and names following titles',()=>{
  for(const [a,b] of [
    ['with support the team improved','the support of the team improved'],
    ['when did he work','where did he work'],['где это случилось','когда это случилось'],
    ['meet Dr Turner','meet Dr Tanner'],['спасибо господин Иванов','спасибо господин Ивинов']
  ]){
    assert.ok(prioritySpeech(compareLine(a,b)),a);
    assert.ok(prioritySpeech(compareLine(b,a)),b);
  }
});
test('the case ending in a printed year is optional, while a changed year remains important',()=>{
  assert.equal(prioritySpeech(compareLine('в конце 2019-го года','в конце 2019 года')),false);
  assert.ok(prioritySpeech(compareLine('в конце 2019-го года','в конце 2018 года')));
  assert.ok(prioritySpeech(compareLine('2000-го года','2001 года')));
});

test('relevant quantities can include grouped digits without weakening unit or code checks',()=>{
  for(const [a,b] of [
    ['мы заплатили 2 500 рублей','мы заплатили две тысячи пятьсот рублей'],
    ['масса 3\u202f400 кг','масса три тысячи четыреста килограммов'],
    ['weight 2\u00a0500 kg','weight two thousand five hundred kilograms']
  ]){
    const f=compareLine(a,b);
    assert.ok(f&&!f.sensitive&&!prioritySpeech(f),a);
    assert.equal(f.speech,b);
    assert.equal(f.cue.text,a);
  }
  for(const [a,b] of [
    ['мы заплатили 2 500 рублей','мы заплатили две тысячи шестьсот рублей'],
    ['вес 2 500 кг','вес две тысячи пятьсот граммов'],
    ['rate 2 500 mg','rate two thousand five hundred kilograms'],
    ['code 2 500','code two thousand five hundred'],
    ['номер 2 500 кг','номер две тысячи пятьсот килограммов'],
    ['отдел 7 02','отдел семьсот два']
  ])assert.ok(compareLine(a,b)?.sensitive,a+' vs '+b);
  const conflict=compareLine('масса 2 500 кг','масса две тысячи пятьсот кг','Масса 2501 кг');
  assert.ok(conflict?.sensitive);
});
test('similar word shapes do not erase a possible change of agency, term, obligation or timing',()=>{
  for(const [a,b,c=b] of [
    ['will we announce the result','shall we announce the result'],
    ['we have enough time','we have time'],
    ['it has operated here','it is operating here'],
    ['that contract applies today','the council contract applies today','The Council contract applies today'],
    ['open the XCTR file now','open the xctrp file now','Open the XCTRP file now'],
    ['ISO 13 applies','ICO 13 applies','ICO 13 applies'],
    ['switch from ABC to ACB','switch from abc to abc','Switch from ABC to ABC'],
    ['на реке Влатана сегодня','на реке вларона сегодня','На реке Вларона сегодня'],
    ['process industrialisation here','process institutionalisation here']
  ]){
    const f=compareLine(a,b,c);
    assert.ok(f&&prioritySpeech(f),a+' vs '+b);
    assert.ok(f.spans?.length);
  }
  // Both readings have an unrelated article change. They disagree on
  // one word between shared anchors. Neither matches the entire line.
  const disputed=compareLine('the plan takes a normal course','a plan takes a formal course','A plan takes a normal course');
  assert.ok(disputed&&prioritySpeech(disputed));
  assert.ok(!prioritySpeech(compareLine('на озере Ротона сегодня','на озере ротонна сегодня','На озере Ротонна сегодня')));
});
test('compact wording stays accessible and does not excuse a second change',()=>{
  for(const [a,b] of [
    ['we use tools such as pens','we use tools like pens'],
    ['sit down here','sit here'],
    ["it ain't true and they don't agree","it is not true and they do n't agree"],
    ['we will not do this',"we willn't do this"]
  ]){
    const f=compareLine(a,b);
    assert.ok(f&&!prioritySpeech(f),a+' vs '+b);
    assert.equal(f.cue.text,a);
  }
  for(const [a,b] of [
    ["it ain't ready","it is ready"],
    ["we won't do it","we will do it"],
    ['we use tools such as pens','we use tools like blades'],
    ['the plane goes down','the plane goes up'],
    ['we can sit down','they must sit here']
  ])assert.ok(prioritySpeech(compareLine(a,b)),a+' vs '+b);
});

test('repeated ASR words reuse spelling only, even across the token cache limit',()=>{
  const samples=["DON’T",'Ещё','42-й','!!!','one/two','<b>Go</b>','...','€12','e\u0301','е\u0308','__proto__'];
  const input=Array.from({length:5600},(_,i)=>({
    word:i%7===0||i<30||i>5510?samples[i%samples.length]:'word'+i,
    start:i/10,end:i/10+.085,conf:(i%101)/100
  }));
  const actual=wordList(input);
  const oneByOne=input.flatMap(w=>Array.from(wordList([w])));
  assert.deepEqual(Array.from(actual),oneByOne);
});

test('a matching formatted number cannot hide a spoken percentage',()=>{
  for(const [caption,spoken,written] of [
    ['the rate grew thirty last year','the rate grew thirty percent last year','the rate grew 30 last year'],
    ['the rate grew 25 last year','the rate grew twenty five per cent last year','the rate grew 25 last year'],
    ['у нас доля 80 за год','у вас доля восемьдесят процентов за год','у нас доля 80 за год'],
    ['from 10% to 10 today','from ten percent to ten percent today','from 10% to 10 today'],
    ['we spent 20 then 20% today','we spent twenty percent then twenty today','we spent 20 then 20% today']
  ]){
    const f=compareLine(caption,spoken,written);
    assert.ok(f?.sensitive&&prioritySpeech(f),caption);
    assert.equal(f.speech,spoken);
  }
});
test('a formatter dropping the symbol cannot invalidate a correctly captioned percentage',()=>{
  for(const [caption,spoken,written] of [
    ['we owe 30% today','we owe thirty percent today','we owe 30 today'],
    ['we owe 30% today','we owe thirty per cent today','we owe 30 today'],
    ['доля 25% сегодня','доля двадцать пять процентов сегодня','доля 25 сегодня'],
    ['we have 25 today','we have twenty five today','we have 25 today']
  ]){
    const f=compareLine(caption,spoken,written);
    assert.ok(!f||!f.sensitive&&!prioritySpeech(f),caption);
  }
});

test('a percentage at the end belongs to the amount unless another line claims it',()=>{
  for(const [prefix,number,spoken] of [
    ['our contribution is','25','twenty five percent'],
    ['доля выросла до','40','сорока процентов'],
    ['it grew by','30','thirty per cent']
  ]){
    const title=prefix+' '+number,raw=prefix+' '+spoken;
    const heard=words(raw,1,3/raw.split(' ').length);
    const formatted=words(title,1,3/title.split(' ').length);
    const full=check([cue(title+'%',1,4)],heard,formatted);
    assert.ok(!full.findings.some(f=>f.sensitive||prioritySpeech(f)),title);
    const missing=check([cue(title,1,4)],heard,formatted);
    assert.equal(found(missing,'missing').length,0,title);
    assert.ok(found(missing,'text')[0]?.sensitive,title);
  }
  const r=check([cue('the cost rose twenty',1,2.2),cue('percent last year',2.2,3.1,2)],
    words('the cost rose twenty percent last year',1));
  assert.equal(r.matched,2);
  assert.equal(r.findings.length,0);
});

test('two timed readings expose an omitted phrase before a repeated opening word',()=>{
 const before=cue('we open the gate',.5,1.8),after=cue('I promise to help them',3.4,4.9,2);
 const source=(prefix,edge)=>[...words(before.text,.5),...words(prefix,1.93),...words(edge+' promise to help them',3.4)];
 const cause=source('i hear the signal','ay'),formatted=source('i hear the signal','I');
 const original=[before,after],snapshot=JSON.stringify([original,cause,formatted]);
 const r=check(original,cause,formatted);
 assert.equal(r.matched,2);
 assert.equal(r.findings.length,1);
 const missing=found(r,'missing')[0];
 assert.equal(missing.speech,'i hear the signal');
 assert.equal(missing.from,1930);
 assert.equal(missing.to,3090);
 assert.ok(prioritySpeech(missing));
 const corrected=[before,cue(missing.speech,1.93,3.09,2),{...after,index:3}];
 const reviewed=check(corrected,cause,formatted);
 assert.equal(reviewed.matched,3);
 assert.equal(reviewed.findings.length,0);
 assert.equal(snapshot,JSON.stringify([original,cause,formatted]));
 // Distinct decoder words, disputed clocks and covered intervals cannot create this suggestion.
 const distorted=formatted.map((w,i)=>i===6?{...w,start:w.start+.14}:w);
 for(const other of [source('i hear the music','I'),distorted,[]]){
   assert.equal(found(check(original,cause,other),'missing').length,0);
 }
 assert.equal(found(check([before,{...after,start:2100}],cause,formatted),'missing').length,0);
});

test('a repeated ending cannot hide an uncaptioned phrase or a disputed negative',()=>{
 const a=cue('он снова позвал их',.5,1.8),b=cue('мы снова открыли ворота',3.4,4.9,2);
 const speech=(edge,line)=>[...words('он снова позвал '+edge,.5),...words(line,1.93),...words(b.text,3.4)];
 const gap='мы хорошо знаем их',shown=speech('их',gap);
 const r=check([a,b],speech('ах',gap),shown);
 assert.equal(r.matched,2);
 assert.equal(found(r,'missing').length,1);
 assert.equal(found(r,'missing')[0].speech,gap);
 const risk=check([a,b],speech('не',gap),shown);
 const dispute=found(risk,'text')[0];
 assert.equal(dispute.cue.index,1);
 assert.equal(dispute.speech,'он снова позвал не');
 assert.ok(dispute.sensitive&&prioritySpeech(dispute));
 assert.equal(found(risk,'missing')[0].speech,gap);
 assert.equal(found(check([a,b],speech('ах','вижу их'),speech('их','вижу их')),'missing').length,0);
});

test('do not spill a local clock error into the gap on a continuous track',()=>{
 const a=cue('we open the door',.5,1.8),b=cue('I promise to help them',3.4,4.9,2);
 const make=edge=>[...words(a.text,.5),...words('i hear the signal',1.93),...words(edge+' promise to help them',3.4)];
 // A badly mistimed neighbouring caption still owns speech that overlaps its clock.
 for(const end of [2450,3300,4050]){
   const r=check([{...a,end},b],make('ay'),make('I'));
   assert.equal(found(r,'missing').length,0);
 }
});
