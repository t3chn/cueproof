// Regression checks for the optional listening queue. No service or model calls.
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {test}=require('node:test');
const src=['alignment','verification','text-weights','text-review','listening']
  .map(k=>fs.readFileSync('gui/'+k+'.js','utf8')).join('\n');
const {tokens,prepareListening:decide,listeningWindow,confirmReading,supportsAmount,inspectSpeech,prioritySpeech,wordProof,applyReading}=
  new Function(src+'\nreturn {tokens,prepareListening,listeningWindow,confirmReading,supportsAmount,inspectSpeech,prioritySpeech,wordProof,applyReading}')();

function pair(text,speech,alternative='',more={}){
  const clocks=tokens(speech).map((_,i)=>[i*500,i*500+300,.98]);
  return {cue:{text,start:0,end:clocks.length*500,index:1},codes:['text'],sensitive:true,substantial:true,
    speech,clocks,spans:[{from:1000,to:1500,kind:'risk'}],alternative,...more};
}
const sub='They ordered five boxes today';
const raw='They ordered fyve boxes today';
const alt='They ordered 5 boxes today';
test('two consistent readings can set a number aside without changing the speech report',()=>{
  const row=pair(sub,raw,alt),copy=structuredClone(row);
  assert.deepEqual(decide(row,'check'),{listen:false,why:'format'});
  assert.equal(prioritySpeech(row),true);
  assert.deepEqual(row,copy);
  assert.equal(decide(pair(sub,raw,'',{check:{text:alt,verdict:'subtitle'}}),'check').why,'whisper');
  assert.ok(decide(pair(sub,raw,alt,{check:{text:alt,verdict:'speech'}}),'check').listen);
});
test('keep substitutions, unrelated words, negatives, amount and unit changes in either language',()=>{
  for(const [a,b,c] of [
    [sub,'They ordered six boxes today',alt],
    [sub,'They ordered 6 boxes today',alt],
    [sub,'They ordered fyve boxes tomorrow',alt],
    [sub,'They never ordered fyve boxes today',alt],
    ['We said this yesterday and '+sub,'We said yesterday and '+raw,alt],
    ['We said yesterday and '+sub,'We said this yesterday and '+raw,alt],
    ['We ordered five litres today','We ordered fyve kilos today','We ordered 5 litres today'],
    ['Нам прислали пять коробок сегодня','Нам прислали семь коробок сегодня','Нам прислали 5 коробок сегодня'],
    ['Нам прислали пять коробок сегодня','Нам не прислали пят коробок сегодня','Нам прислали 5 коробок сегодня'],
    ['The code is 12 34','The code is 123 4','The code is 12 34'],
    ['They arrived at -5 yesterday','They arrived at 5 yesterday','They arrived at -5 yesterday'],
    ['Call if you are not able','Call if you are notable',''],
    ['Пожалуйста не забудь об этом','Пожалуйста незабудь об этом','']
  ])assert.ok(decide(pair(a,b,c),'check','match').listen,a+' / '+b);
});
test('one reading, a familiar word or an unanchored number is insufficient',()=>{
  const row=pair(sub,raw);
  const decision=decide(row,'check');
  assert.ok(decision.listen&&decision.proof);
  for(const text of ['','5','They ordered 5','She ordered 5 boxes today',
      'They ordered 6 boxes today',alt+' '+alt,'Not '+alt,alt+' 6',alt+' five more']){
    assert.equal(supportsAmount(decision.proof,text),false,text);
  }
  assert.ok(supportsAmount(decision.proof,alt));
  assert.ok(decide(pair(sub,raw,alt,{completion:true}),'check').listen);
  assert.ok(decide(pair(sub,raw,alt,{codes:['text','early']}),'check').listen);
  assert.ok(decide(pair(sub,raw,alt,{clocks:[]}),'check').listen);
  assert.ok(decide(pair(sub,raw,alt,{spans:[{kind:'risk'},{kind:'risk'}]}),'check').listen);
});
test('numeric words may be joined, an extra or missing word elsewhere remains actionable',()=>{
  const a='The budget rose to two thousand pounds today';
  const b='The budget rose to twothousand pounds today';
  assert.equal(decide(pair(a,b),'check').why,'spacing');
  for(const extra of ['this','their','not','after','now','often']){
    assert.ok(decide(pair(extra+' '+a,b),'check').listen);
    assert.ok(decide(pair(a,extra+' '+b),'check').listen);
  }
});
test('local evidence survives an uncertain or dismissive provider',()=>{
  const a='We saw the mountains before sunset',b='We saw the river before sunset';
  const row=pair(a,b,'',{sensitive:false});
  assert.equal(decide(row,'uncertain','asr').why,'evidence');
  assert.ok(decide(row,'check','match').listen);
  assert.ok(decide(pair(a,b,'',{sensitive:false,uncertain:true}),'check','asr').listen);
  const speech=b.split(' ').map((word,i)=>({word,conf:.96,start:i*.5,end:(i+1)*.5}));
  const r=inspectSpeech([row.cue],{words:speech,duration:4},500,20).findings.find(x=>x.speech);
  assert.ok(r.clocks.every(([, ,p])=>p===.96));
});
test('bound clips to real media and protect raw disagreements',()=>{
  const row=pair(sub,raw);
  assert.deepEqual(listeningWindow(row,2),{start:0,end:2});
  assert.equal(listeningWindow(row,1),null);
  assert.equal(listeningWindow(row,Infinity),null);
  assert.equal(listeningWindow({...row,spans:[{from:10,to:18000}]},20),null);
  const tiny={codes:['missing'],uncertain:true,from:200,to:240,speech:'h'};
  assert.equal(decide(tiny,'uncertain','check').why,'fragment');
  for(const patch of [{to:241},{sensitive:true},{speech:'no'},{speech:'7'},{check:{verdict:'speech'}}]){
    assert.ok(decide({...tiny,...patch},'uncertain','check').listen);
  }
});
test('a third reading cannot settle two competing amounts',()=>{
  const other='They ordered 6 boxes today';
  for(const [formatted,text] of [[alt,other],[other,alt]]){
    const row=pair(sub,raw,formatted,{check:{text,verdict:'unclear'}});
    const decision=decide(row,'check');
    assert.ok(decision.listen&&!decision.proof);
  }
});
test('a recovered cue must be unique, confident and within its original time',()=>{
  const f={cue:{start:3000,end:3900,text:'Welcome.'},codes:['unheard']};
  const before={word:'Well',start:2.6,end:2.9,conf:.9};
  const heard={word:'Welcome!',start:3.05,end:3.8,conf:.85};
  const {proof,listen}=decide(f,'check');
  assert.ok(proof&&listen);
  assert.ok(confirmReading(proof,[before,heard]));
  assert.ok(Math.abs(listeningWindow(f,6).start-.9)<.001);
  assert.equal(listeningWindow(f,6).end,6);
  for(const patch of [{conf:.45},{conf:undefined},{word:'Welcome back'},{word:'Welcome2'},
    {start:1.4,end:3.1},{start:3.7,end:4.3},{start:2,end:5},{start:3.5,end:3.4}]){
    assert.ok(!confirmReading(proof,[before,{...heard,...patch}]));
  }
  assert.ok(!confirmReading(proof,[{...before,word:'welcome'},heard]));
  assert.ok(!confirmReading(proof,[{...before,end:3.4},heard]));
  for(const patch of [{sensitive:true},{codes:['fast','unheard']},{codes:['missing']},
    {cue:{...f.cue,text:'Never.'}},{cue:{...f.cue,text:'Twelve.'}}]){
    assert.equal(decide({...f,...patch},'check').proof,undefined);
  }
});
test('ordinary verdicts are retained for unobserved edges and invalid word data',()=>{
  const x=pair('We shared a final message before departure','We shared a','',{sensitive:false});
  assert.equal(decide(x,'uncertain').why,'evidence');
  assert.equal(decide({...x,cue:{...x.cue,end:5500}},'uncertain').listen,false);
  assert.ok(decide({...x,cue:{...x.cue,end:5500}},'check').listen);
  const f=pair(sub,raw,alt);
  f.clocks[2][2]=NaN;
  assert.ok(decide(f,'check').listen);
  assert.ok(decide(pair('1','one'),'check').listen);
});
test('a repeated expansion is required, two competing bare abbreviations are not interchangeable',()=>{
  const x=pair('World Health Organization WHO supports the world health organization',
    'who supports the world health organization','WHO supports the World Health Organization',{sensitive:false});
  assert.equal(decide(x,'uncertain','check').why,'abbreviation');
  for(const f of [
    pair('WHO','WTO','WTO',{sensitive:false}),
    pair('World Health Organization WHO','who','WHO',{sensitive:false}),
    {...x,alternative:'who supports the world health organization'},
    {...x,codes:['shift','text']}
  ])assert.ok(decide(f,'uncertain','check').listen);
});
function spoken(text,conf=.91){
  return text.split(' ').map((word,i)=>({word,start:i/2,end:i/2+.3,conf}));
}
test('two recognizers must agree on the changed word in the same context',()=>{
  const raw='the team agreed on the consolation committee report today';
  const text=raw.replace('consolation','conciliation');
  const f=pair(text,raw,'',{sensitive:false,substantial:false,spans:[]});
  const proof=wordProof(f,'uncertain');
  assert.ok(proof);
  assert.equal(confirmReading(proof,spoken(raw)),'corroborated');
  assert.deepEqual(applyReading({listen:false},'corroborated'),{listen:true,why:'corroborated'});
  for(const sample of [spoken(text),spoken(raw,.43),spoken(raw+' '+raw),spoken('consolation'),
    spoken(raw.replace('committee','different')),spoken(raw.replace('the consolation','a consolation'))]){
    assert.equal(confirmReading(proof,sample),null);
  }
  assert.deepEqual(listeningWindow(f,18,proof),{start:0,end:4.75});
  for(const end of [2,NaN,Infinity])assert.equal(listeningWindow(f,end,proof),null);
  for(const patch of [{sensitive:true},{substantial:true},{codes:['text','shift']},
    {cue:{...f.cue,end:18200}},{cue:{...f.cue,text:text.replace('conciliation','Constance')}},
    {cue:{...f.cue,text:text.replace('conciliation','seven')}}]){
    assert.equal(wordProof({...f,...patch},'check'),null);
  }
});
test('only a complete, credible reading can explain a weak non-priority substitution',()=>{
  const raw='the team agreed on the consolation committee report today';
  const text=raw.replace('consolation','conciliation');
  const f=pair(text,raw,'',{sensitive:false,substantial:false,uncertain:true,spans:[]});
  const proof=wordProof(f,'check');
  assert.equal(confirmReading(proof,spoken(text)),'reading');
  assert.equal(confirmReading(proof,spoken(text,.1)),null);
  assert.equal(confirmReading(proof,spoken('yesterday '+text)),null);
  assert.equal(confirmReading(proof,spoken(text.replace('the team','a team'))),null);
  assert.deepEqual(applyReading({listen:true},'reading'),{listen:false,why:'reading'});
  const strong={listen:true,why:'evidence'};
  assert.equal(applyReading(strong,'reading'),strong);
  assert.equal(applyReading({listen:false},'reading').why,undefined);
  assert.equal(confirmReading(wordProof({...f,uncertain:false},'check'),spoken(text)),null);
});
test('a strong overlapping word at the very end can raise a warning but cannot settle a name',()=>{
  const text='the guests gathered outside the station in bright meadow';
  const fast=text.replace('meadow','yellow');
  const f=pair(text,fast,'',{substantial:false,sensitive:false,spans:[]});
  const proof=wordProof(f,'uncertain');
  assert.ok(proof?.edges.length);
  const words=spoken(fast);
  assert.equal(confirmReading(proof,words),'corroborated');
  assert.equal(confirmReading(proof,spoken(text)),null);
  const last=words.at(-1);
  for(const patch of [{start:last.start+2,end:last.end+2},{word:'marsh'},{conf:.6}]){
    assert.equal(confirmReading(proof,[...words.slice(0,-1),{...last,...patch}]),null);
  }
  const phrase='в примере использована другая степень освещения';
  const raw=phrase.replace('освещения','посвещения');
  const edge=wordProof(pair(phrase,raw,'',{substantial:false,sensitive:false,spans:[]}),'uncertain');
  const reading=spoken(raw.replace('посвещения','посвящения'));
  assert.equal(confirmReading(edge,reading),'spelling');
  assert.ok(applyReading({listen:false},'spelling').listen);
});
test('a single anchor beside a clipped edge cannot create a warning on its own',()=>{
  const text='we heard the final proposal intended for the regional committee';
  const f=pair(text,'we heard the');
  f.sensitive=false;
  f.uncertain=true;
  f.cue.end=f.clocks.at(-1)[1]+550;
  assert.equal(decide(f,'uncertain').why,'evidence');
  f.cue.end=f.clocks.at(-1)[1]-720;
  assert.equal(decide(f,'uncertain').listen,false);
  assert.equal(decide(f,'uncertain','check').listen,true);
  const head=pair('it means that we can confidently predict what people hear',
    'that what people hear','',{sensitive:false});
  for(const pair of head.clocks){pair[0]+=2700;pair[1]+=2700}
  head.cue.end=head.clocks.at(-1)[1];
  assert.equal(decide(head,'uncertain').listen,false);
  assert.equal(decide(head,'check').listen,true);
});
