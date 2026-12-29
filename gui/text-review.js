// Local text screening. It sees a pair of readings, never the audio. The
// coefficients rank edits resembling the training task, not ASR confidence.
// Only the user's selection enters this optional pass.
function textEdits(a,b){
  const n=a.length,m=b.length;
  if(n*m>16384||Math.max(n,m)>256)return null;
  // The forward walk always consumes an exact prefix. Skip its matrix
  // cells and keep one flat allocation for the remaining suffixes.
  let first=0;
  while(first<n&&first<m&&a[first]===b[first])first++;
  if(first===m&&first===n)return [];
  const width=m-first+1,lcs=new Uint16Array((n-first+1)*width);
  for(let i=n-1;i>=first;i--){
    const row=(i-first)*width;
    for(let j=m-1;j>=first;j--){
      const p=row+j-first;
      lcs[p]=a[i]===b[j]?lcs[p+width+1]+1:Math.max(lcs[p+width],lcs[p+1]);
    }
  }
  const pieces=[];
  let i=first,j=first;
  while(i<n||j<m){
    if(i<n&&a[i]===b[j]){i++;j++;continue}
    const x=i,y=j;
    while((i<n||j<m)&&a[i]!==b[j]){
      const p=(i-first)*width+j-first;
      if(j===m||(i<n&&lcs[p+width]>=lcs[p+1]))i++;else j++;
    }
    pieces.push({a:a.slice(x,i),b:b.slice(y,j),x,y,end:i,stop:j});
  }
  return pieces;
}

function textDistance(a,b){
  const n=Math.max(a.length,b.length);
  if(n===0)return 0;
  if(!a||!b||n>64)return 1;
  let row=Array.from({length:b.length+1},(_,i)=>i);
  for(const c of a){
    let prev=row[0]++;
    for(let i=1;i<row.length;i++){
      const before=row[i];
      row[i]=Math.min(row[i]+1,row[i-1]+1,prev+(c!==b[i-1]));
      prev=before;
    }
  }
  return row.at(-1)/n;
}

