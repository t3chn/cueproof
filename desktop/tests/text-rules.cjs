// End-to-end text guard checks and speech-alignment edge cases without a server.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {controlled}=require('../../research/connector-eval.cjs');
const source=['alignment','verification','text-weights','text-review','connectors']
  .map(name=>fs.readFileSync('gui/'+name+'.js','utf8')).join('\n');
const api=new Function('t',source+'\nreturn {inspectSpeech,isDispute,classifyText,localTextNote,offlineTextReview,textEdits,textExcerpt,textReviewClips,focusClips,groupTextReviews,lowTextRisk}')((a,b)=>a);

function align(subtitle,heard){
  const cues=subtitle?[{start:0,end:3000,text:subtitle,index:1}]:[];
  const words=heard.split(' ').map((word,i,a)=>({word,start:i*3/a.length,end:(i+1)*3/a.length,conf:.95}));
  const result=api.inspectSpeech(cues,{duration:5,words},500,20);
  return result.findings.find(api.isDispute);
}
function pair(subtitle,heard,extra={}){
  return {cue:{text:subtitle},speech:heard,codes:['text'],...extra};
}

for(const [lang,examples]of Object.entries(controlled)){
  test(lang+' numbers, units, negations, names, days, obligations and missing speech',()=>{
    for(const [important,s,h]of examples){
      const f=align(s,h);
      if(important)assert.ok(f,s);
      if(!f)continue;
      const {verdict}=api.classifyText(f,lang);
      // Alignment can end on часа before дня. Never manufacture an
      // equivalent time when the actual transcript lacks the qualifier.
      if(s.includes('14 часов')&&!f.speech.endsWith('дня.')){
        assert.notEqual(verdict,'match');
      }else assert.equal(verdict==='check',important,s);
      const result=api.localTextNote(f,lang);
      assert.ok(result.reason&&!result.reason.includes('undefined'));
      assert.equal(result.verdict,verdict);
    }
  });
}
test('only explicit and matching hours can be treated as equivalent',()=>{
  for(const [lang,a,b]of [
    ['ru','Поезд пришёл в 14 часов.','Поезд пришёл в два часа дня.'],
    ['en','We arrived at 2 pm.','We arrived at two in the afternoon.'],
    ['en','We left at 12 a.m.','We left at twelve in the morning.']
  ])assert.equal(api.classifyText(pair(a,b),lang).verdict,'match',b);
  for(const [lang,a,b]of [
    ['ru','Поезд пришёл в 14 часов.','Поезд пришёл в два часа ночи.'],
    ['ru','Поезд пришёл в 14 часов.','Поезд пришёл в два часа.'],
    ['en','We arrived at 2 pm.','We arrived at two in the morning.'],
    ['en','We left at 12 a.m.','We left at 12 p.m.'],
    ['en','We arrived at 2 pm.','We never arrived at two in the afternoon.']
  ])assert.notEqual(api.classifyText(pair(a,b,{sensitive:true}),lang).verdict,'match',b);
});
test('guard a mismatch when a second recognizer favors the subtitle',()=>{
  const f=pair('We should not go.','We should go.',{sensitive:true,check:{verdict:'subtitle'}});
  assert.equal(api.classifyText(f,'en').verdict,'check');
  assert.equal(api.classifyText(pair('We arrive in April','We arrive in May'),'en').verdict,'check');
  assert.equal(api.classifyText(pair('Мы уедем в июле','Мы уедем в июне'),'ru').verdict,'check');
});
test('a short stray sound or an oversized passage gets no confident verdict',()=>{
  for(const f of [
    {speech:'uh',codes:['missing'],uncertain:true},
    pair('word '.repeat(280),'four words in total'),
    pair('a '.repeat(140),'b '.repeat(135)),
    pair('a','b',{alternative:'a'.repeat(8192)})
  ])assert.equal(api.classifyText(f,'en').verdict,'uncertain');
});
test('quotes in a note are source spans, never fabricated digits or partial words',()=>{
  assert.equal(api.textExcerpt('paid thirty dollars',['30']),'');
  assert.equal(api.textExcerpt('The train',['rain']),'');
  assert.equal(api.textExcerpt('He took the Train',['train']),'Train');
  assert.equal(api.textExcerpt('Ёж',['еж']),'Ёж');
});
test('bounded edit spans recover the new reading with repeated and reordered tokens',()=>{
  for(const [a,b]of [[[],['x']],[['a'],[]],[['a','a','b'],['b','a','x','a']],
      [['я','не','был','там'],['я','там','был']]]){
    const edits=api.textEdits(a,b);
    const out=[...a];
    for(const e of [...edits].reverse()){
      assert.deepEqual(e.b,b.slice(e.y,e.stop));
      assert.deepEqual(e.a,a.slice(e.x,e.end));
      out.splice(e.x,e.end-e.x,...e.b);
    }
    assert.deepEqual(out,b);
  }
  assert.equal(api.textEdits(new Array(257).fill('a'),['b']),null);
});
test('the offline check preserves input, IDs and cancellation',()=>{
  const lines=[align('Three euros','five euros'),align('I do not agree','I do agree')];
  const saved=structuredClone(lines);
  const control=new AbortController();
  const result=api.offlineTextReview(lines,'en',control.signal);
  assert.deepEqual(result.reviews.map(r=>r.id),[1,2]);
  assert.deepEqual(lines,saved);
  control.abort();
  assert.throws(()=>api.offlineTextReview(lines,'en',control.signal),{name:'AbortError'});
});

