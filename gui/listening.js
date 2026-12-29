// Decide what to replay after an optional text check. This never changes
// the speech report, the provider's reply or the state of an edit.
function reviewFacts(f){
  if(!f.cue?.text||!f.speech||!f.clocks?.length||f.completion||
     f.cue.text.length+f.speech.length+(f.alternative?.length||0)>8192)return null;
  const a=tokens(f.cue.text),b=tokens(f.speech);
  if(b.length!==f.clocks.length||!a.length||!b.length||
     f.clocks.some(([,,c])=>!Number.isFinite(c)||c<0||c>1))return null;
  const edits=textEdits(a,b);
  if(!edits?.length)return null;
  return {a,b,edits,confidence:i=>f.clocks[i][2]};
}

function strongDifference(f,{a,b,edits,confidence}){
  if(!prioritySpeech(f))return false;
  for(const e of edits){
    // A trailing clause may run off the end of a noisy transcription.
    const content=w=>w.length>=4&&!grammar.has(w);
    // One shared word cannot anchor a clipped clause. Allow a second of
    // silence inside the cue but at most the usual half-second of spill
    // into an adjacent cue. An isolated token there may belong to it.
    const leftGap=f.clocks[0][0]-f.cue.start,rightGap=f.cue.end-f.clocks.at(-1)[1];
    const near=gap=>gap>=-500&&gap<=1000;
    const covered=(Math.min(e.x,e.y)>=2||near(leftGap))&&
      (Math.min(a.length-e.end,b.length-e.stop)>=2||near(rightGap));
    if(covered&&e.a.length>=e.b.length+3&&e.a.filter(content).length>=2&&
       rankTokens(e.a).keys.length>1)return true;
    if(covered&&e.x===0&&e.a.length>e.b.length&&e.a.some(content)&&
       /^[\p{L}’'\- ]{1,36}[.!?…]\s/u.test(plain(f.cue.text))&&a[e.end]===b[e.stop])return true;
    if(f.uncertain||e.a.length!==1||e.b.length!==1||confidence(e.y)<.9)continue;
    const left=e.a[0],right=e.b[0];
    if(content(left)&&content(right)&&!lowImpact(e.a,e.b)&&textDistance(left,right)>=.65&&
        e.x>0&&e.end<a.length&&e.y>0&&e.stop<b.length)return true;
  }
  return false;
}

// Capitalization alone is unreliable for foreign names. Only flag an
// alternative within a title if the line itself names the same entity,
// the two spellings agree closely and both neighbors are in place.
function recurringName(f){
  if(!f.alternative||f.sensitive||f.check||f.codes.length!==1||f.codes[0]!=='text'||
     f.alternative.length>8192||!/\p{Lu}\p{Ll}{2,}\s+\p{Lu}\p{Ll}{3,}/u.test(f.alternative))return false;
  const facts=reviewFacts(f);
  if(!facts)return false;
  const {a,b,edits,confidence}=facts,alt=tokens(f.alternative);
  const titles=new Set(Array.from(f.alternative.matchAll(/(?<!\p{L})\p{Lu}\p{Ll}{2,}\s+\p{Lu}\p{Ll}{3,}(?!\p{L})/gu),
    m=>tokens(m[0]).join(' ')));
  for(const e of edits){
    if(e.a.length!==1||e.b.length!==1||!e.x||!e.y||e.end>=a.length||e.stop>=b.length)continue;
    const x=a[e.x],y=b[e.y],left=b[e.y-1],right=b[e.stop];
    if(Math.min(x.length,y.length)<4||grammar.has(x)||grammar.has(y)||lowImpact(e.a,e.b)||
       confidence(e.y)<.7||textDistance(x,y)<.4||a[e.x-1]!==left||a[e.end]!==right)continue;
    for(let i=1;i+1<alt.length;i++){
      const z=alt[i];
      if(alt[i-1]!==left||alt[i+1]!==right||!titles.has(left+' '+z)||spellingEdits(y,z)>1||
         textDistance(x,z)<.4)continue;
      if(a.some(k=>k!==x&&k.length>=5&&spellingEdits(k,z)<=1&&b.includes(k)))return true;
    }
  }
  return false;
}

// A written expansion followed by its initials can become a single
// acronym in speech. Require a repeated expansion in this very line and
// a matching capitalized reading. A bare change between two codes stays.
function repeatedExpansion(f,{a,b,edits}){
  if(edits.length!==1||!f.alternative)return false;
  const e=edits[0];
  if(e.b.length>1)return false;
  const word=e.b[0]||b[e.stop],parts=e.b.length?e.a.slice(0,-1):e.a;
  const short=e.b.length?e.a.at(-1):a[e.end];
  if(!word||parts.length<2||parts.length>7||flaggedTerms(parts))return false;
  if(!/^\p{L}{2,7}$/u.test(word)||parts.map(k=>k[0]).join('')!==short)return false;
  if(!plain(f.alternative).match(/[\p{L}\p{N}]+/gu)?.includes(word.toUpperCase()))return false;
  if(word!==short&&word.replace(/[aeiouаеёиоуыэюя]/g,'')!==short)return false;
  return a.some((_,i)=>(i>=e.end||i+parts.length<=e.x)&&parts.every((v,j)=>v===a[i+j]));
}

// Normalize unambiguous compound ordinals only in this supporting
// reading. The main alignment and its number warnings remain unchanged.
function listeningTokens(keys){
  const ordinals=['','first','second','third','fourth','fifth','sixth','seventh','eighth','ninth'];
  const out=[];
  for(const k of rankTokens(keys).keys){
    const n=ordinals.indexOf(k);
    if(n>0&&/^[2-9]0$/.test(out.at(-1)))out.push(String(Number(out.pop())+n)+(['','st','nd','rd'][n]||'th'));
    else out.push(k);
  }
  // Normalize a day only beside an English month. "First" elsewhere
  // may describe sequence or rank. Reject invalid ordinal suffixes.
  const day=word=>{
    const m=/^([1-9]|[12]\d|3[01])(st|nd|rd|th)?$/.exec(word);
    if(!m)return '';
    const n=Number(m[1]),suffix=n>=11&&n<=13?'th':(['','st','nd','rd'][n%10]||'th');
    return !m[2]||m[2]===suffix?m[1]:'';
  };
  for(let i=1;i<out.length;i++){
    const month=k=>/^(january|february|march|april|may|june|july|august|september|october|november|december)$/.test(k);
    if(month(out[i])&&day(out[i-1]))out[i-1]=day(out[i-1]);
    else if(month(out[i-1])&&day(out[i]))[out[i-1],out[i]]=[day(out[i]),out[i-1]];
  }
  return out;
}

// A printed number sign may be read aloud. Require the whole sentence,
// including the exact quantity and both decodings. The formatter sometimes
// substitutes the sign for the first letter of the spoken Russian word.
function numberSignReading(f){
  if(f.check)return false;
  const marker=/(^|[^\p{L}\d#№])([№#])\s*(?=[1-9]\d{0,5}(?![\p{L}\d]))/gu;
  const expand=(s,word)=>s.replace(marker,(_,prefix)=>prefix+word+' ');
  const normalize=s=>rankTokens(tokens(s)).keys.join(' ');
  const spoken=normalize(f.alternative);
  for(const word of ['номер','number']){
    const title=expand(f.cue.text,word);
    if(title===f.cue.text||normalize(title)!==spoken)continue;
    const written=word==='номер'?f.speech.replace(/№омер(?=\s*[1-9]\d*\b)/giu,'номер'):f.speech;
    if(normalize(written)===spoken)return true;
  }
  return false;
}
function articleOnly(e){
  return e.a.length+e.b.length===1&&/^(a|an|the)$/.test(e.a[0]||e.b[0]);
}

// A supporting reading has to recover the exact amount in context.
// Reject ambiguous anchors, a competing amount and changes of sign, unit,
// polarity or subject. A low recognizer score on its own proves nothing.
function amountEvidence(f,facts){
  if(!facts||!f.sensitive||f.codes.length!==1||f.spans?.length!==1||f.spans[0].kind!=='risk')return null;
  const {a,b,edits}=facts;
  if(movedPolarity(a,b)||prefixChange(a,b)||changedMeasure(a,b,true))return null;
  // Do not reuse the ranker's low-impact class. It also covers dropped
  // demonstratives and pronouns. One recovered amount cannot clear them.
  const changes=edits.filter(e=>!articleOnly(e));
  if(changes.length!==1)return null;
  const edit=changes[0];
  if(!edit.a.some(cardinal)||edit.b.some(w=>numberWords.has(w)||/\d/.test(w)||polarity(w)))return null;
  const left=listeningTokens(a),right=listeningTokens(b);
  const diff=textEdits(left,right)?.filter(e=>!articleOnly(e));
  if(diff?.length!==1)return null;
  const e=diff[0];
  const digits=w=>/^(?:0|[1-9]\d{0,5})(?:st|nd|rd|th)?$/.test(w);
  const at=e.a.findIndex(digits);
  if(at<0||e.a.length!==1||e.b.length>2||e.b.some(k=>measures.has(k)||textCalendar(k)))return null;
  const pos=e.x+at;
  if([left[pos-1],left[pos+1]].some(k=>k&&(polarity(k)||digits(k))))return null;
  const l=Math.max(0,pos-2),r=Math.min(left.length,pos+3);
  const match=left.slice(l,r);
  if(match.length<3||!match.some(w=>w.length>=3&&!digits(w)))return null;
  if(match.some((w,i)=>i!==pos-l&&(digits(w)||polarity(w))))return null;
  // Never let one recognizer break a tie between two credible amounts
  // in the same slot, even when a later reading supports the subtitle.
  const competing=text=>{
    if(!text)return false;
    const stream=listeningTokens(tokens(text));
    for(let j=0;j<=stream.length-match.length;j++){
      const rival=stream[j+pos-l];
      if(rival!==left[pos]&&digits(rival)&&match.every((w,k)=>k===pos-l||w===stream[j+k]))return true;
    }
    return false;
  };
  if(competing(f.alternative)||competing(f.check?.text))return null;
  return {match,value:left[pos]};
}
function supportsAmount(proof,text){
  if(!proof||!text||text.length>8192)return false;
  const stream=listeningTokens(tokens(text));
  const {match,value}=proof;
  let hits=0;
  for(let i=0;i<=stream.length-match.length;i++){
    if(!match.every((w,k)=>w===stream[i+k]))continue;
    if(flaggedTerms([stream[i-1],stream[i+match.length]].filter(Boolean)))return false;
    hits++;
  }
  return hits===1&&stream.filter(w=>w===value).length===1;
}

// The fast pass sometimes misses a whole short cue. Only restore a word
// heard within its own time slot. A match in either neighboring cue cannot
// account for this one. Never clear a separate speed or timing warning.
function gapProof(f){
  if(f.check||f.sensitive||f.codes.length!==1||f.codes[0]!=='unheard'||f.speech||
     !f.cue?.text||f.cue.text.length>128)return null;
  const {start,end,text}=f.cue,keys=tokens(text);
  if(!(end-start>=300&&end-start<=4000)||!keys.length||keys.length>4||
      !keys.some(k=>k.length>=4)||flaggedTerms(keys))return null;
  return {gap:keys,start,end};
}
function heardGap(proof,words){
  if(!proof?.gap||!Array.isArray(words)||!words.length)return false;
  const {gap,start,end}=proof;
  if(words.some(w=>!Number.isFinite(w.conf)||!Number.isFinite(w.start)||!Number.isFinite(w.end)||w.end<=w.start))return false;
  const timed=wordList(words);
  const inside=timed.filter(w=>w.start+w.end>=2*start&&w.start+w.end<2*end);
  if(inside.length!==gap.length)return false;
  if(!inside.every((w,i)=>w.key===gap[i]&&w.conf>=.7&&w.conf<=1&&
     Math.min(end,w.end)-Math.max(start,w.start)>=(w.end-w.start)*.55))return false;
  const k=timed.indexOf(inside[0]);
  if(!inside.every((w,i)=>timed[k+i]===w))return false;
  if(timed[k-1]?.end>start+100||timed[k+inside.length]?.start<end-100)return false;
  // A common word on both sides of the boundary cannot locate the cue.
  return timed.every((_,i)=>i===k||!gap.every((word,j)=>timed[i+j]?.key===word));
}
// A complete second reading can settle a noisy spelling. Conversely,
// independently recognizing the same changed content word is a reason
// to listen even when both text reviewers dismissed it.
function wordProof(f,local){
  if(prioritySpeech(f)||!['uncertain','check'].includes(local)||f.sensitive||f.completion||!f.cue||!f.speech||
     f.codes.length!==1||f.codes[0]!=='text'||f.cue.end-f.cue.start>17500)return null;
  const facts=reviewFacts(f);
  if(!facts)return null;
  const {a,b,edits}=facts;
  if(Math.min(a.length,b.length)<4||edits.length>4||
     sensitiveChange(a,b)||changedMeasure(a,b,true))return null;
  // Two isolated syllables after a pause are a reason to sample across
  // the boundary. They cannot by themselves add or clear a warning.
  if(local==='uncertain'&&f.boundary&&a.at(-1).length>=4&&textDistance(a.at(-1),f.boundary.last)<.35)
    return {boundary:f.cue.end,left:a.slice(-3),right:f.boundary.following};
  const word=w=>/^\p{L}{4,}$/u.test(w)&&!grammar.has(w)&&!numberWords.has(w)&&!textCalendar(w);
  const enoughChange=([a],[b])=>{
    const difference=textDistance(a,b);
    return difference>=.18||local==='uncertain'&&Math.round(difference*Math.max(a.length,b.length))>=2;
  };
  const changes=edits.filter(e=>e.a.length===1&&e.b.length===1&&word(e.a[0])&&word(e.b[0])&&
      e.x>=2&&e.y>=2&&e.end+2<=a.length&&e.stop+2<=b.length&&!lowImpact(e.a,e.b)&&
      enoughChange(e.a,e.b)).map(e=>({...e,time:f.clocks[e.y]}));
  // A final name may have no words on the right to anchor it. Only
  // reconsider a strong reading with a matching previous content word.
  const edges=edits.filter(e=>e.end===a.length&&e.stop===b.length&&e.a.length===1&&e.b.length===1&&
    word(e.a[0])&&word(e.b[0])&&word(a[e.x-1])&&a[e.x-1]===b[e.y-1]&&facts.confidence(e.y)>=.9&&
    e.a[0].slice(0,4)!==e.b[0].slice(0,4)&&!lowImpact(e.a,e.b)).map(e=>({e,time:f.clocks[e.y]}));
  if(!changes.length&&!edges.length&&!(f.uncertain&&local==='check'))return null;
  const weak=f.uncertain||edits.some(e=>e.b.some((_,i)=>facts.confidence(e.y+i)<.85));
  const guard=textSignals(f).guard;
  if(guard&&guard!=='replaced')return null;
  return {a,b,changes,edges,weak};
}
function spellingEdits(a,b){
  return Math.round(textDistance(a,b)*Math.max(a.length,b.length));
}
// A nearby spelling may support a warning, never a dismissal. Require
// one shared location, overlapping clocks and both recognizers closer to
// each other than to the caption. One outer neighbor may itself be noisy.
function similarReading(e,b,read){
  const [start,end,confidence]=e.time;
  const raw=b[e.y],expected=e.a[0];
  if(confidence<.8||raw.length<5||raw.length>64||spellingEdits(expected,raw)<2||
     flaggedTerms(b.slice(e.y-2,e.stop+2)))return false;
  let word;
  for(let i=2;i+2<read.length;i++){
    if(read[i-1].key!==b[e.y-1]||read[i+1].key!==b[e.y+1]||
       (read[i-2].key!==b[e.y-2]&&read[i+2].key!==b[e.y+2]))continue;
    if(word)return false;
    if(flaggedTerms(read.slice(i-2,i+3).map(w=>w.key)))return false;
    word=read[i];
  }
  if(!word||word.conf<.6||!(Math.min(end,word.end)>Math.max(start,word.start)))return false;
  const other=word.key;
  return /^\p{L}{5,64}$/u.test(other)&&other.slice(0,3)===raw.slice(0,3)&&
    !numberWords.has(other)&&!polarity(other)&&!lowImpact(e.a,[other])&&
    spellingEdits(raw,other)===1&&spellingEdits(expected,other)>=2;
}
function wordDecision(proof,words){
  if(!proof||!Array.isArray(words)||!words.length)return null;
  const {a,b,changes,weak}=proof;
  const read=wordList(words),heard=read.map(w=>w.key);
  if(heard.length>256||!heard.length||words.some(w=>!Number.isFinite(w.conf)||w.conf<0||w.conf>1))return null;
  if(weak&&a.join(' ')===heard.join(' ')&&read.every(w=>w.conf>=.4))return 'reading';
  // Use two actual words on both sides of the substitution, with no
  // numeric or polarity crossover and no second copy of that context.
  const at=changes.some(e=>{
    const anchor=b.slice(e.y-2,e.stop+2);
    if(flaggedTerms(anchor))return false;
    let hits=0;
    for(let j=0;j+anchor.length<=heard.length;j++){
      if(!anchor.every((w,k)=>w===heard[j+k]))continue;
      if(!(read[j+2].conf>=.6))return false;
      hits++;
    }
    return hits===1;
  });
  if(at)return 'corroborated';
  if(changes.some(e=>similarReading(e,b,read)))return 'spelling';
  for(const {e,time:[start,end]} of proof.edges){
    const last=read.at(-1);
    if(last.conf<.9||read.at(-2)?.key!==b[e.y-1]||read.at(-2).conf<.7)continue;
    if(!Number.isFinite(start)||!Number.isFinite(end)||!Number.isFinite(last.end)||
       Math.min(end,last.end)<=Math.max(start,last.start))continue;
    if(last.key.slice(0,4)!==e.b[0].slice(0,4))continue;
    if(last.key===e.b[0])return 'corroborated';
    if(Math.min(last.key.length,e.b[0].length)>=7&&
        textDistance(last.key,e.b[0])*Math.max(last.key.length,e.b[0].length)<=1)return 'spelling';
  }
  return null;
}
// Check the end of this cue and the next spoken line. Neither the
// neighboring speaker nor a guess made on a very short clip can serve
// as evidence of extra speech without both unique three-word anchors.
function extraSpeech({left,right,boundary},words){
  if(words.length>128||words.some(w=>![w.conf,w.start,w.end].every(Number.isFinite)||
     w.conf<0||w.conf>1||w.end<=w.start))return false;
  const read=wordList(words);
  const index=matches=>{
    const positions=read.flatMap((_,i)=>matches(i)?[i]:[]);
    return positions.length===1?positions[0]:-1;
  };
  const i=index(n=>left.every((k,j)=>read[n+j]?.key===k));
  const j=index(n=>{
    if(read[n].key!==right[0]||read[n+1]?.key!==right[1])return false;
    const third=read[n+2]?.key;
    if(third===right[2])return true;
    // Allow one letter in a longer word only with a fourth exact anchor.
    return !!third&&right[3]&&read[n+3]?.key===right[3]&&Math.min(third.length,right[2].length)>=6&&
      !flaggedTerms([third,right[2]])&&spellingEdits(third,right[2])===1;
  });
  if(i<0||j-i<5||j-i>7||read[i+2].conf<.7||read[j].conf<.5)return false;
  const between=read.slice(i+3,j);
  return between.every(w=>/^\p{L}{2,}$/u.test(w.key)&&w.conf>=.25&&
    w.start>=boundary-1300&&w.end<=boundary+500)&&between.some(w=>w.conf>=.5)&&
    between[0].start<boundary&&read[j].start>=boundary-100&&
    read.slice(i+3,j+1).every((w,k)=>w.start>=read[i+2+k].end);
}
function confirmReading(proof,words){
  if(!proof||!Array.isArray(words))return null;
  if(proof.boundary)return extraSpeech(proof,words)?'continuation':null;
  if(proof.changes)return wordDecision(proof,words);
  if(proof.gap)return heardGap(proof,words)?'heard':null;
  return supportsAmount(proof,words.map(w=>w.word).join(' '))?'whisper':null;
}
function applyReading(decision,why){
  if(!why||decision.why)return decision;
  if(why==='corroborated'||why==='spelling'||why==='continuation')return {listen:true,why};
  return decision.listen?{listen:false,why}:decision;
}
function prepareListening(f,local,external){
  const ordinary=local==='check'||external==='check';
  const base={listen:ordinary};
  if(f.check?.verdict==='speech'||(!ordinary&&local!=='uncertain'))return base;
  if(ordinary&&!f.speech){
    const proof=gapProof(f);
    return proof?{listen:true,proof}:base;
  }
  if(ordinary&&!f.sensitive&&f.alternative&&f.codes.length===1&&f.codes[0]==='text'&&
     /[№#]/.test(f.cue?.text)&&reviewFacts(f)&&numberSignReading(f))return {listen:false,why:'numberSign'};
  if(!f.sensitive&&local!=='uncertain'&&(local==='check'||external!=='check'||!f.alternative))return base;
  if(local==='uncertain'&&!prioritySpeech(f)&&recurringName(f))return {listen:true,why:'name'};
  if(!ordinary&&!prioritySpeech(f))return base;
  // A lone letter in a single CTC frame is insufficient evidence for
  // a new word. Preserve quantities, negatives and multi-frame sounds.
  if(local==='uncertain'&&external==='check'&&!f.cue&&f.uncertain&&!f.sensitive&&
     f.codes.length===1&&f.codes[0]==='missing'&&f.to>f.from&&f.to-f.from<=40&&
     /^\p{L}$/u.test(f.speech)&&!f.check)return {listen:false,why:'fragment'};
  const facts=reviewFacts(f);
  if(!facts)return base;
  if(!f.sensitive&&local!=='check'&&external==='check'&&f.codes.length===1&&
      f.codes[0]==='text'&&repeatedExpansion(f,facts))return {listen:false,why:'abbreviation'};
  if(local==='uncertain'&&f.check?.verdict!=='subtitle'&&strongDifference(f,facts))
    return {listen:true,why:'evidence'};
  if(!ordinary||f.codes.length!==1||f.codes[0]!=='text')return base;
  const {edits}=facts;
  if(f.sensitive){
    const sameLetters=e=>e.a.join('')===e.b.join('')&&e.a.concat(e.b).every(k=>/^\p{L}+$/u.test(k))&&
      e.a.concat(e.b).some(k=>cardinal(k))&&(e.a.length===1||e.b.length===1);
    if(!movedPolarity(facts.a,facts.b)&&!prefixChange(facts.a,facts.b)&&
       !edits.some(e=>e.a.concat(e.b).some(k=>polarity(k)))&&
       edits.some(sameLetters)&&edits.every(e=>sameLetters(e)||articleOnly(e))&&!changedMeasure(facts.a,facts.b,true)&&
       !f.spans?.some(s=>s.kind!=='risk'))return {listen:false,why:'spacing'};
    const proof=amountEvidence(f,facts);
    if(!proof)return base;
    if(supportsAmount(proof,f.alternative))return {listen:false,why:'format'};
    if(supportsAmount(proof,f.check?.text))return {listen:false,why:'whisper'};
    return {listen:true,proof};
  }
  return base;
}
// Whisper gets the sound only. Keep the context inside the caption when
// possible so an adjacent speaker does not drown out an opening number.
function listeningWindow(f,duration,proof=gapProof(f)){
  if(proof?.changes){
    if(!Number.isFinite(duration)||f.cue.end<=f.cue.start)return null;
    let start=f.cue.start/1000-.25,end=f.cue.end/1000+.25;
    if(end-start<4){start-=1.6;end+=1.6}
    if(!(start<end&&end-start<=18&&f.cue.start>=0&&f.cue.end<=duration*1000))return null;
    return {start:Math.max(0,start),end:Math.min(duration,end)};
  }
  if(proof?.boundary&&Number.isFinite(duration)&&proof.boundary>0&&proof.boundary<duration*1000)
    return {start:Math.max(0,proof.boundary/1000-3.8),end:Math.min(duration,proof.boundary/1000+2.1)};
  if(proof?.gap&&Number.isFinite(duration)&&proof.start>=0&&proof.end<=duration*1000){
    return {start:Math.max(0,proof.start/1000-2.1),end:Math.min(duration,proof.end/1000+2.1)};
  }
  const span=f.spans?.[0];
  if(!span||!f.cue||!Number.isFinite(duration))return null;
  const from=span.from/1000,to=span.to/1000;
  const start=Math.max(0,Math.min(f.cue.start/1000-.13,from-.4),from-3.8);
  const end=Math.min(duration,Math.max(f.cue.end/1000+.13,to+.4),to+3.8);
  if(!(start<=from&&from<=to&&to<=end&&end>start&&end-start<=16))return null;
  return {start,end};
}

function listeningReason(why){
  const explanations={
    evidence:t('Listen again. The transcript points to a changed word or a cut-off phrase.',
      'Стоит послушать. В расшифровке есть замена слова или обрыв фразы.'),
    fragment:t('Set aside. The recognizer picked up a single letter lasting at most 40 ms.',
      'Отложено. Распозналась одна буква длиной до 40 мс.'),
    abbreviation:t('Set aside. The same line spells out the abbreviation.',
      'Отложено. В той же фразе есть расшифровка сокращения.'),
    spacing:t('Set aside. The same characters are grouped differently.',
      'Отложено. Те же буквы и цифры записаны с другими пробелами.'),
    numberSign:t('Set aside. Both readings spell out the number sign and agree on the full line.',
      'Отложено. Знак номера произнесён словом. В обоих вариантах вся фраза совпала.'),
    format:t('Set aside. A second reading from the same recognizer matches the number in context.',
      'Отложено. Во втором варианте того же распознавателя число совпало вместе с соседними словами.'),
    name:t('Check the name. A name that occurs elsewhere in this line may have replaced a word.',
      'Проверьте название. Возможно, здесь звучит имя или название, которое уже есть в этой строке.'),
    continuation:t('Listen between the lines. Whisper heard more words before the next subtitle.',
      'Послушайте стык реплик. Перед следующим субтитром Whisper услышал ещё несколько слов.'),
    spelling:t('Check the word. The two readings are similar to each other but differ from the subtitle.',
      'Проверьте слово. Обе расшифровки похожи друг на друга и отличаются от субтитра.'),
    corroborated:t('Listen again. Both recognizers heard the same replacement in context.',
      'Стоит послушать. Оба распознавателя услышали одну и ту же замену слова в контексте.'),
    reading:t('Set aside. The first reading was uncertain. Whisper heard the full subtitle.',
      'Отложено. Первая расшифровка была неуверенной. Whisper услышал всю фразу как в субтитрах.'),
    heard:t('Set aside. Whisper heard these words within the time of this subtitle.',
      'Отложено. Whisper услышал слова субтитра в нужный момент.'),
    whisper:t('Set aside. Whisper also heard the number in context.',
      'Отложено. Whisper подтвердил число вместе с соседними словами.')
  };
  return explanations[why];
}