// A date may be written without capitalization or inflected for case.
// Compare unambiguous day/month pairs. Treat "may" as a month only when
// the other side also reads like a month, not in a general sentence.
function textCalendar(word){
  if(!word||word.length<3)return '';
  if(/^(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/.test(word))return 'day:'+word;
  if(/^(?:january|february|march|april|may|june|july|august|september|october|november|december)$/.test(word))return 'month:'+word;
  const day=word.match(/^(понедельник|вторник|сред|четверг|пятниц|суббот|воскресень)(?:а|у|е|и|ы|ом|ой|я|ю|ем)?$/);
  if(day)return 'day:'+day[1];
  const month=word.match(/^(январ|феврал|март|апрел|ма|июн|июл|август|сентябр|октябр|ноябр|декабр)(?:ь|а|у|я|е|ю|ем|ом|й)?$/);
  return month?'month:'+month[1]:'';
}

// Compare a single explicit hour with no minutes. The rest of both
// sentences must agree. An hour without a daypart can be ambiguous.
function textClock(keys){
  for(let i=0;i<keys.length-1;i++){
    const prefix=keys[i],hour=keys[i+1];
    if(!/^(?:at|в)$/.test(prefix)||!/^\d{1,2}$/.test(hour))continue;
    const n=+hour;
    let end=i+2,time;
    if(prefix==='в'){
      if(keys[end++]!=='h')continue;
      const part=keys[end];
      if(part==='дня'||part==='вечера'){
        if(n<1||n>12)continue;
        time=n%12+12;end++;
      }else if(part==='утра'||part==='ночи'){
        if(n<1||n>12)continue;
        time=n%12;end++;
      }else if(n>12&&n<24)time=n;
    }else if(n>=1&&n<=12){
      let part=keys[end];
      if((part==='a'||part==='p')&&keys[end+1]==='m'){part+='m';end++}
      if(part==='am'||part==='pm'){
        time=n%12+(part==='pm'?12:0);
        end++;
      }else if(keys[end]==='in'&&keys[end+1]==='the'){
        const label=keys[end+2];
        if(!/^(?:morning|afternoon|evening)$/.test(label))continue;
        time=n%12+(label==='morning'?0:12);
        end+=3;
      }
    }
    if(time!==undefined&&!/^\d/.test(keys[end]||'')){
      return {time,rest:[...keys.slice(0,i+1),'#',...keys.slice(end)].join(' ')};
    }
  }
  return null;
}

// Extract bounded numeric features. No training text or personal vocabulary is
// copied into the app. Country names and abbreviations merit a human check.
function textSignals(f){
  const written=f.cue?.text||'',spoken=f.speech||'';
  if(written.length+spoken.length+(f.alternative?.length||0)>8192)return {guard:'long'};
  if(!written||!spoken)return {guard:f.uncertain&&!f.sensitive&&!f.cue&&tokens(spoken).length<3?'shortGap':'gap'};
  const a=rankTokens(tokens(written)).keys,b=rankTokens(tokens(spoken)).keys;
  if(!a.length||!b.length)return {guard:'gap'};
  const edits=textEdits(a,b);
  if(!edits)return {guard:'long'};
  if(!edits.length||f.reason==='notation')return {guard:f.sensitive?'risk':'same'};
  const firstClock=textClock(a),otherClock=firstClock&&textClock(b);
  if(otherClock&&firstClock.rest===otherClock.rest)
    return {guard:firstClock.time===otherClock.time?'clockSame':'clock'};
  const unstyled=plain(written);
  const styled=Array.from(unstyled.matchAll(/[\p{L}\p{N}]+/gu));
  const upper=new Set(),caps=new Set();
  for(const [i,token] of styled.entries()){
    const word=token[0];
    if(word.length<2||!/^\p{Lu}/u.test(word))continue;
    const key=word.toLowerCase().replace(/ё/g,'е');
    const afterStop=i>0&&/[.!?…]\s*$/u.test(unstyled.slice(Math.max(0,token.index-12),token.index));
    const roman=/^[IVXLCDM]+$/.test(word);
    if(i>0&&!afterStop&&!roman)upper.add(key);
    if(!roman&&/^\p{Lu}{2,7}$/u.test(word))caps.add(key);
  }
  const boundary=unstyled.trim().match(/^([\p{L}’'\-]+(?:\s+[\p{L}’'\-]+){0,2})[.!?…]\s+(\p{L}+)/u);
  const start=boundary?tokens(boundary[1]):[];
  const clipped=!!(boundary&&start.length>0&&edits[0].x===0&&
    edits[0].end>=start.length&&edits[0].b.length<=1&&a.length>start.length+1&&
    a[start.length]===b[edits[0].stop]&&a[start.length+1]===b[edits[0].stop+1]);
  const flags=[];
  const force=text=>/\b(?:must|may|might|should|shall|could|need to|has to|have to|had to|allowed to|not allowed)\b/.test(text)||
    /(?:^| )(?:надо|нужно|следует|могут|можно|нельзя|обязан[аы]?|долж(?:ен|на|ны|но))(?:$| )/.test(text);
  const modal=force(a.join(' '))!==force(b.join(' '));
  // A shift from a progressive statement to a commitment can span intervening
  // adverbs, such as "are also negotiating" vs "will also negotiate".
  function future(source,other){
    if(!source.includes('will')||other.includes('will'))return false;
    const progressive=new Set(other.filter(w=>w.length>4&&w.endsWith('ing')).map(stem));
    return source.some((w,i)=>w==='will'&&source.slice(i+1,i+5).some(v=>
      progressive.has(v)||v.endsWith('e')&&progressive.has(v.slice(0,-1))));
  }
  let tense=future(a,b)||future(b,a),name=false,acronym=false,opposite=false;
  let nameHint,acronymHint,meaningHint,calendarHint,replacementHint;
  const properWords=f.alternative?new Set(Array.from(plain(f.alternative).matchAll(/\b[A-Z][a-z]+|[А-ЯЁ][а-яё]{2,}/gu),m=>m[0].toLowerCase().replace(/ё/g,'е'))):null;
  for(const e of edits){
    const left=e.a.join(' '),right=e.b.join(' '),x=e.a.join(''),y=e.b.join('');
    const different=e.a.some(w=>e.b.some(v=>contrasts.get(w)?.has(v)));
    const weak=lowImpact(e.a,e.b)||x===y;
    const entity=e.a.some(w=>upper.has(w)&&w.length>=3&&!grammar.has(w));
    const abbreviation=e.a.some(w=>caps.has(w));
    const l=e.a.length,r=e.b.length;
    const edge=e.x===0||e.end===a.length;
    const repeated=(!l&&e.y>0&&b[e.y-1]===e.b[0])||(!r&&e.x>0&&a[e.x-1]===e.a[0]);
    const distance=textDistance(x,y);
    const similar=x&&y&&(x.startsWith(y)||y.startsWith(x));
    if(l===1&&r===1){
      const day=textCalendar(x),other=textCalendar(y);
      if(day&&other&&day!==other&&day.split(':')[0]===other.split(':')[0])calendarHint=e;
      const title=/^(?:mr|mrs|ms|dr|sir|господин|госпожа|доктор)$/.test(a[e.x-1]);
      const isolated=edits.length===1&&Math.min(a.length,b.length)>=3;
      const lexical=Math.min(x.length,y.length)>=4&&/^\p{L}+$/u.test(x+y)&&!grammar.has(x)&&!grammar.has(y);
      if(!weak&&!repeated&&lexical&&(title||entity&&isolated&&distance>.45)){
        name=true;
        nameHint=e;
      }
      if(lexical&&!weak&&distance>.45&&isolated)replacementHint=e;
    }
    if(!weak&&!repeated&&entity&&l===1&&r===1&&distance>0&&
        (properWords?.has(e.b[0])||placeWords.has(a[e.x-1])||
         /^(?:named|called|имени|называем\p{L}+|зовут|фамилии)$/u.test(a[e.x-1]))){
      name=true;
      nameHint=e;
    }
    if(abbreviation&&!weak&&l<=2&&r<=3){acronym=true;acronymHint=e}
    if(different)opposite=true;
    if(different||force(a.slice(e.x,e.end+1).join(' '))!==force(b.slice(e.y,e.stop+1).join(' '))||
       e.a.includes('will')||e.b.includes('will'))meaningHint=e;
    if(l<=3&&r<=3&&(
      e.a.includes('will')&&/\b(?:is|am|are|was|were)\b/.test(right)||
      e.b.includes('will')&&/\b(?:is|am|are|was|were)\b/.test(left)
    ))tense=true;
    const content=x=>x.some(k=>!grammar.has(k)&&k.length>=3);
    flags.push([+weak,+different,+entity,+abbreviation,+edge,+repeated,
      +(l===0),+(r===0),+(l*r===1),+!!similar,+(!!x&&!!y&&x[0]===y[0]),
      Math.min(x.length,14)/14,Math.min(y.length,14)/14,
      Math.min(l,4)/4,Math.min(r,4)/4,distance,+(content(e.a)&&content(e.b)),
      +(Math.max(x.length,y.length)>=4&&(!x||!y))]);
  }
  const features=[1,Math.min(5,edits.length)/5,
    Math.abs(a.length-b.length)/Math.max(a.length,b.length),Math.min(a.length,b.length,20)/20,
    ...flags[0].map((_,i)=>Math.max(...flags.map(row=>row[i]))),
    +flags.every(row=>row[0]),+flags.every(row=>row[4]),+flags.every(row=>row[15]<.36)];
  const guardedMeaning=f.spans?.some(part=>part.kind==='meaning');
  const guard=calendarHint?'calendar':f.sensitive?'risk':f.completion?'tail':acronym?'acronym':clipped?'clipped':
    modal?'modal':tense?'tense':opposite?'opposite':name?'name':
    guardedMeaning?'meaning':replacementHint?'replaced':null;
  const special=guard==='calendar'?calendarHint:guard==='replaced'?replacementHint:guard==='name'?nameHint:guard==='acronym'?acronymHint:guard==='clipped'?edits[0]:
    ['modal','tense','opposite'].includes(guard)?meaningHint:null;
  const hint=special||edits.find((e,i)=>!flags[i][0]&&!flags[i][5])||edits[0];
  return {features,guard,hint};
}