function timed(a,b){
  const clocks=b.split(' ').map((_,i)=>[1000+i*1700,1700+i*1700]);
  const to=clocks.at(-1)[1];
  return {cue:{text:a,start:1000,end:to},codes:['text'],speech:b,from:1000,to,clocks};
}
const contains=(clips,a,b)=>clips.some(c=>c.start*1000<=a&&c.end*1000>=b);
test('audition both separated substitutions without trimming the final one',()=>{
  const f=timed('the small box is here next to the red door','the large box is here next to the blue door');
  const clips=api.textReviewClips(f,30);
  assert.equal(clips.length,2);
  for(const i of [1,8])assert.ok(contains(clips,...f.clocks[i]));
});
test('deletions get audio between neighboring words, including empty edge positions',()=>{
  const f=timed('first we must quickly move towards the last train now','we must move towards the last train');
  const clips=api.textReviewClips(f,30);
  assert.ok(contains(clips,1000,1000));
  assert.ok(contains(clips,f.clocks[1][1],f.clocks[2][0]));
  assert.ok(contains(clips,f.to,f.to));
});
test('two possible positions of a repeated word are both heard',()=>{
  const f=timed('one two three four five six seven','one two three three four five six seven');
  const clips=api.textReviewClips(f,30);
  assert.ok(contains(clips,...f.clocks[2]));
  assert.ok(contains(clips,...f.clocks[3]));
});
test('fall back safely with invalid word times and avoid unbounded previews',()=>{
  for(const mutate of [
    f=>f.clocks.pop(),f=>f.clocks[2][1]=NaN,f=>f.clocks.reverse(),f=>f.clocks[2][1]=100000
  ]){
    const f=timed('we arrived at the station','we left at the station');
    mutate(f);
    assert.deepEqual(api.textReviewClips(f,30),[]);
  }
  const long=timed('I saw a big red bird today','I saw a big red bird');
  long.cue.end=1e13;
  const clips=api.textReviewClips(long,1e11);
  assert.ok(clips.length===1&&clips[0].end<=long.to/1000+3.45);
});
test('preserve original clips for a priority finding',()=>{
  const f=timed('red and blue and white and grey','red and blue and white and green');
  f.sensitive=true;
  assert.deepEqual(api.textReviewClips(f,30),api.focusClips(f,30));
  f.spans=[{from:7000,to:7900}];
  assert.deepEqual(api.textReviewClips(f,30),api.focusClips(f,30));
});
test('batch size uses UTF-8 and includes alternate readings',()=>{
  const f=pair('два','two',{alternative:'dos'});
  const a=[f,f,f,f,f];
  assert.deepEqual(api.groupTextReviews(a,8,24).map(g=>g.length),[2,2,1]);
  assert.deepEqual(api.groupTextReviews(a,2,99).map(g=>g.length),[2,2,1]);
  assert.throws(()=>api.groupTextReviews([f],8,11),/long/);
});

test('lower risk requires two weak signals and an otherwise ordinary text finding',()=>{
  const row={cue:{text:'They are here.'},speech:'They’re here',codes:['text']};
  const test=(v,local,extra={})=>api.lowTextRisk({...row,...extra},v,local);
  for(const verdict of ['asr','match']){
    assert.equal(test(verdict,'match'),true);
    assert.equal(test('asr',verdict),true);
    for(const other of ['check','uncertain',undefined]){
      assert.equal(test(verdict,other),false);
      assert.equal(test(other,verdict),false);
    }
    for(const extra of [{sensitive:true},{completion:true},{cue:null},{speech:''},{codes:['missing']},
      {codes:['text','shift']},{codes:['fast','text']}])assert.equal(test(verdict,'match',extra),false);
  }
});

test('the shortest edit script preserves positions and ties even with repeated prefixes',()=>{
  const lists=[[]];
  for(let length=1;length<=4;length++){
    for(let mask=0;mask<(1<<length);mask++)
      lists.push(Array.from({length},(_,i)=>mask&(1<<i)?'yes':'no'));
  }
  // Enumerate both choices on short strings independently of the matrix.
  function reference(a,b,i=0,j=0){
    if(i===a.length)return 'I'.repeat(b.length-j);
    if(j===b.length)return 'D'.repeat(a.length-i);
    if(a[i]===b[j])return 'M'+reference(a,b,i+1,j+1);
    const left=reference(a,b,i+1,j),right=reference(a,b,i,j+1);
    return left.length<=right.length?'D'+left:'I'+right;
  }
  for(const a of lists)for(const b of lists){
    const path=reference(a,b);
    let i=0,j=0;
    const expected=[];
    for(const op of path){
      if(op==='M'){i++;j++;continue}
      let e=expected.at(-1);
      if(!e||e.end!==i||e.stop!==j){
        e={x:i,y:j,a:[],b:[],end:i,stop:j};
        expected.push(e);
      }
      if(op==='I'){e.b.push(b[j++]);e.stop=j}
      else {e.a.push(a[i++]);e.end=i}
    }
    assert.deepEqual(api.textEdits(a,b),expected);
  }
  assert.equal(api.textEdits(Array(129).fill('yes'),Array(129).fill('yes')),null);
});
