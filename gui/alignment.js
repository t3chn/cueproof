// The input clock is milliseconds. ASR seconds are converted only at the boundary.
function readCues(raw) {
  const cues=[];
  for(const block of raw.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trim().split(/\n[ \t]*\n+/)){
    const [number,times,...lines]=block.split('\n');
    const invalid=()=>{throw new Error('srt:'+(cues.length+1))};
    function parse(value){
      const m=/^(\d{2,5}):([0-5]\d):([0-5]\d),(\d{3})$/.exec(value.trim());
      if(!m)invalid();
      return (+m[1]*3600 + +m[2]*60 + +m[3])*1000 + +m[4];
    }
    const pair=times?.split('-->');
    if(!/^\d+$/.test(number.trim())||pair?.length!==2||!lines.join('').trim()||lines.some(l=>l.includes('-->')))invalid();
    const [start,end]=pair.map(parse);
    if(end<=start || start<(cues.at(-1)?.start??0))invalid();
    const text=lines.join('\n');
    if(cues.length>=250000 || text.length>65536)throw new Error('capacity');
    cues.push({start,end,text,index:cues.length+1});
  }
  return cues;
}
function plain(text){
  return text.replace(/<\/?(?:b|i|u|font|s|strong|em)(?:\s[^<>\n]{0,256})?>/gi,'')
    .replace(/\{\\[^{}\n]{1,128}\}/g,'');
}
function tokens(text){
  return plain(text).normalize('NFC').toLowerCase().replace(/ё/g,'е')
    .replace(/[’‘ʼ]/g,"'").replace(/−/g,'-')
    .match(/(?<![\p{L}\p{N}])[+-](?=[€$£₽]?\d)|[\p{L}\p{N}]+(?:'[\p{L}]+)*|[%€$£₽]/gu)||[];
}
function wordList(words){
  const list=[];
  // Common words repeat thousands of times in a long recording. Reuse only
  // their tokenization within this pass. Each occurrence keeps its own clock.
  const cache=words.length>256?new Map():null;
  for(const w of words){
    let keys=cache?.get(w.word);
    if(!keys){
      keys=tokens(w.word);
      if(cache&&cache.size<4096&&w.word.length<=64)cache.set(w.word,keys);
    }
    if(!keys.length)continue;
    const start=Math.round(w.start*1000), end=Math.round(w.end*1000);
    if(!Number.isFinite(start)||end<=start)continue;
    for(let i=0;i<keys.length;i++){
      list.push({text:i?'':w.word,key:keys[i],start,end,conf:w.conf??1});
    }
  }
  return list;
}
function lower(list,ms){
  let a=0,b=list.length;
  while(a<b){
    const mid=(a+b)>>>1;
    if(list[mid].start<ms)a=mid+1;else b=mid;
  }
  return a;
}
function median(values){
  const a=values.slice().sort((x,y)=>x-y);
  return a.length?Math.round((a[(a.length-1)>>1]+a[a.length>>1])/2):0;
}
// Only unambiguous phrases can move the search window. Their offsets never
// change the reported times. Repeated dialogue uses local alignment instead.
function estimateOffset(cues,lines,heard){
  if(cues.length<4||heard.length<6)return 0;
  const anchors=new Map();
  for(let i=0;i<lines.length;i++){
    const line=lines[i];
    if(line.length<3)continue;
    const key=line.slice(0,3).join(' ');
    anchors.set(key,anchors.has(key)?null:{ref:cues[i].start,found:undefined});
  }
  for(let i=2;i<heard.length;i++){
    const hit=anchors.get(heard[i-2].key+' '+heard[i-1].key+' '+heard[i].key);
    if(hit)hit.found=hit.found===undefined?heard[i-2].start:null;
  }
  const offsets=[];
  for(const hit of anchors.values())if(hit&&Number.isFinite(hit.found))offsets.push(hit.ref-hit.found);
  const value=median(offsets);
  return offsets.length>=3 && offsets.filter(d=>Math.abs(d-value)<1500).length>=offsets.length*.65 ? value : 0;
}

// Sparse sequence alignment. The prefix tree stores the best ordered chain
// ending before any word. Candidates are restricted to a short time band,
// so a feature-length film does not need a quadratic edit matrix.
function matchRanges(cues,lines,heard,offset){
  const ranges=new Array(cues.length).fill(null);
  if(!heard.length)return ranges;
  const empty={score:0};
  const tree=new Array(heard.length+1).fill(empty);
  const scores=new Float64Array(tree.length);
  function before(i){
    let best=0;
    for(;i>0;i-=i&-i)if(scores[i]>scores[best])best=i;
    return tree[best];
  }
  function put(node){
    for(let i=node.j+1;i<tree.length;i+=i&-i){
      // A parent covers this whole interval. Once this candidate loses,
      // it cannot improve any ancestor either.
      if(scores[i]>=node.score)break;
      scores[i]=node.score;
      tree[i]=node;
    }
  }
  // Each row is ordered by speech position. Walk its predecessor once.
  let prior=[],next=[];
  for(let i=0;i<cues.length;i++){
    const keys=lines[i], start=cues[i].start-offset,end=cues[i].end-offset;
    const duration=end-start;
    for(let k=0;k<keys.length;k++){
      const target=start+duration*(k+.5)/keys.length;
      const a=Math.max(lower(heard,target-12500),lower(heard,target)-90);
      const stop=Math.min(heard.length,a+180);
      let cursor=0;
      for(let j=a;j<stop;j++){
        const word=heard[j];
        if(word.start>target+12500)break;
        const exact=keys[k]===word.key;
        const center=(word.start+word.end)/2;
        const diff=Math.abs(center-target)/1000;
        if(!exact && (center<start-70 || center>end+70 || diff>3))continue;
        // One distant "yes" or "and" is not evidence for a shifted line.
        if (diff>3 && exact && (keys.length===1 || !(
          (k>0 && keys[k-1]===heard[j-1]?.key) ||
          (k+1<keys.length && keys[k+1]===heard[j+1]?.key))))continue;
        const reward=exact?6-Math.min(4.8,diff*.7):1.1-diff*.25;
        while(cursor<prior.length&&prior[cursor].j<j-1)cursor++;
        const nearby=cursor<prior.length&&prior[cursor].j===j-1?prior[cursor]:null;
        const best=before(j);
        const adjacent=nearby && (nearby.i===i || heard[j].start-heard[j-1].end<600);
        const bonus=adjacent ? (exact?.95:.28) : 0;
        const contiguous=bonus && nearby.score+bonus>=best.score;
        const prev=contiguous?nearby:best;
        next.push({i,j,k,prev,score:prev.score+reward+(contiguous?bonus:0)});
      }
      for(const node of next)put(node);
      const spare=prior;
      prior=next;
      next=spare;
      next.length=0;
    }
  }
  for(let n=before(heard.length);n!==empty;n=n.prev){
    if(!ranges[n.i])ranges[n.i]={first:n.j,last:n.j,head:n.k,tail:n.k};
    else {ranges[n.i].first=n.j;ranges[n.i].head=n.k}
  }
  // Attach an immediately adjacent word group only on the unmatched side
  // of a partially aligned cue. Never cross another cue or a pause.
  const spans=ranges.map((r,i)=>r&&({...r,i})).filter(Boolean);
  for(const [p,r] of spans.entries()){
    const keys=lines[r.i];
    const attached=ranges[r.i];
    const left=p?ranges[spans[p-1].i].last:-1,right=spans[p+1]?.first??heard.length;
    const anchored=keys[r.head]===heard[r.first].key||keys[r.tail]===heard[r.last].key;
    // An entirely different line can otherwise anchor to a random word in
    // its middle. Keep the unclaimed phrase together inside the cue. When
    // there is an anchor, only attach an immediately adjacent sign/negation.
    const start=cues[r.i].start-offset,end=cues[r.i].end-offset;
    const inside=w=>w.start+w.end>=2*start && w.start+w.end<2*end;
    const attach=(word,gap)=>inside(word)&&(anchored?gap<350&&!!polarity(word.key):gap<700);
    while(attached.first>left+1 && r.first-attached.first<40){
      const j=attached.first-1;
      const word=heard[j],gap=heard[j+1].start-word.end;
      // A clipped initial "не" can straddle the estimated boundary. Only
      // relink a short, unclaimed negative to an anchored following word.
      const leading=anchored&&j===r.first-1&&r.head===0&&polarity(word.key)&&
        word.start>=start-140&&word.end>=start-40&&word.end<=end&&gap<220&&
        (!r.i||cues[r.i-1].end-offset<=word.start);
      if(!leading&&!attach(word,gap))break;
      attached.first=j;
    }
    while(attached.last+1<right && attached.last-r.last<40){
      const j=attached.last+1;
      if(!attach(heard[j],heard[j].start-heard[j-1].end))break;
      attached.last=j;
    }
    // One written token at the edge can span several spoken words.
    // Expand only across unclaimed speech inside the cue. A neighbouring
    // line, a pause or an ordinary new phrase must remain separate.
    if(anchored){
      // A spoken amount can have more words than the written value. If
      // alignment ends on the amount, include its immediately following
      // unit. A different unit must also stay visible on this line.
      const endsWithUnit=keys.length>1&&measures.has(keys.at(-1))&&cardinal(keys.at(-2));
      if(endsWithUnit&&r.tail===keys.length-1&&cardinal(heard[attached.last].key)){
        for(let k=attached.last+1;k<Math.min(right,attached.last+9);k++){
          const word=heard[k];
          if(!inside(word)||word.start-heard[k-1].end>350)break;
          if(measures.has(word.key)){attached.last=k;break}
          if(!cardinal(word.key)&&!/^(?:and|thousand|тысяч[аи]?)$/.test(word.key))break;
        }
      }
      for(const direction of [-1,1]){
        const first=direction===-1;
        const edge=first?'first':'last',k=first?r.head:r.tail;
        if(k!==(first?0:keys.length-1))continue;
        const source=keys[k],word=heard[attached[edge]].key;
        if(source===word)continue;
        const quantity=t=>cardinal(t)||t==='thousand'||/^тысяч[аи]?$/.test(t);
        const compound=cardinal(source)&&(quantity(word)||
          word==='and'&&quantity(heard[attached[edge]-direction]?.key));
        // Also catch a reversed prefix just beyond intervening words
        // ("possible" vs "very much impossible").
        if(!compound&&source.length<4)continue;
        let index=attached[edge];
        for(let step=1;step<=(compound?8:3);step++){
          const next=index+direction;
          if(next<=left||next>=right||!inside(heard[next]))break;
          if(heard[Math.max(index,next)].start-heard[Math.min(index,next)].end>350)break;
          const token=heard[next].key;
          if(compound){
            if(quantity(token)||yearEndings.has(token))attached[edge]=next;
            else if(token!=='and')break;
          }else if(prefixChange([source],[token])){
            attached[edge]=next;
            break;
          }
          index=next;
        }
      }
    }
    for(let j=attached.first-1;j>left && r.first-j<=Math.min(4,r.head+1)&&r.head;j--){
      if(heard[j+1].start-heard[j].end>300||heard[j].start<cues[r.i].start-offset-900)break;
      attached.first=j;
    }
    const tail=keys.length-1-r.tail;
    for(let j=attached.last+1;j<right&&j-r.last<=Math.min(4,tail+1)&&tail;j++){
      if(heard[j].start-heard[j-1].end>300||heard[j].end>cues[r.i].end-offset+1100)break;
      if(spans[p+1]?.head&&heard[right].start-heard[j].end<=300)break;
      attached.last=j;
    }
    // A final percentage can span a number and one or two more words.
    // Keep it with this line rather than creating a stray missing cue.
    const k=attached.last,last=heard[k].key;
    const adjacent=j=>j<right&&inside(heard[j])&&heard[j].start-heard[j-1].end<=350&&
      (!cues[r.i+1]||heard[j].end<=cues[r.i+1].start-offset);
    if((cardinal(last)||last==='per'&&k>attached.first&&cardinal(heard[k-1].key))&&adjacent(k+1)){
      const next=heard[k+1].key;
      if(last==='per'){
        if(next==='cent')attached.last++;
      }else if(next==='%'||units.get(next)==='%')attached.last++;
      else if(next==='per'&&adjacent(k+2)&&heard[k+2].key==='cent')attached.last+=2;
    }
  }
  return ranges;
}
function candidate(list,range,keys){
  if(!range)return null;
  const words=list.slice(range.first,range.last+1);
  const from=words[0].start,to=words.at(-1).end;
  const speech=words.map(w=>w.text).filter(Boolean).join(' ');
  const keysSpoken=words.map(w=>w.key);
  const exact=samePhrase(keys,keysSpoken);
  const weak=words.some(w=>w.conf<.65);
  return {from,to,exact,speech,keys:keysSpoken,weak,words};
}
function sameSpan(a,b){
  return a&&b&&Math.abs(a.from-b.from)<600&&Math.abs(a.to-b.to)<600;
}
// Highlight changes in amount or polarity even when the recognizer writes
// numbers in words. These are review hints, never automatic substitutions.
const numberWords=new Set((
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen '+
  'twenty thirty forty fifty sixty seventy eighty ninety hundred thousand million billion trillion percent dollars dollar euro euros pounds '+
  'ноль нуль один одна одно два две три четыре пять шесть семь восемь девять десять одиннадцать двенадцать тринадцать четырнадцать '+
  'пятнадцать шестнадцать семнадцать восемнадцать девятнадцать двадцать тридцать сорок пятьдесят шестьдесят семьдесят восемьдесят '+
  'девяносто сто двести триста четыреста пятьсот шестьсот семьсот восемьсот девятьсот тысяча тысячи тысяч миллион миллиона миллионов '+
  'миллиард миллиарда миллиардов рубль рубля рублей доллар доллара долларов евро процент процента процентов % € $ £ ₽'
).split(' '));
const negativeWords=new Set('no not nor neither never cannot without none ни не нет без никогда нельзя невозможно'.split(' '));
function polarity(k){
  if(negativeWords.has(k)||joinedNegative.has(k)||k.endsWith("n't"))return 'not';
  if(['-','minus','минус'].includes(k))return '-';
  if(['+','plus','плюс'].includes(k))return '+';
  return '';
}
function flaggedTerms(keys){
  // Compare isolated amounts in their actual context, before removing ordinary words.
  const terms=[];
  const numeric=v=>smallNumbers.has(v)||/\d/.test(v);
  for(const [i,k] of keys.entries()){
    if(k==='per'&&keys[i+1]==='cent'&&cardinal(keys[i-1])){terms.push('%');continue}
    if(!(/\d/.test(k)||polarity(k)||numberWords.has(k)))continue;
    if(smallNumbers.has(k)&&!numeric(keys[i-1])&&!numeric(keys[i+1]))terms.push(String(smallNumbers.get(k)));
    else if(['percent','процент','процента','процентов'].includes(k))terms.push('%');
    else terms.push(k);
  }
  return terms.join(' ');
}
// Only compare simple isolated values between the two outputs. A compound
// such as "twenty twenty" may be a year or two separate quantities.
const smallNumbers=new Map();
for(const [base,step,names] of [
  [0,1,'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'],
  [0,1,'ноль один два три четыре пять шесть семь восемь девять десять одиннадцать двенадцать тринадцать четырнадцать пятнадцать шестнадцать семнадцать восемнадцать девятнадцать'],
  [20,10,'twenty thirty forty fifty sixty seventy eighty ninety'],
  [20,10,'двадцать тридцать сорок пятьдесят шестьдесят семьдесят восемьдесят девяносто'],
  [100,100,'сто двести триста четыреста пятьсот шестьсот семьсот восемьсот девятьсот'],
  [100,0,'hundred'],[0,0,'нуль'],[1,0,'одна одно'],[2,0,'две']
])names.split(' ').forEach((name,i)=>smallNumbers.set(name,base+i*step));
// Equivalent notation is allowed only for one standalone value. Preserve
// digit strings with leading zeroes, dates, sequences and verbal inflections.
const contractedNegatives=new Map([
  ["can't",'can'],["cannot",'can'],["won't",'will'],["don't",'do'],["doesn't",'does'],
  ["didn't",'did'],["isn't",'is'],["aren't",'are'],["wasn't",'was'],["weren't",'were'],
  ["hasn't",'has'],["haven't",'have'],["hadn't",'had'],["wouldn't",'would'],
  ["couldn't",'could'],["shouldn't",'should'],["mustn't",'must']
]);
// Spoken-word decoders may join a negative or drop the apostrophe. Avoid
// ambiguous contractions such as "cant" and "wont" in written captions.
const joinedNegative=new Map([['donot','do'],["n't",''],["willn't",'will']]);
for(const [k,v] of contractedNegatives){
  if(k.includes("'")&&k!=="can't"&&k!=="won't")joinedNegative.set(k.replace("'",""),v);
}
function expandNegative(keys,joined=true){
  return keys.flatMap(k=>{
    const base=contractedNegatives.get(k)??(joined?joinedNegative.get(k):undefined);
    return base===undefined?[k]:base?[base,'not']:['not'];
  });
}
function samePhrase(a,b){
  if(a.some(k=>contractedNegatives.has(k))||b.some(k=>contractedNegatives.has(k))){
    a=expandNegative(a,false);
    b=expandNegative(b,false);
  }
  if(a.length!==b.length)return false;
  const digits=/^(?:0|[1-9]\d{0,2})$/;
  const numeric=k=>smallNumbers.has(k)||/\d/.test(k);
  return a.every((k,i)=>{
    const v=b[i];
    if(k===v)return true;
    if(['percent','процент','процента','процентов'].includes(k==='%'?v:v==='%'?k:''))return true;
    if([a[i-1],a[i+1],b[i-1],b[i+1]].some(numeric))return false;
    return digits.test(k)&&Number(k)===smallNumbers.get(v)||
           digits.test(v)&&Number(v)===smallNumbers.get(k);
  });
}
// Identical lists of negatives are not enough. A negative can switch verbs
// or be an unrelated Russian prefix which the decoder split off elsewhere.
// Only unambiguous shared words can establish a crossing.
function movedPolarity(a,b){
  const marks=line=>line.flatMap((k,i)=>polarity(k)?[i]:[]);
  const x=marks(a),y=marks(b);
  if(x.length!==y.length)return true;
  if(!x.length)return false;
  const joined=(line,i,other,j)=>line[i]==='не'&&line[i+1]&&
    (other[j-1]==='не'+line[i+1]||other[j+1]==='не'+line[i+1]);
  for(let k=0;k<x.length;k++){
    const i=x[k],j=y[k];
    if(polarity(a[i])!==polarity(b[j])||joined(a,i,b,j)||joined(b,j,a,i))return true;
  }
  function anchors(line){
    const result=new Map();
    let before=0;
    for(const token of line){
      if(polarity(token))before++;
      else result.set(token,result.has(token)?null:before);
    }
    return result;
  }
  const left=anchors(a),right=anchors(b);
  for(const [word,n] of left)if(n!=null&&right.get(word)!=null&&right.get(word)!==n)return true;
  // In repeated dialogue all nearby words can be non-unique. When the
  // words are otherwise identical, any change of scope is still visible.
  if(x.some((i,k)=>i!==y[k])&&a.filter(k=>!polarity(k)).join(' ')===b.filter(k=>!polarity(k)).join(' '))return true;
  return false;
}
// A small spelling change can reverse a statement ("доступен" / "недоступен",
// "safe" / "unsafe"). Compare both words, never flag a prefix in isolation.
// This is a review hint; prefixes are not a general test of meaning.
const negativePrefix=/^(?:не|без|бес|un|non|dis|in|im|il(?=l)|ir(?=r))(?=\p{L}{4,}$)/u;
// Restrict ambiguous English stems ("disease" vs "ease", "improve" vs
// "prove", "inside" vs "side"). This small list is intentionally incomplete.
const ambiguousPrefix={
  dis:/^(?:agree|allow|appear|approv|connect|honest|lik|loyal|obey|proportion|qualif|respect|trust)/,
  in:/^(?:accur|activ|adequ|appropriat|capab|compatib|complet|consisten|correct|credib|depend|different|direct|effectiv|efficien|eligib|equa|exact|expensiv|frequent|secure|sufficien|valid|visib)/,
  im:/^(?:balanc|matur|mobil|moral|partial|patient|perfect|permiss|plausib|polite|possib|practic|probab|proper|pur)/,
};
function prefixChange(a,b){
  const changed=(line,other)=>{
    for(let i=0;i<line.length;i++){
      if(line[i]===other[i]||line[i].length<6)continue;
      const prefix=negativePrefix.exec(line[i]);
      if(!prefix)continue;
      const base=line[i].slice(prefix[0].length);
      const form=prefix[0];
      if(form==='un'&&base==='less')continue;
      if(ambiguousPrefix[form]&&!ambiguousPrefix[form].test(base))continue;
      const tail=i+other.length-line.length;
      if(tail>=0&&other[tail]===base&&other[tail-1]!==form&&
         (i===line.length-1||line[i+1]===other[tail+1]))return true;
      for(let j=Math.max(0,i-2);j<Math.min(i+3,other.length);j++){
        if(other[j]!==base||other[j-1]===form)continue;
        if(i===j&&line.length===other.length)return true;
        if(i&&j&&line[i-1]===other[j-1])return true;
        if(i+1<line.length&&line[i+1]===other[j+1])return true;
      }
    }
    return false;
  };
  return changed(a,b)||changed(b,a);
}
function sensitiveChange(a,b){
  const x=expandNegative(a),y=expandNegative(b);
  return flaggedTerms(x)!==flaggedTerms(y)||movedPolarity(x,y)||prefixChange(x,y);
}
// Formatting can turn "thirty percent" into "30". Compare the unit on
// each amount in order, even if other words in the sentence are noisy.
// A dropped symbol in the formatter cannot overrule an intact spoken unit.
function missingPercent(expected,spoken){
  if(Math.max(expected.length,spoken.length)>256||
     !spoken.some((k,i)=>k==='%'||units.get(k)==='%'||k==='per'&&spoken[i+1]==='cent'))return false;
  const amountsOf=line=>rankTokens(line).keys.flatMap((k,i,keys)=>
    /^\d+$/.test(k)?[{value:k,percent:keys[i+1]==='%'}]:[]);
  const raw=amountsOf(spoken),cue=amountsOf(expected);
  return raw.length===cue.length&&raw.every((r,i)=>r.value===cue[i].value)&&
    raw.some((r,i)=>r.percent&&!cue[i].percent);
}
function criticalConflict(a,b){
  if(movedPolarity(expandNegative(a),expandNegative(b))||prefixChange(a,b))return true;
  // Both streams may contain a well-formed value even when their token
  // counts disagree ("twenty five" vs "35"). Require the same local text.
  if(Math.max(a.length,b.length)<=256&&flaggedTerms(a)&&flaggedTerms(b)){
    const x=rankTokens(a).keys,y=rankTokens(b).keys;
    // Two real amounts can disagree even when an unrelated proper name
    // differs too. Require the same local position and unambiguous units.
    const unit=(k,n)=>measure(k,n)||(/^[%$€£₽]$/u.test(k)?k:'');
    if(x.length===y.length)for(let i=0;i<x.length-1;i++){
      if(x[i-1]!==y[i-1]||!/^\d+$/.test(x[i])||!/^\d+$/.test(y[i]))continue;
      const u=unit(x[i+1],x[i]),v=unit(y[i+1],y[i]);
      if(u&&v&&(u!==v||x[i]!==y[i]))return true;
    }
    const skeleton=xs=>xs.map(k=>/^\d+$/.test(k)?'#':k).join(' ');
    if(skeleton(x)===skeleton(y)&&amounts(x).join(' ')!==amounts(y).join(' '))return true;
  }
  if(changedMeasure(a,b))return true;
  if(a.length!==b.length)return false;
  const amount=k=>/^\d{1,12}$/.test(k)?Number(k):smallNumbers.get(k);
  for(let i=0;i<a.length;i++){
    if(a[i]===b[i])continue;
    const x=amount(a[i]),y=amount(b[i]);
    if(x!==undefined&&y!==undefined&&x!==y&&
       [a[i-1],b[i-1],a[i+1],b[i+1]].every(k=>amount(k)===undefined))return true;
  }
  return false;
}
// These transformations are for the short list only. Neither the transcript,
// the exact-match count nor the offsets used for playback are changed.
const inflectedNumbers=new Map();
for(const [value,forms] of [
  [1,'одного одной одному одним одну'],[2,'двух двум двумя двое'],[3,'трех трем тремя трое'],
  [4,'четырех четырем четырьмя'],[5,'пяти'],[6,'шести'],[7,'семи'],[8,'восьми'],
  [9,'девяти'],[10,'десяти'],[11,'одиннадцати'],[12,'двенадцати'],[13,'тринадцати'],
  [14,'четырнадцати'],[15,'пятнадцати'],[16,'шестнадцати'],[17,'семнадцати'],
  [18,'восемнадцати'],[19,'девятнадцати'],[20,'двадцати'],[30,'тридцати'],[40,'сорока'],
  [50,'пятидесяти'],[60,'шестидесяти'],[70,'семидесяти'],[80,'восьмидесяти'],[90,'девяноста'],
  [100,'ста'],[200,'двухсот'],[300,'трехсот'],[400,'четырехсот'],[500,'пятисот'],
  [600,'шестисот'],[700,'семисот'],[800,'восьмисот'],[900,'девятисот']
])for(const form of forms.split(' '))inflectedNumbers.set(form,value);
for(const word of inflectedNumbers.keys())numberWords.add(word);
// A two-letter unit can be the entire error. Qualify ambiguous abbreviations
// with an adjacent quantity (e.g. "in" by itself need not mean inches).
const measures=new Map();
for(const forms of [
  'kg kilogram kilograms kilogramme kilogrammes кг килограмм килограмма килограммов',
  'ng nanogram nanograms нг нанограмм нанограмма нанограммов',
  'mcg µg μg microgram micrograms мкг микрограмм микрограмма микрограммов',
  'mg milligram milligrams мг миллиграмм миллиграмма миллиграммов',
  'g gram grams gramme grammes г грамм грамма граммов','lb lbs',
  'ml milliliter milliliters millilitre millilitres мл миллилитр миллилитра миллилитров',
  'l liter liters litre litres л литр литра литров',
  'km kms kilometre kilometres kilometer kilometers км километр километра километров километре километрах километрами',
  'cm centimeter centimeters centimetre centimetres см сантиметр сантиметра сантиметров',
  'mm millimeter millimeters millimetre millimetres мм миллиметр миллиметра миллиметров',
  'm meter meters metre metres м метр метра метров метре метрах метрами','mi mile miles мили миль милях','ft foot feet',
  'ms millisecond milliseconds мс миллисекунда миллисекунды миллисекунд',
  's sec seconds second сек секунда секунды секунд',
  'min minute minutes мин минута минуты минут','h hour hours час часа часов',
  'day days день дня дней днях','week weeks неделя недели недель неделях','am','pm',
  'month months месяц месяца месяцев месяцах','year years лет года год',
  'mb мегабайт мегабайта мегабайтов мб','gb гигабайт гигабайта гигабайтов гб',
  'kw киловатт киловатта квт','mw мегаватт мегаватта мвт'
]){
  const names=forms.split(' ');
  for(const name of names)measures.set(name,names[0]);
}
const cardinal=k=>smallNumbers.has(k)||inflectedNumbers.has(k)||/^\d+$/.test(k);
function measure(k,prev){
  if(!measures.has(k)||!cardinal(prev))return '';
  // Russian "г." following four digits is often a year, not grams.
  if(k==='г'&&/^[12]\d{3}$/.test(prev))return 'year';
  return measures.get(k);
}
function hasMeasure(keys){
  return keys.some((k,i)=>measure(k,keys[i-1])||/^\d+\p{L}+$/u.test(k));
}
function changedMeasure(a,b,includeCorrupt=false){
  if(Math.max(a.length,b.length)>256||!hasMeasure(a)&&!hasMeasure(b))return false;
  function signature(keys){
    const units=[],rest=[],normalized=rankTokens(keys).keys;
    for(let i=0;i<normalized.length;i++){
      const unit=measure(normalized[i],normalized[i-1]);
      if(unit)units.push(unit);
      else rest.push(normalized[i]);
    }
    return {units,rest};
  }
  const x=signature(a),y=signature(b);
  if(x.units.length===y.units.length)return x.units.some((unit,i)=>unit!==y.units[i]);
  // Retain a corrupted or missing physical unit even if the recognizer
  // garbled adjacent words. Loose date suffixes need matching context.
  const physical=k=>/^(kg|ng|mcg|g|mg|lb|ml|l|km|cm|mm|m|mi|ft|ms|mb|gb|kw|mw)$/.test(k);
  if(includeCorrupt&&x.units.filter(physical).join(' ')!==y.units.filter(physical).join(' ')&&
     amounts(x.rest).join(' ')===amounts(y.rest).join(' '))return true;
  return x.rest.join(' ')===y.rest.join(' ');
}
// Handle clock formatting only when time syntax is explicit. Do not
// normalize ordinary codes, dates or leading zeroes in serial numbers.
function clockVariant(text,other){
  if(!/\d{1,2}:[0-5]\d/.test(text+' '+other))return false;
  const period=/^(?:am|pm|утра|дня|вечера|ночи)$/;
  const tidy=(s,context)=>tokens(s.replace(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g,(_,h,m)=>{
    if(m==='00'&&context)return String(+h);
    return String(+h)+'m'+m;
  })).filter((k,i,list)=>!(context&&/^(?:час|часа|часов)$/.test(k)&&/^\d+$/.test(list[i-1])));
  const context=tokens(text+' '+other).some(k=>period.test(k))||
    /(?:^|\s)(?:в|к|до|после|около)\s+\d{1,2}\s+час(?:а|ов)?(?!\p{L})/iu.test(text+' '+other);
  return tidy(text,context).join(' ')===tidy(other,context).join(' ');
}

// "7-м" marks an ordinal, whereas "7 м" can be a distance. The raw
// spelling must establish the boundary before reducing it to tokens.
const ordinalForms=['','первым','вторым','третьим','четвертым','пятым','шестым','седьмым','восьмым','девятым','десятым'];
// "две тысячи девятого" is often written as 2009. Treat an ordinal
// as a year ending only after a spoken thousand, never as a bare count.
const yearEndings=new Map();
for(const [i,stem] of ('перв втор треть четверт пят шест седьм восьм девят десят '+
    'одиннадцат двенадцат тринадцат четырнадцат пятнадцат шестнадцат семнадцат восемнадцат девятнадцат двадцат').split(' ').entries()){
  for(const suffix of i===2?['его','ем','ий']:['ого','ом','ый','ой'])yearEndings.set(stem+suffix,i+1);
}
function captionReading(text,keys,best,other){
  // Join thousands only next to a known unit. Never infer a quantity from
  // a bare digit sequence. Retain common code and phone prefixes.
  if(/\d[ \u00a0\u202f]\d{3}/.test(text)){
    const grouped=/(^|[^\p{L}\d.,:+-])([1-9]\d{0,2}(?:[ \u00a0\u202f]\d{3}){1,2})(?=[ \u00a0\u202f]+(\p{L}+|[€$£₽]))/gu;
    text=text.replace(grouped,(all,start,value,unit,offset)=>{
      const key=unit.toLowerCase();
      if(!measures.has(key)&&!['€','$','£','₽'].includes(units.get(key)||key))return all;
      if(/(?:\d|[+-]|\b(?:code|id|pin)|код|номер)\s*$/iu.test(text.slice(0,offset)))return all;
      return start+value.replace(/\s/g,'');
    });
    const candidate=tokens(text);
    const changed=candidate.length!==keys.length;
    if(changed&&other){
      // An explicit conflicting value in either stream must still win.
      const expected=rankTokens(candidate).keys;
      if([best,other].some(v=>differentRisk(expected,rankTokens(v.keys).keys)))return keys;
    }
    keys=candidate;
  }
  // Keep the number itself. Russian typeset subtitles sometimes add
  // a case ending even before an explicit word for "year".
  if(/[12]\d{3}[-‑–](?:го|му|ом|й)\s+год(?:а|у|ом)?(?!\p{L})/iu.test(text)){
    text=text.replace(/(^|[^\p{L}\d])([12]\d{3})[-‑–](?:го|му|ом|й)(?=\s+год(?:а|у|ом)?(?!\p{L}))/giu,'$1$2');
    keys=tokens(text);
  }
  if(!/\d-м(?!\p{L})/iu.test(text))return keys;
  return tokens(text.replace(/(^|\s)([1-9]|10|[12]\d{3})-м(?!\p{L})/giu,(_,space,n)=>space+(ordinalForms[n]||n)));
}
function spokenReading(fit){
  if(!fit||!/[12]\d{3}-м(?!\p{L})/iu.test(fit.speech))return fit;
  const words=fit.words.filter((w,i,a)=>!(w.key==='м'&&!w.text&&/[12]\d{3}-м(?!\p{L})/iu.test(a[i-1]?.text)));
  return {...fit,keys:words.map(w=>w.key),words};
}
function decimalVariant(text,other){
  // One decimal digit only. Thousands, ranges and serial numbers stay
  // separate. Require an explicit spoken decimal mark in the other text.
  if(!/\d[.,]\d/.test(text+' '+other)||!/\bpoint\b/i.test(text+' '+other))return false;
  const key=s=>rankTokens(tokens(s.replace(/\b(\d+)[.,](\d)\b/g,'$1 point $2'))).keys.join(' ');
  return key(text)===key(other);
}

const units=new Map();
for(const [symbol,forms] of [
  ['%','percent процент процента процентов'],['€','eur euro euros евро'],
  ['₽','рубль рубля рублей'],['$','dollar dollars доллар доллара долларов'],
  ['£','pound pounds'],['1000','тысяч тысячи тысяча'],['million','миллион миллиона миллионов'],
  ['billion','миллиард миллиарда миллиардов']
])for(const form of forms.split(' '))units.set(form,symbol);

function rankTokens(keys,words){
  const out=[],ref=[];
  const put=(k,i,end=i)=>{
    out.push(k);
    if(words)ref.push(i===end?words[i]:{...words[i],end:words[end].end});
  };
  const value=k=>smallNumbers.get(k)??inflectedNumbers.get(k);
  // Read the conventional cardinal grammar only. Do not join digit strings,
  // decimal parts, "one two", "twenty twenty" or ambiguous serial numbers.
  function group(i){
    const x=value(keys[i]);
    if(x===undefined)return null;
    let v=x,j=i+1;
    if(x>0&&x<10&&keys[j]==='hundred'){v*=100;j++}
    if(v>=100){
      const next=j+(keys[j]==='and'?1:0),tail=value(keys[next]);
      if(tail>0&&tail<100){v+=tail;j=next+1}
    }
    if(v%100>=20&&v%10===0&&value(keys[j])>0&&value(keys[j])<10)v+=value(keys[j++]);
    return {v,j};
  }
  for(let i=0;i<keys.length;){
    const k=keys[i],next=keys[i+1];
    if(contractedNegatives.has(k)){
      put(contractedNegatives.get(k),i);put('not',i++);
    }else if(joinedNegative.has(k)){
      if(joinedNegative.get(k))put(joinedNegative.get(k),i);
      put('not',i++);
    }else if(k==='per'&&next==='cent'){
      put('%',i);i+=2;
    }else if(k==='тысяча'||k==='thousand'||value(k)!==undefined||
       (/^[1-9]\d{0,2}$/.test(k)&&/^(thousand|тысяч[аи]?)$/.test(next))){
      const first=group(i)||(/^\d+$/.test(k)?{v:Number(k),j:i+1}:null);
      let v=first?.v??1000,j=first?.j??i+1;
      if(first&&v&&/^(thousand|тысяч[аи]?)$/.test(keys[j])){
        v*=1000;
        j++;
      }
      if(v>=1000){
        const tail=group(j+(keys[j]==='and'?1:0));
        if(tail?.v){v+=tail.v;j=tail.j}
        const ending=yearEndings.get(keys[j]);
        if(ending&&v>=1000&&v<3000&&(v%100===0||v%10===0&&ending<10)){v+=ending;j++}
      }
      put(String(v),i,j-1);
      i=j;
    }else{
      const code=/^([a-z]{1,3})(\d{1,4})$/.exec(k);
      const quantity=/^(\d+)(\p{L}+)$/u.exec(k);
      if(code){
        put(code[1],i);put(code[2],i);
      }else if(quantity&&measures.has(quantity[2])){
        put(quantity[1],i);put(measure(quantity[2],quantity[1]),i);
      }else put(units.get(k)||measure(k,out.at(-1))||k,i);
      i++;
    }
  }
  // Compare a prefixed symbol with a spoken currency following one amount.
  for(let i=0;i+1<out.length;i++){
    if(!/^[€$£₽]$/.test(out[i])||!/^\d+$/.test(out[i+1])||cardinal(out[i-1])||cardinal(out[i+2]))continue;
    [out[i],out[i+1]]=[out[i+1],out[i]];
    if(words){
      const span={...ref[i+1],start:ref[i].start};
      ref[i]=ref[i+1]=span;
    }
    i++;
  }
  return {keys:out,words:ref};
}
function amounts(keys){
  return keys.filter(k=>/\d/.test(k)||numberWords.has(k));
}
function differentRisk(reference,reading){
  return flaggedTerms(reference)!==flaggedTerms(reading)||
    movedPolarity(reference,reading)||prefixChange(reference,reading);
}
// The written stream can recover e.g. a year garbled in the spoken stream.
// Require the same passage and exactly the same ordered amounts. Even a
// partial competing value, a lost unit or a moved negative blocks this route.
function equivalentReading(cue,best,other,aligned){
  const x=rankTokens(cue).keys;
  const y=rankTokens(best.keys,best.words);
  // Informal "ain't" omits the auxiliary. Require the same position and
  // exact text on both sides so a change in scope cannot disappear.
  if(cue.includes("ain't")||best.keys.includes("ain't")){
    const longer=x.length>y.keys.length?x:y.keys,shorter=longer===x?y.keys:x;
    const i=shorter.indexOf("ain't");
    if(i>=0&&longer.length===shorter.length+1&&/^(?:am|is|are|has|have|s)$/.test(longer[i])&&
       longer[i+1]==='not'&&shorter.every((k,j)=>j===i||k===longer[j+(j>i?1:0)]))return {x:y.keys,y,other};
  }
  if(changedMeasure(x,y.keys,true)){
    if(!aligned||!other||changedMeasure(x,y.keys)||differentRisk(x,y.keys))return null;
    const z=rankTokens(other.keys,other.words);
    // Only an intact unit at the same value in the other stream can
    // rescue a garbled abbreviation. Preserve all unrelated wording.
    if(differentRisk(x,z.keys)||changedMeasure(x,z.keys,true)||z.keys.length!==y.keys.length)return null;
    for(let i=0;i<z.keys.length;i++){
      if(z.keys[i]!==y.keys[i]&&(!measure(z.keys[i],z.keys[i-1])||measures.has(y.keys[i])))return null;
    }
    return {x,y:z,other:best};
  }
  if(!differentRisk(x,y.keys))return {x,y,other};
  // Resolve a single Russian spelling boundary only. If another negative
  // moved its position the case still needs review.
  if(x.length!==y.keys.length && x.join('')===y.keys.join('')){
    const short=x.length<y.keys.length?x:y.keys,long=short===x?y.keys:x;
    const i=long.indexOf('не');
    if(long.length===short.length+1&&i>=0&&long.lastIndexOf('не')===i&&
       long[i+1]?.length>=4&&short[i]==='не'+long[i+1]&&
       short.every((k,j)=>j===i||k===long[j+(j>i?1:0)]))return {x:y.keys,y,other};
  }
  if(!aligned||!other||movedPolarity(x,y.keys)||prefixChange(x,y.keys))return null;
  const z=rankTokens(other.keys,other.words);
  if(differentRisk(x,z.keys)||changedMeasure(x,z.keys))return null;
  // Only fill an unreadable quantity from the other output. A changed unit,
  // negative, or visible numeric token on the competing side still matters.
  const symbols=keys=>keys.filter(k=>polarity(k)||numberWords.has(k)).join(' ');
  if(symbols(x)!==symbols(y.keys))return null;
  const given=amounts(x),observed=amounts(y.keys);
  if(!given.length||observed.length>=given.length)return null;
  let i=0;
  for(const k of observed){
    i=given.indexOf(k,i);
    if(i<0)return null;
    i++;
  }
  return {x,y:z,other:best};
}

// Keep differences in agency, direction, obligation, dates, bounds and
// logical scope visible even when a word is short or close in spelling.
const contrasts=new Map();
for(const list of [
  'where when why how','who what','когда где куда откуда почему зачем как','кто что',
  'before during after','earlier later','early late','first last','old new young',
  'left right','more less fewer','positive negative','high low','higher lower',
  'large small','same different','up down','yes no','public private','for against',
  'in out','inside outside within','income expense','to from with','buy sell','sold bought',
  'north south east west','red blue green','give take','gave took','give keep','bring take',
  'now later','start stop finish','lose gain','true false','on off','men women','man woman','day night','morning afternoon evening',
  'decrease increase reduce','increasing decreasing','win lose','accept reject',
  'accepted rejected','good bad','allow ban','allowed banned','supply demand',
  'keep remove','open close','profit loss','and or nor','all some few only none',
  'both either neither','every any some none','always sometimes never',
  'hour day week month year','hours days weeks months years','yesterday today tomorrow',
  'will would should could may might can must shall','he she we i you it they',
  'my your his her our its their','mine yours his hers ours theirs','me you him her us them it',
  'до после','север юг восток запад','раньше позже ранее','сначала потом',
  'дать взять','начать закончить','включи выключи','включить выключить','включен выключен',
  'сейчас потом','правда ложь','первый последний','утром вечером днем ночью','за против','северной южной',
  'больше меньше','вверх вниз','могут должны','можно нельзя','слева справа',
  'вчера сегодня завтра','продать купить','начало конец','выше ниже','рост падение',
  'снижение повышение','началось закончилось','да нет','он она мы они вы я ты',
  'его ее их меня тебя нас вас','ему ей им мне тебе нам вам','мной тобой им ею нами вами ими',
  'мой твой наш ваш','все некоторые никто','всегда иногда никогда','оба любой',
  'принять отклонить','и или','год месяц день ночь час','дней недель лет месяцев часов',
  'года месяца дня часа','годов месяцев','из в','с по','под над'
]){
  const words=list.split(' ');
  for(const x of words){
    if(!contrasts.has(x))contrasts.set(x,new Set());
    for(const y of words)if(x!==y)contrasts.get(x).add(y);
  }
}
// Function words are reviewed as part of the phrase. Never drop them
// before alignment: "to" and "from" can reverse a route.
const grammar=new Map();
for(const group of [
  'a an the this these that those which who whom whose what where there it',
  'is are am was were be been being do does did have has had',
  'of to in on at with for by into from among as concerning regarding about',
  'and but or so than then however therefore also namely actually just very indeed including because further',
  'i we you it they me us them he she his her its their our itself themselves',
  'это этот эта эти который которая которые что','вот же ведь ну собственно также'
])for(const k of group.split(' '))if(!grammar.has(k))grammar.set(k,group);
const placeWords=new Set(('river mount lake island city county река реки реку реке озера озеро озеру гора горы гору '+
  'город города городе городу район района районе району улица улицы улицу улице остров острова острову острове').split(' '));
const scopeWords=new Set(('today tomorrow yesterday currently more less fewer maximum minimum double triple half'+
  ' earliest latest before after exactly except enough sufficient insufficient'+
  ' сегодня завтра вчера пока только больше меньше половина до после выше ниже кроме вместо').split(' '));
const lightVerbs=new Set(('make makes made get gets got give gives gave bring brings brought put place placed'+
  ' come comes go going keep take takes seem seems mean means say says said let').split(' '));
const filler=/^(?:i (?:think|believe|would say)(?: that)?|the fact(?: that)?|in fact|(?:mr|madam|mrs|vice) president|in order|of course|as such|so called|you know|let us|as well as|on the other hand|как бы|я (?:думаю|считаю)(?: что)?|то есть|так сказать|в общем|на самом деле|в принципе)$/;
const equivalents=[
  'such as|like','for example|for instance|e g','many|much','simply|just','however|nevertheless',
  'regarding|as regards|concerning|about','ought to|should','may|might',
  'maybe|perhaps|possibly','approximately|around|about|roughly','that is|namely',
  'because of|due to','way|manner','begin|start','close|shut',
  'wide|broad','resolve|settle','reduce|decrease','reduced|decreased',
  'increase|raise','increased|raised','mentioned|referred to',
  'возможно|может быть','например|к примеру','также|тоже','потому что|так как','около|примерно',
  'т д|так далее','т п|тому подобное','т е|то есть','г жа|госпожа','г н|господин'
].map(group=>group.split('|'));
function equivalentWords(a,b){
  return equivalents.some(g=>g.includes(a)&&g.includes(b));
}
function stem(k){
  if(!/^[a-z]{4,}$/.test(k))return k;
  return k.replace(/([bcdfgklmnprst])\1ing$/,'$1').replace(/(?:ing|ed|s)$/,'');
}
function lowImpact(left,right){
  const a=left.join(' '),b=right.join(' ');
  if(equivalentWords(a,b))return true;
  const optional=(x,t)=>filler.test(t)||x.length<=4&&x.every(k=>grammar.has(k));
  if(!left.length||!right.length){
    const only=left.length?a:b;
    if(/^(?:because|their|theirs|your|yours|ours|his|hers|these|those|our|my|him|her|they|them|she|about)$/.test(only))return false;
  }
  if(left.length===1&&right.length===1&&grammar.has(a)&&grammar.has(b)){
    if(grammar.get(a)===grammar.get(b))return true;
    if(Math.min(a.length,b.length)>3)return false;
  }
  if(optional(left,a)&&optional(right,b))return true;
  if(!left.length||!right.length)return false;
  const core=x=>x.filter(k=>!grammar.has(k));
  const l=core(left),r=core(right);
  if(l.length&&r.length&&l.length+r.length<=3&&[...l,...r].every(k=>lightVerbs.has(k)))return true;
  if(l.length===1&&r.length===1){
    if(l[0]===r[0]||equivalentWords(l[0],r[0]))return true;
    if(Math.min(l[0].length,r[0].length)>=3){
      const x=stem(l[0]),y=stem(r[0]);
      if((x===y||x+'e'===y||y+'e'===x)&&Math.min(x.length,y.length)>=3)return true;
    }
  }
  return false;
}

function completedAction(xs){
  return xs.length===2&&/^(?:has|have|had)$/.test(xs[0]);
}
function ongoingAction(xs){
  return xs.length===2&&/^(?:am|is|are|was|were)$/.test(xs[0])&&xs[1].endsWith('ing');
}

// Prioritization only. Never treat a close spelling as a correct transcript.
// Measure the changed part of the cue, not its length relative to the whole
// sentence. One replaced word in a long subtitle can reverse the meaning.
function substantialChange(a,b,words,alternative,finding,offset=0){
  // Do the two outputs from the same recognizer support the changed words?
  // Their agreement is a ranking hint only. They are not independent votes.
  function supported(start,end,min=.65,content=false){
    if(!words)return true;
    const index=w=>w?alternative.findIndex(x=>x.key===w.key&&Math.abs(x.start-w.start)<400):-1;
    if(start===end){
      if(!alternative)return true;
      // A gap between two consecutive anchors in both transcriptions.
      const left=index(words[start-1]);
      return left>=0&&index(words[end])===left+1;
    }
    for(let i=start;i<end;i++){
      const word=words[i];
      if(word.conf<min)continue;
      if(content&&end>start+1&&(grammar.has(word.key)||word.key.length===1))continue;
      if(!alternative)return true;
      const k=index(word);
      if(k>=0&&alternative[k].conf>=min)return true;
    }
    return false;
  }
  let i=0,j=0;
  const n=a.length,m=b.length;
  if(n*m>16384||Math.max(n,m)>256)return true;
  const matrix=Array.from({length:n+1},()=>new Uint16Array(m+1));
  for(i=n-1;i>=0;i--)for(j=m-1;j>=0;j--)
    matrix[i][j]=a[i]===b[j]?1+matrix[i+1][j+1]:Math.max(matrix[i+1][j],matrix[i][j+1]);
  function distinct(left,right,ratio=.55,min=3){
    if(left===right)return false;
    const longest=Math.max(left.length,right.length);
    if(longest>80)return true;
    if(!left||!right)return longest>=5;
    if(longest<3)return false;
    let row=Uint16Array.from({length:right.length+1},(_,k)=>k);
    for(const ch of left){
      let diagonal=row[0]++;
      for(let k=1;k<row.length;k++){
        const previous=row[k];
        row[k]=Math.min(row[k]+1,row[k-1]+1,diagonal+(ch===right[k-1]?0:1));
        diagonal=previous;
      }
    }
    return row.at(-1)>=Math.max(min,longest*ratio);
  }
  function repeated(line,index,count){
    if(!count||index<count||index+count>line.length)return false;
    for(let k=0;k<count;k++)if(line[index+k]!==line[index+k-count])return false;
    return true;
  }
  // Collect the actual disputed spans, so a reviewer need not replay the
  // previous 30 seconds to hear one changed word near the end of a line.
  let substantial=false;
  function record(v,j,kind,missing=0){
    substantial=true;
    if(!finding||!words?.length)return;
    const before=words[v-1],after=words[j];
    const start=v<j?words[v].start:before?.end??after?.start;
    const end=v<j?words[j-1].end:after?.start??before?.end;
    if(!Number.isFinite(start)||!Number.isFinite(end))return;
    let from=Math.min(start,end),to=Math.max(start,end);
    // If speech drops out at a boundary, include the unrecognized sound.
    // A word clock alone may stop several seconds before the spoken ending.
    if(!v&&missing>0)from=Math.max(0,Math.min(from,finding.cue.start-offset));
    if(j===m&&missing>0)to=Math.max(to,finding.cue.end-offset);
    const spans=finding.spans??=[];
    const previous=spans.at(-1);
    if(previous&&from-previous.to<1800){
      previous.to=Math.max(previous.to,to);
      if(kind==='risk'||previous.kind==='content')previous.kind=kind;
    }else spans.push({from,to,kind});
  }
  i=j=0;
  while(i<n||j<m){
    if(i<n&&a[i]===b[j]){i++;j++;continue}
    const u=i,v=j;
    while((i<n||j<m)&&a[i]!==b[j]){
      if(j===m||(i<n&&matrix[i+1][j]>=matrix[i][j+1]))i++;else j++;
    }
    const left=a.slice(u,i),right=b.slice(v,j);
    const missing=left.length-right.length;
    // A quiet vowel in "unable" can disappear in both ASR outputs. Only
    // surface the clipped form on the audio side, between matching anchors.
    // Never guess a missing prefix from a normal word or rewrite the text.
    if(finding&&left.length===1&&right.length===1&&right[0][0]==='n'&&right[0]==='n'+left[0]&&
       /^(?:able|available|certain|clear|known|safe|likely|willing|happy|fair|usual|necessary|expected|acceptable|stable|healthy|aware|common)$/.test(left[0])&&
       /^(?:am|are|is|was|were|be|been|being)$/.test(a[u-1])&&a[u-1]===b[v-1]&&a[i]&&a[i]===b[j]&&
       words?.[v]&&alternative?.some(w=>w.key===right[0]&&Math.abs(w.start-words[v].start)<200)){
      finding.sensitive=true;
      record(v,j,'risk');
      continue;
    }
    if(finding?.sensitive&&(flaggedTerms(left)||flaggedTerms(right)||prefixChange(left,right)||
       (cardinal(a[u-1])&&cardinal(b[v-1])&&measures.has(a[u])&&measures.has(b[v])))){
      record(v,j,'risk',missing);
      continue;
    }
    if(finding?.completion&&j===m&&right.length){
      record(v,j,'content',missing);
      continue;
    }
    const rawL=left.join(''),rawR=right.join('');
    if(rawL===rawR)continue;
    const literal=left.length===1&&right.length===1;
    // An article and a preposition can swap the subject of a statement.
    // Check both edits around a shared noun before ignoring function words.
    // Example: "in control the pilot ..." vs "the control of the pilot ...".
    if(literal&&a[i]?.length>=4&&a[i]===b[j]&&!grammar.has(a[i])){
      const relation=(x,y,u,v)=>/^(?:at|on|in|by|for|with|under)$/.test(x[u])&&
        /^(?:the|a|an)$/.test(y[v])&&y[v+2]==='of'&&x[u+2]&&x[u+2]!=='of'&&x[u+2]===y[v+3];
      const added=relation(a,b,u,v);
      if((added||relation(b,a,v,u))&&supported(v,j,.85)&&supported(j,j+1,.85)){
        record(v,j+(added?2:1),'meaning');
        continue;
      }
    }
    const countBefore=cardinal(a[u-1])&&cardinal(b[v-1]);
    if(countBefore){
      if(literal&&measures.has(rawL)&&measures.get(rawL)===measures.get(rawR))continue;
      if((/^гг?$/.test(rawL)&&/^год(?:а|у|ах|ы|ов)?$/.test(rawR))||
         (/^гг?$/.test(rawR)&&/^год(?:а|у|ах|ы|ов)?$/.test(rawL)))continue;
    }
    if(literal&&a[u-1]==='х'&&b[v-1]==='х'&&cardinal(a[u-2])&&
       ((rawL==='гг'&&rawR==='годах')||(rawR==='гг'&&rawL==='годах')))continue;
    // An incomplete recording or a badly decoded ending can erase a
    // whole clause. Weak confidence must not make that look cosmetic.
    if(left.length>=6&&left.length>=right.length+3&&left.filter(k=>k.length>=4&&!grammar.has(k)).length>=2&&
       (!words||!alternative||words.slice(Math.max(0,v-1),Math.min(m,j+1)).every(
         w=>alternative.some(t=>t.key===w.key&&Math.abs(t.start-w.start)<400)))){
      record(v,j,'content',missing);
      continue;
    }
    const strong=left.some(x=>right.some(y=>contrasts.get(x)?.has(y)));
    const scope=xs=>xs.some(k=>scopeWords.has(k));
    const inflection=literal&&/^(?:больш|меньш)/.test(rawL)&&rawL.slice(0,5)===rawR.slice(0,5)&&
      ![a[u-1],a[i],b[v-1],b[j]].some(cardinal);
    if(inflection)continue;
    if((strong&&!equivalentWords(left.join(' '),right.join(' '))&&supported(v,j,.4))||
       (scope(left)!==scope(right)&&supported(v,j,.5))){
      record(v,j,'meaning',missing);
      continue;
    }
    // A named modifier can be the only clue to who issued a proposal.
    if(left.length===1&&/^(?:this|that|these|those|a|an|the)$/.test(rawL)&&
       right.length===2&&/^(?:a|an|the)$/.test(right[0])&&right[1].length>=4&&
       a[i]?.length>=4&&!grammar.has(a[i])&&words&&supported(v+1,j,.8)){
      const word=words[v+1];
      if([word,...(alternative||[])].some(w=>w.key===word.key&&Math.abs(w.start-word.start)<300&&/^\p{Lu}/u.test(w.text))){
        record(v,j,'meaning');
        continue;
      }
    }
    const single=left.length+right.length===1;
    // Moving a discourse marker is common when converting speech to captions.
    if(single&&/^(?:finally|therefore|indeed|kindly|however|myself|ourselves|конечно|действительно)$/.test(rawL||rawR)&&
       (rawL?b.slice(Math.max(0,v-4),v+5).includes(rawL):a.slice(Math.max(0,u-4),u+5).includes(rawR)))continue;
    if(single&&(rawL||rawR)==='such'&&a[i]==='as'&&b[j]==='as')continue;
    if(single&&(rawL||rawR)==='down'&&a[u-1]===b[v-1]&&/^(?:sit|sat|sitting)$/.test(a[u-1]))continue;
    const isolated=matrix[0][0]===n-left.length&&matrix[0][0]===m-right.length;
    if(literal&&a[u-1]===b[v-1]&&/^(mr|mrs|ms|dr|sir|господин|госпожа|доктор)$/.test(a[u-1])&&
        Math.min(rawL.length,rawR.length)>=3&&supported(v,j,.7)){
      record(v,j,'meaning');
      continue;
    }
    // Similar words can change the obligation or the time of an action.
    // Reserve extra spelling checks for short identifiers and for names
    // in context. Do not raise every transliteration dispute.
    if(literal&&words&&Math.min(rawL.length,rawR.length)>=3){
      const word=words[v];
      const alt=alternative?.find(t=>Math.abs(t.start-word.start)<160&&t.end>word.start&&word.end>t.start);
      // The label on a long technical term can depend on its short stem.
      let variation=false;
      if(Math.min(rawL.length,rawR.length)>9){
        const suffix=/(?:(?:al)?i[zs]ations?|ements?|изация|ости|ение|ения)$/;
        const prior=rawL.replace(suffix,''),next=rawR.replace(suffix,'');
        variation=prior!==rawL&&next!==rawR&&Math.min(prior.length,next.length)>=4&&
          distinct(prior,next,.33,2)&&supported(v,j,.7);
      }
      // Two strong readings can contradict one another on a root vowel
      // while both neighbours and the ending align. A whole-sentence
      // disagreement is not needed for a local warning.
      const split=word.conf>.85&&alt?.conf>.85&&alt.key===rawL&&rawL.length===rawR.length&&rawL.length>=5&&
        rawL.slice(-2)===rawR.slice(-2)&&a[u-1]===b[v-1]&&a[i]===b[j];
      if(variation||split){
        record(v,j,'meaning');
        continue;
      }
      const spelled=w=>/^\p{Lu}{2,8}s?(?!\p{L})/u.test(w?.text);
      const collapsed=k=>k.replace(/(\p{L})\1+/gu,'$1');
      const shortened=Math.min(rawL.length,rawR.length)>=4&&Math.abs(rawL.length-rawR.length)===1&&
        (rawL.startsWith(rawR)||rawR.startsWith(rawL))&&collapsed(rawL)!==collapsed(rawR);
      const initialism=(spelled(word)||spelled(alt))&&
        (a.includes(rawR)||b.includes(rawL)||cardinal(a[i])||shortened);
      const proper=placeWords.has(a[u-1])&&a[u-1]===b[v-1]&&rawL.length>=4&&
        (/^\p{Lu}/u.test(alt?.text)||/^\p{Lu}/u.test(word.text));
      // One weak vowel or a doubled consonant is common in place names.
      const consonants=k=>collapsed(k).replace(/[aeiouаеиоуэыюя]/g,'');
      if(initialism&&supported(v,j,.52)||proper&&word.conf>=.65&&alt&&alt.conf>=.65&&
         alt.key!==rawL&&alt.key.slice(0,2)===rawR.slice(0,2)&&consonants(rawL)!==consonants(rawR)){
        record(v,j,'meaning');
        continue;
      }
    }
    if((completedAction(left)&&ongoingAction(right)||completedAction(right)&&ongoingAction(left))&&supported(v+1,j)){
      record(v,j,'meaning');
      continue;
    }
    const shortContent=single&&(rawL||rawR).length===4;
    if(!shortContent&&!distinct(rawL,rawR))continue;
    if(lowImpact(left,right)||
       (!left.length&&(repeated(b,v,j-v)||repeated(b,j,j-v)))||
       (!right.length&&(repeated(a,u,i-u)||repeated(a,i,i-u)))){
      if(finding)finding.reason??='wording';
      continue;
    }
    const core=k=>k.length>=4&&!grammar.has(k)&&!lightVerbs.has(k);
    const targets=left.filter(core),heard=right.filter(core);
    if(!left.length||!right.length){
      const rest=left.length?b:a,position=left.length?v:u;
      const main=left.length?targets:heard;
      if(main.length&&main.every(k=>rest.slice(Math.max(0,position-5),position+5).includes(k))&&
         a.filter(k=>!grammar.has(k)).join(' ')===b.filter(k=>!grammar.has(k)).join(' '))continue;
    }
    const bothLong=Math.min(rawL.length,rawR.length)>=4;
    if(literal){
      // A clean substitution needs less supporting context. Do not let a
      // different reading of a nearby name veto an isolated word change.
      const lexical=!grammar.has(rawL)&&!grammar.has(rawR);
      if((bothLong||lexical||n===1)&&supported(v,j,isolated&&bothLong ? .55 : .65))record(v,j,'content');
    }else if(single){
      if(supported(v,j))record(v,j,'content',missing);
    }else{
      const material=targets.length&&heard.length||targets.length>=2||heard.length>=2;
      const boundary=!u||i===n;
      if((material||boundary||!left.length||!right.length||isolated)&&
        supported(v,j,isolated||!right.length ? .65 : .8,true))record(v,j,'content',missing);
    }
  }
  return substantial;
}

// Timing of a mostly matching cue can still be evaluated if both ends
// are independently anchored. Do not infer timing from an arbitrary rewrite.
function lockedEdges(expected,spoken){
  const n=expected.length,m=spoken.length;
  if(Math.min(m,n)<4 || expected[0]!==spoken[0] || expected.at(-1)!==spoken.at(-1))return false;
  let i=0,j=0,hits=0;
  while(i<n&&j<m){
    if(expected[i]===spoken[j]){i++;j++;hits++}
    else if(expected[i]===spoken[j+1])j++;
    else if(expected[i+1]===spoken[j])i++;
    else {i++;j++}
  }
  return hits>=.75*Math.max(n,m);
}
// A global shift needs a majority across the file. A local edit, a gradual
// frame-rate drift or one block of samples cannot justify moving every cue.
function trackTiming(shifts,cues,limit){
  const count=cues.length;
  const center=median(shifts.map(x=>x.ms));
  // Include up to ten CTC frames of boundary noise in either direction.
  // Codec and alignment differences of one frame should not dominate a vote.
  const tight=shifts.filter(x=>Math.abs(x.ms-center)<=400);
  const consistent=tight.length;
  const absent={globalShift:0,consistent};
  if(consistent<4||consistent<count*.60||consistent<shifts.length*.8||Math.abs(center)<=limit)return absent;
  const front=shifts.filter(x=>x.index<count*.25);
  const back=shifts.filter(x=>x.index>=count*.75);
  if(!front.length||!back.length)return absent;
  const first=median(front.map(x=>x.ms)),last=median(back.map(x=>x.ms));
  if(Math.abs(first-last)>250||Math.max(Math.abs(first-center),Math.abs(last-center))>250)return absent;
  // With too few cues for a middle-section vote, reject isolated
  // outliers or a run of three unanchored lines. They may hide a cut.
  if(count<12){
    if(shifts.length!==consistent)return absent;
    for(let i=1;i<tight.length;i++){
      if(tight[i].index-tight[i-1].index>3)return absent;
    }
  }
  // A gradual slip can hide inside the scatter of word boundaries.
  // Estimate the change over the whole track using the median pair slope.
  // At most 32 evenly spaced anchors keep the extra cost bounded.
  {
    const n=Math.min(32,shifts.length);
    const sample=Array.from({length:n},(_,i)=>shifts[Math.round(i*(shifts.length-1)/(n-1))]);
    const slopes=[];
    const interval=cues[count-1].start-cues[0].start;
    for(let i=0;i<n;i++){
      for(let j=0;j<i;j++){
        const span=cues[sample[i].index].start-cues[sample[j].index].start;
        if(span>0)slopes.push((sample[i].ms-sample[j].ms)*interval/span);
      }
    }
    // For longer tracks, allow two median absolute deviations and a
    // frame at each end for codec jitter. Bound this to 5–10 frames.
    const mad=median(sample.map(x=>Math.abs(x.ms-center)));
    const tolerance=count<12?200:Math.max(200,Math.min(400,2*mad+80));
    if(Math.abs(median(slopes))>tolerance)return absent;
  }
  // Check the middle as well. A short insert can be invisible to the
  // endpoint test even when it moves a whole block of otherwise good cues.
  if(count>=12){
    const width=Math.max(3,Math.ceil(count/8));
    for(let start=0;start<count;start+=width){
      const group=shifts.filter(x=>x.index>=start&&x.index<start+width);
      if(group.length>=3&&Math.abs(median(group.map(x=>x.ms))-center)>400)return absent;
    }
  }
  return {globalShift:center,consistent};
}
// A formatted amount can last longer than the line it ends. Rejoin
// only overlapping raw words with the same preceding anchor. This can
// both avoid an extra "five" after a year and expose a different year.
// Do not cross a pause or use a word already assigned to another cue.
function finalNumberConflict(heard,range,display,keys,covered){
  const token=display.words.at(-1);
  if(token.key!==keys.at(-1)||!/^\d{1,4}$/.test(token.key))return false;
  const inside=w=>w&&w.start+w.end>=2*token.start&&w.start+w.end<=2*token.end;
  let first=range.last,last=range.last;
  if(!inside(heard[first]))first++;
  if(!inside(heard[first]))return false;
  while(first>range.first&&inside(heard[first-1])&&last-first<8)first--;
  while(inside(heard[last+1])){
    if(last-first>=8||covered[last+1])return false;
    last++;
  }
  if(last-first>=8||first===range.first)return false;
  const prior=heard[first-1],anchor=display.words.at(-2);
  if(!anchor||cardinal(prior.key)||anchor.key!==prior.key||Math.abs(prior.end-anchor.end)>300)return false;
  const spoken=[];
  for(let i=first;i<=last;i++){
    if(!cardinal(heard[i].key)||i>first&&heard[i].start-heard[i-1].end>350)return false;
    spoken.push(heard[i].key);
  }
  const values=rankTokens(spoken).keys;
  // Read "seventeen fifty five" as a year only inside one four-digit
  // word. Never merge separate digits or quantities in ordinary text.
  const year=token.key.length===4&&values.length===2&&spoken.every(k=>/^[a-z]+$/.test(k))&&
    /^(1\d|20)$/.test(values[0])&&/^[1-9]\d$/.test(values[1]);
  if(values.length!==1&&!year)return false;
  covered.fill(1,range.last+1,last+1);
  range.last=last;
  return values.join('')!==token.key;
}

// Finish a cut-off subtitle in its own row. Adding a new cue here would
// put it on top of the original one. Require the same immediate anchor,
// overlapping clocks and two readings of an unassigned word inside the line.
const unfinished=new Set(('a an the of to for with by will would must should could can shall might'+
  ' в на у к от за по с про для без из под над при чтобы должен должна должны будет будут можем может').split(' '));
function completeTail(cues,lines,i,offset,heard,rawMap,alt,altMap){
  const key=lines[i].at(-1);
  if(!unfinished.has(key)||/[.!?…]["'’»”)]?\s*$/u.test(plain(cues[i].text)))return false;
  const end=Math.min(cues[i].end+160,cues[i+1]?.start??Infinity)-offset;
  function extra(stream,ranges){
    const range=ranges[i];
    if(!range||range.tail!==lines[i].length-1||stream[range.last].key!==key)return;
    const word=stream[range.last+1];
    if(!word||word.key.length<3||grammar.has(word.key)||word.conf<.45||word.end-word.start<100||
       word.start-stream[range.last].end>350||word.end>end||word.key===lines[i+1]?.[0])return;
    let k=i+1;
    while(k<ranges.length&&!ranges[k])k++;
    const right=ranges[k]?.first??stream.length;
    if(range.last+1>=right)return;
    // Preserve a longer uncaptioned phrase as a single missing line.
    const next=stream[range.last+2];
    if(range.last+2<right&&next.start-word.end<760&&next.key.length>1)return;
    return word;
  }
  const extraWord=extra(heard,rawMap),other=extraWord&&extra(alt,altMap);
  if(!other||extraWord.key!==other.key||extraWord.start>=other.end||other.start>=extraWord.end)return false;
  rawMap[i].last++;
  altMap[i].last++;
  return true;
}

// A word recognizer can put a few short sounds on either side of the
// subtitle end. Do not move them between lines. An unclaimed sound and
// the start of the next caption can guide a local second listen only.
function boundaryContext(heard,range,covered,end,next,keys){
  if(!next||next.start<end||next.start-end>800||keys.length<3)return null;
  for(let i=range.last;i>=Math.max(range.first+2,range.last-2);i--){
    const a=heard[i+1],b=heard[i+2];
    if(!b||a.start-heard[i].end<800||Math.abs(a.start-end)>500||
       b.end>next.start||b.start-a.end>250)continue;
    if((i+1>range.last&&covered[i+1])||(i+2>range.last&&covered[i+2]))continue;
    if(/^\p{L}{1,2}$/u.test(a.key)&&/^\p{L}{1,2}$/u.test(b.key))
      return {last:heard[i].key,following:keys.slice(0,4)};
  }
  return null;
}

// A formatter can emit fragments of a spoken word and its digits at once.
// Keep normal codes, signs and suffixes. A repair requires the very same
// number, an aligned single word and all remaining letters in order.
function repairedNumber(spoken,printed){
  if(typeof spoken!=='string'||!/^\p{Ll}{2,24}$/u.test(spoken)||!/\p{Ll}\d/u.test(printed))return;
  const shape=/^([\p{Ll}\d]+(?:-\p{Ll}+)?)([.,!?;:…]?)$/u.exec(printed);
  if(!shape||/^\d+-/u.test(printed))return;
  const word=spoken.replace(/ё/g,'е');
  const value=smallNumbers.get(word)??inflectedNumbers.get(word)??
    yearEndings.get(word.replace(/(?:ое|ая|ые|ую)$/u,'ый'));
  if(!value||shape[1].replace(/\D/g,'')!==String(value))return;
  const letters=shape[1].replace(/[-\d]/g,'').replace(/ё/g,'е');
  if(letters.length<2&&!/\d\p{Ll}\d/u.test(shape[1]))return;
  let next=0;
  for(const ch of word)if(ch===letters[next])next++;
  if(next===letters.length)return spoken+shape[2];
}

// Some four-digit readings end halfway through the spoken amount. Bound
// the search by the next shared word. Only extend the clock if the whole
// phrase gives exactly that value. Avoid joining a pair of serial numbers.
function fullAmount(raw,i,w,next){
  const digits=/^([1-9]\d{3})[,.:;!?]?$/u.exec(w.word)?.[1];
  if(!digits||!next||next.start<=w.end||next.start-raw[i].start>5)return;
  const parts=[];
  let k=i;
  while(k<raw.length&&k-i<9&&raw[k].start<next.start-.18){
    const x=raw[k];
    if(!/^[a-zа-яё]+$/u.test(x.word)||x.end>next.start||x.end<=x.start||
       k>i&&(x.start<raw[k-1].end||x.start-raw[k-1].end>1))return;
    parts.push(x.word.replace(/ё/g,'е'));
    k++;
  }
  const anchor=raw[k];
  if(parts.length<2||!anchor||Math.abs(anchor.start-next.start)>.18||
     raw[k-1].end>anchor.start||raw[k-1].start<w.end||anchor.word?.length>64||next.word?.length>64||
     !/^\p{L}+$/u.test(anchor.word))return;
  const tail=tokens(next.word);
  if(tail.length!==1||tail[0]!==anchor.word.toLowerCase().replace(/ё/g,'е'))return;
  const values=rankTokens(parts).keys;
  if(values.join('')!==digits)return;
  if(values.length===1)return k-1;
  // "seventeen eighty nine" is a year after a month. Leave other
  // sequences of standalone values to the reviewer.
  const month=/^(january|february|march|april|may|june|july|august|september|october|november|december)$/;
  if(values.length===2&&parts.every(t=>/^[a-z]+$/.test(t))&&
     /^(1\d|20)$/.test(values[0])&&/^[1-9]\d$/.test(values[1])&&month.test(raw[i-1]?.word))return k-1;
}

// Both drafting and review need the same interpretation. The two model
// outputs and any imported subtitle are kept intact.
function numberReadings(raw,printed,bridges){
  if(!Array.isArray(printed)||printed.length>600000)throw Error('capacity');
  let i=0,out=printed;
  const ms=t=>Math.round(t*1000);
  for(let j=0;j<printed.length;j++){
    const w=printed[j],next=printed[j+1];
    if(!w.word||w.word.length>32||w.end<=w.start||!Number.isFinite(w.end)||!/\d/.test(w.word))continue;
    while(i<raw.length&&raw[i].end<=w.start)i++;
    const r=raw[i];
    if(!r||r.start>=w.end||raw[i-1]?.end>r.start||printed[j-1]?.end>w.start||
       next?.start<w.end)continue;
    const delta=Math.abs(ms(r.start)-ms(w.start));
    if(delta>180)continue;
    let change;
    if(delta<=80&&Math.abs(ms(r.end)-ms(w.end))<=80&&
       !(raw[i+1]?.start<Math.max(w.end,r.end))){
      const word=repairedNumber(r.word,w.word);
      if(word)change={word};
    }
    const last=fullAmount(raw,i,w,next);
    if(last!==undefined){
      change={end:raw[last].end};
      if(bridges)for(let t=i+1;t<=last;t++)bridges.add(ms(raw[t].start));
    }
    if(!change)continue;
    if(out===printed)out=printed.slice();
    out[j]={...w,...change,numberCheck:true};
  }
  return out;
}

function inspectSpeech(cues,{words,duration,audioEnd,formatted=[]},limit,cps){
  const lines=cues.map(c=>tokens(c.text));
  const heard=wordList(words), alt=wordList(numberReadings(words,formatted));
  if(heard.length>600000 || alt.length>600000 || lines.reduce((n,x)=>n+x.length,0)>600000)throw Error('capacity');
  const offset=estimateOffset(cues,lines,heard)||estimateOffset(cues,lines,alt);
  const rawMap=matchRanges(cues,lines,heard,offset);
  const altMap=matchRanges(cues,lines,alt,offset);
  const covered=new Uint8Array(heard.length);
  for(const range of rawMap)if(range)covered.fill(1,range.first,range.last+1);
  // A repeated first or last word can link a caption across an omitted
  // phrase. Reopen only speech timed entirely inside an empty SRT interval.
  // Both readings must agree there and keep the caption anchored on its side.
  function recoverGap(i,leading,start,end){
    const adjacent=altMap[leading?i-1:i+1];
    const keys=lines[i],n=keys.length,cue=cues[i],span=rawMap[i],other=altMap[i];
    if(!adjacent)return;
    if(end-start<600||n<4||n>256||Math.abs(offset)>500)return;
    const from=Math.max(span.first,lower(heard,start)),to=Math.min(span.last+1,lower(heard,end));
    const count=to-from;
    if(count<3||count>28||heard[to-1].end-heard[from].start<600||
       heard[from].start<start+offset||heard[to-1].end>end+offset)return;
    const peer=lower(alt,start);
    if(leading?peer<=adjacent.last:peer+count>adjacent.first)return;
    for(let k=from,j=peer;k<to;k++,j++){
      const a=heard[k],b=alt[j];
      if(!b||!a.text||!b.text||a.key!==b.key||a.end>end||b.end>end||
         a.end<=b.start||b.end<=a.start||Math.abs(a.start-b.start)>100||Math.abs(a.end-b.end)>100||
         k>from&&a.start-heard[k-1].end>=760)return;
    }
    // At most two short sounds may overlap the neighbouring caption.
    // Keep any longer word, sign, quantity or negation in the original report.
    const weak=k=>/^\p{L}{1,2}$/u.test(k)&&!polarity(k)&&!numberWords.has(k)&&!measures.has(k);
    function retained(list,range,gap){
      const extra=range.last-range.first+1-n;
      if(extra!==0&&(extra<count||extra>count+2))return;
      const first=leading?range.first+extra:range.first,last=first+n-1;
      if(leading?first!==gap+count||list[first].start<end:last+1!==gap||list[last].end>start)return;
      if(Math.abs(list[first].start+offset-cue.start)>500||
         Math.abs(list[last].end+offset-cue.end)>500)return;
      for(let j=count;j<extra;j++){
        const w=list[leading?first-j-1:last+j+1];
        if(!weak(w.key)||w.start<start-450||w.end>end+450)return;
      }
      // Keep a disputed edge word in the caption. It can carry a negation
      // or a value. The remaining words are the unambiguous anchor.
      for(let k=0;k<n;k++){
        const key=list[first+k].key;
        if(key===keys[k])continue;
        if(k!==(leading?0:n-1)||key.length>2||keys[k].length>2)return;
      }
      return {first,last,head:0,tail:n-1};
    }
    const a=retained(heard,span,from),b=retained(alt,other,peer);
    if(!a||!b)return;
    covered.fill(0,from,to);
    Object.assign(span,a);
    Object.assign(other,b);
  }
  const findings=[], shifts=[];
  let matched=0, previousEnd=0;
  for(const [i,cue] of cues.entries()){
    const keys=lines[i],codes=[];
    const speed=Array.from(plain(cue.text).replace(/\s+/g,' ').trim()).length*1000/(cue.end-cue.start);
    if(speed>cps)codes.push('fast');
    if(cue.end>duration*1000+100)codes.push('past');
    const range=rawMap[i];
    if(range&&altMap[i]&&range.last-range.first>=keys.length+2){
      if(i&&heard[range.first].start+offset<cue.start-600)
        recoverGap(i,true,previousEnd-offset,cue.start-offset);
      if(i+1<cues.length&&heard[range.last].end+offset>cue.end+600)
        recoverGap(i,false,cue.end-offset,cues[i+1].start-offset);
    }
    if(cue.start<previousEnd)codes.push('overlap');
    previousEnd=Math.max(previousEnd,cue.end);
    const completion=completeTail(cues,lines,i,offset,heard,rawMap,alt,altMap);
    if(completion)covered[rawMap[i].last]=1;
    const display=candidate(alt,altMap[i],keys);
    const numericConflict=display&&rawMap[i]&&finalNumberConflict(heard,rawMap[i],display,keys,covered);
    const raw=candidate(heard,rawMap[i],keys);
    const aligned=sameSpan(raw,display);
    const other=display?.exact && !raw?.exact && (!raw||aligned||(
      Math.abs(display.from-(cue.start-offset))<700 && Math.abs(display.to-(cue.end-offset))<700));
    const preferWriting=aligned&&!raw.exact&&keys.some(k=>/\d/.test(k))&&display.keys.some(k=>/\d/.test(k))&&
      !missingPercent(display.keys,raw.keys);
    // Neither output is allowed to silently discard a minus sign or a negation
    // just because the other one happens to match the subtitle.
    const preferred=other||preferWriting?display:raw||display;
    const alternate=preferred===raw?display:raw;
    const written=spokenReading(display);
    // Even if neither sentence matches verbatim, a competing value must be
    // visible when one stream agrees with the amount in the subtitle.
    const lostUnit=aligned&&preferred===display&&!raw.exact&&missingPercent(keys,raw.keys);
    const conflict=numericConflict||lostUnit||aligned&&(
      raw.exact||display.exact ? !(raw.exact&&display.exact)&&criticalConflict(raw.keys,written.keys) :
      Math.max(keys.length,raw.keys.length,display.keys.length)<=256&&
      flaggedTerms(keys)&&flaggedTerms(raw.keys)!==flaggedTerms(display.keys)&&
      !differentRisk(rankTokens(keys).keys,rankTokens(preferred.keys).keys)&&
      (criticalConflict(keys,alternate===display?written.keys:raw.keys)||criticalConflict(raw.keys,written.keys))
    );
    const best=numericConflict?raw:conflict?alternate:preferred;
    const finding={cue,codes,at:cue.start,speed};
    if(completion)finding.completion=true;
    if(!best){
      if(keys.length){
        // Outside the selected track there is no evidence about the text.
        // Leave the cue and its time visible without asking for an ASR vote.
        if(duration-audioEnd>1 && cue.start>=audioEnd*1000){
          codes.push('uncovered');
        }else{
          codes.push('unheard');
          finding.sensitive=!!flaggedTerms(keys);
        }
      }
    }else{
      if(other){
        for(let j=lower(heard,display.from-250);j<heard.length&&heard[j].start<display.to;j++){
          const mid=(heard[j].start+heard[j].end)/2;
          if(mid>=display.from-100 && mid<=display.to+100)covered[j]=1;
        }
      }
      const {from,to}=best;
      Object.assign(finding,{at:Math.min(cue.start,from),from,to,speech:best.speech});
      if(!best.exact){
        codes.push('text');
        // Only attach a clock when every displayed token maps to one
        // acoustic span. A range may start inside a multi-token ASR word.
        if(best.words.length<=256&&tokens(best.speech).join(' ')===best.keys.join(' ')){
          // Keep the original score with its clock for local review. Never send it to a provider.
          finding.clocks=best.words.map(w=>[w.start,w.end,w.conf]);
          if(best===raw){
            const context=boundaryContext(heard,rawMap[i],covered,cue.end,cues[i+1],lines[i+1]);
            if(context)finding.boundary=context;
          }
        }
        const disagree=display&&raw&&(!aligned||raw.keys.join(' ')!==display.keys.join(' '));
        finding.uncertain=!!(best.weak||disagree);
        if(aligned&&disagree)finding.alternative=best===raw?display.speech:raw.speech;
        let second=best===raw?written:raw;
        let spoken=best===display?written:best,expected=keys;
        finding.sensitive=!!conflict||sensitiveChange(keys,best.keys)||changedMeasure(keys,best.keys,true);
        if(!conflict&&Math.max(keys.length,best.keys.length,second?.keys.length||0)<=256&&
            (finding.sensitive||hasMeasure(keys)||hasMeasure(best.keys)||/\d[.,]\d/.test(cue.text))){
          const equivalent=clockVariant(cue.text,best.speech)||decimalVariant(cue.text,best.speech)?
            {x:spoken.keys,y:spoken,other:second}:equivalentReading(captionReading(cue.text,keys,spoken,second),spoken,second,aligned);
          if(equivalent){
            finding.sensitive=false;
            expected=equivalent.x;
            spoken=equivalent.y;
            second=equivalent.other;
            if(expected.join(' ')===spoken.keys.join(' '))finding.reason='notation';
          }
        }
        finding.substantial=substantialChange(expected,spoken.keys,spoken.words,second?.words,finding,offset)||finding.sensitive;
        if(finding.substantial)delete finding.reason;
      }else matched++;
      if(best.exact || lockedEdges(keys,best.keys)){
        const a=cue.start-from,b=cue.end-to;
        if(Math.abs(a-b)<=800)shifts.push({ms:Math.round((a+b)/2),index:i});
        if(Math.max(Math.abs(a),Math.abs(b))>limit)codes.push('shift');
      }
    }
    if(codes.length)findings.push(finding);
  }
  for(let j=0;j<heard.length;){
    if(covered[j]){j++;continue}
    const first=j++;
    while(j<heard.length&&!covered[j]&&heard[j].start-heard[j-1].end<760&&j-first<28)j++;
    const slice=heard.slice(first,j);
    const speech=slice.map(w=>w.text).filter(Boolean).join(' ');
    if(speech)findings.push({at:slice[0].start,from:slice[0].start,to:slice.at(-1).end,
      speech,codes:['missing'],sensitive:!!flaggedTerms(slice.map(w=>w.key)),uncertain:slice.length<2||slice.some(w=>w.conf<.65)});
  }
  const {globalShift,consistent}=trackTiming(shifts,cues,limit);
  findings.sort((a,b)=>a.at-b.at);
  return {findings,matched,globalShift,consistent};
}