function textScore(features,weights){
  return features.reduce((sum,x,i)=>sum+x*weights[i],0);
}


function classifyText(f,language,weights=textWeights[language]){
  const {guard,features,hint}=textSignals(f);
  const score=features?textScore(features,weights):null;
  let action=guard||'unsure',verdict='check';
  if(guard==='same'||guard==='clockSame')verdict='match';
  else if(guard==='shortGap'||guard==='long')verdict='uncertain';
  else if(!guard){
    if(f.check?.verdict==='subtitle'){
      verdict='asr';action='second';
    }else if(score>=(prioritySpeech(f) ? .6 : 2.5)){
      action='different';
    }else if(f.uncertain&&score< -1.5&&!prioritySpeech(f)){
      action='recognition';verdict='asr';
    }else verdict='uncertain';
  }
  return {action,verdict,hint};
}

// Quotes must occur in the source. Normalization may have combined several
// number words or split a contraction, so do not reconstruct a quote from it.
function textExcerpt(source,keys){
  if(!source||!keys?.length||keys.length>5)return '';
  const value=keys.join(' ');
  if(value.length>55)return '';
  const original=plain(source).normalize('NFC');
  const at=original.toLowerCase().replace(/ё/g,'е').indexOf(value);
  if(at<0||/[\p{L}\p{N}]/u.test(original[at-1]||'')||/[\p{L}\p{N}]/u.test(original[at+value.length]||''))return '';
  return original.slice(at,at+value.length);
}
function localTextNote(f,language){
  const {action,verdict,hint}=classifyText(f,language);
  const messages={
    gap:f.cue?t('No speech matched the subtitle. Listen for quiet words.','Для строки не нашлось речи. Проверьте, слышна ли тихая фраза.'):
      t('A phrase has no matching subtitle.','Для фразы не нашлось субтитра.'),
    shortGap:t('A short sound outside a subtitle could be a word or a false start.',
      'За границей субтитра короткий звук. Это может быть слово или запинка.'),
    long:t('This line is too long for a reliable text check.','Слишком длинная фраза для надёжной сверки по тексту.'),
    same:t('The readings agree after normalization. Check any names and numbers by ear.',
      'После приведения к одной записи варианты совпадают. Имена и числа лучше сверить на слух.'),
    risk:t('Check the number, unit or negation in the recording.','Сверьте по записи число, единицу измерения или отрицание.'),
    tail:t('A word may be missing at the end of the subtitle.','В конце субтитра может не хватать слова.'),
    acronym:t('An abbreviation was read differently or skipped.','Аббревиатура распознана иначе или пропущена.'),
    clipped:t('The audio may start after the first words of the subtitle.','Проверьте, слышно ли начало субтитра до первой точки.'),
    modal:t('Check whether this is an option or a requirement.','Сверьте, идёт ли речь о возможности или обязанности.'),
    tense:t('Check whether this is happening now or will happen later.','Уточните, происходит это сейчас или произойдёт позже.'),
    clockSame:t('These times look equivalent. Double-check the hour before editing.',
      'По времени варианты совпадают. Перед правкой сверьте час по записи.'),
    clock:t('Check the hour and the time of day.','Сверьте по записи час и время суток.'),
    calendar:t('Check which day or month is mentioned.','Сверьте по записи день недели или месяц.'),
    meaning:t('A small change can alter the meaning. Listen to the highlighted passage.','Даже небольшая разница может изменить смысл. Прослушайте спорное место.'),
    replaced:t('The surrounding words match. Check the changed word.','Остальные слова совпадают. Уточните по записи, какое слово звучит.'),
    name:t('A name or place may have been transcribed incorrectly.','Проверьте написание имени или названия.'),
    opposite:t('The different words can change who did what, when or where.','Разница может изменить участника, время или направление действия.'),
    second:t('Whisper also heard the disputed words in the subtitle.','Whisper тоже услышал спорные слова из субтитра.'),
    recognition:t('The recognizer was unsure here. Listen before changing the text.','Распознавание неуверенное. Прежде чем править, послушайте фразу.'),
    different:t('This looks like a changed or missing word.','Похоже на замену или пропуск слова.'),
    unsure:t('The text alone does not settle the difference.','По одному тексту трудно выбрать верный вариант.')
  };
  const left=textExcerpt(f.cue?.text,hint?.a),right=textExcerpt(f.speech,hint?.b);
  let reason=messages[action];
  if(!['risk','same','second','recognition'].includes(action)){
    if(left&&right)reason+=' '+t('“'+left+'” or “'+right+'”?','«'+left+'» или «'+right+'»?');
    else if(left&&!hint.b.length)reason+=' '+t('Only in the subtitle — “'+left+'”.','Только в субтитре — «'+left+'».');
    else if(right&&!hint.a.length)reason+=' '+t('Only in the transcript — “'+right+'”.','Только в расшифровке — «'+right+'».');
  }
  return {verdict,reason};
}
function offlineTextReview(group,language,signal){
  signal.throwIfAborted();
  return {reviews:group.map((f,i)=>({id:i+1,...localTextNote(f,language)}))};
}
