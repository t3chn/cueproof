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

test('the number sign needs two complete readings of the same line and value',()=>{
  const x=pair('Космонавт № 11 вернулся домой','космонавт номер 11 вернулся домой',
    'космонавт номер одиннадцать вернулся домой',{sensitive:false,uncertain:true});
  const y=pair('Call desk #12 right now','call desk number 12 right now',
    'call desk number twelve right now',{sensitive:false});
  for(const f of [x,y,{...x,speech:x.speech.replace('номер','№омер')}]){
    assert.deepEqual(decide(f,'check'),{listen:false,why:'numberSign'});
  }
  for(const f of [
    {...x,speech:x.speech.replace('11','12')},{...x,alternative:x.alternative.replace('одиннадцать','пять')},
    {...x,alternative:''},{...x,sensitive:true},{...x,codes:['text','shift']},
    {...x,cue:{...x.cue,text:x.cue.text.replace('№ ','')}},{...y,alternative:'call desk number twelve tomorrow'},
    {...y,cue:{...y.cue,text:'Call desk #012 right now'}},{...y,alternative:'do not call desk number twelve right now'}
  ])assert.equal(decide(f,'check').listen,true);
});
test('a near spelling requires two local readings further from the caption than each other',()=>{
  const sub='the original national packages at union level were approved';
  const raw=sub.replace('packages','pacts');
  const alt=raw.replace('pacts','packs').replace('original','approved');
  const f=pair(sub,raw,'',{sensitive:false,substantial:false,spans:[]});
  const proof=wordProof(f,'uncertain');
  assert.equal(confirmReading(proof,spoken(alt)),'spelling');
  const offTime=spoken(alt);offTime[3].start+=1;offTime[3].end+=1;
  const low=structuredClone(f);low.clocks[3][2]=.34;
  assert.equal(confirmReading(wordProof(low,'uncertain'),spoken(alt)),null);
  for(const heard of [offTime,spoken(alt,.2),spoken(sub),spoken(alt+' '+alt),
    spoken(alt.replace('national','local')),spoken(alt.replace('union','company')),
    spoken(alt.replace('packs','parts')),spoken(alt.replace('packs','packaged')),
    spoken(alt.replace('approved national','not national'))]){
    assert.equal(confirmReading(proof,heard),null);
  }
  const title='a regional conciliation committee meets this morning';
  const c=pair(title,title.replace('conciliation','concolation'),'',{sensitive:false,substantial:false,spans:[]});
  assert.equal(confirmReading(wordProof(c,'uncertain'),spoken(title.replace('conciliation','consolation'))),'spelling');
  assert.equal(wordProof(c,'check'),null);
});

test('an unusual title needs both readings, the same surroundings and an independent mention',()=>{
  const caption='the Bristol council supports the North Central project this year';
  const heard='the bristol council supports the north bristol project this year';
  const written='The Bristol council supports the North Bristol project this year';
  const f=pair(caption,heard,written,{sensitive:false,substantial:false,spans:[]});
  assert.deepEqual(decide(f,'uncertain','asr'),{listen:true,why:'name'});
  const weak=structuredClone(f);weak.clocks[6][2]=.3;
  for(const line of [
    weak,{...f,alternative:''},{...f,alternative:written.toLowerCase()},
    {...f,alternative:written.replace('North Bristol','North Brighton')},
    {...f,alternative:written.replace('project','building')},
    {...f,cue:{...f.cue,text:caption.replace('Bristol','London')}},
    {...f,check:{verdict:'subtitle'}},{...f,codes:['text','fast']}
  ])assert.equal(decide(line,'uncertain','asr').listen,false);
});
test('a clipped ending needs speech between two unique anchors, not just a neighboring speaker',()=>{
  const f=pair('we must release the update','we must release the updte s w','',{
    sensitive:false,substantial:false,spans:[],boundary:{last:'updte',following:['they','are','awaiting','your']}});
  f.cue.end=3900;
  f.clocks[5]=[3950,3990,.21];f.clocks[6]=[3990,4030,.22];
  const proof=wordProof(f,'uncertain');
  assert.equal(proof.boundary,3900);
  const win=listeningWindow(f,11,proof);
  assert.ok(Math.abs(win.start-.1)<1e-8&&win.end===6);
  const sample=spoken('release the update more news they are awaiting your').map(w=>(
    {...w,start:w.start+1.6,end:w.end+1.6}));
  assert.equal(confirmReading(proof,sample),'continuation');
  assert.ok(applyReading({listen:false},'continuation').listen);
  const edited=(i,word)=>sample.map((w,n)=>i===n?{...w,word}:w);
  assert.equal(confirmReading(proof,edited(7,'waiting')),'continuation');
  for(const words of [
    edited(7,'waiting').slice(0,8),sample.slice(0,5),sample.slice(1),[...sample,...sample],
    edited(6,'have'),edited(7,'ready'),edited(3,'a'),edited(1,'a'),
    sample.map(w=>({...w,conf:.09})),sample.map(w=>({...w,start:w.start+.9,end:w.end+.9})),
    sample.filter((_,i)=>i<3||i>4)
  ])assert.equal(confirmReading(proof,words),null);
  assert.equal(wordProof({...f,boundary:undefined},'uncertain'),null);
  assert.equal(wordProof({...f,sensitive:true},'uncertain'),null);
});

test('local context spans a short break without moving a word or stealing the next cue',()=>{
  const words=(text,start,step=.5)=>text.split(' ').map((word,i)=>({
    word,start:start+i*step,end:start+(i+.8)*step,conf:.9
  }));
  const first={text:'we must release the update',index:1,start:0,end:3900};
  const next={text:'they are awaiting your response',index:2,start:4300,end:6800};
  const phrase=words('we must release the updte',0);
  const check=(tail,cue=next,inspect=false)=>{
    const result=inspectSpeech([first,cue],{duration:12,words:[...phrase,...tail,...words(next.text,4.3)]},500,20);
    const f=result.findings.find(f=>f.cue===first);
    if(inspect){
      assert.equal(f.speech,'we must release the updte');
      assert.equal(f.to,2400);
      assert.equal(prioritySpeech(f),false);
    }
    const proof=wordProof(f,'uncertain');
    return proof?.boundary?proof:null;
  };
  const trace=words('s w',3.95,.04);
  const proof=check(trace,next,true);
  assert.equal(proof.boundary,3900);
  assert.deepEqual(proof.right,['they','are','awaiting','your']);
  assert.equal(check(words('s',3.95,.04)),null);
  assert.equal(check(words('s w',2.5,.04)),null);
  assert.equal(check(words('s w',4.35,.04)),null);
  assert.equal(check(trace,{...next,start:3950,text:'s w '+next.text}),null);
  assert.equal(check(trace,{...next,start:5850}),null);
});
