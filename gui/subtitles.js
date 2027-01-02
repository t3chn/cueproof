// Subtitle drafting runs off the UI thread. Input timestamps are seconds,
// output intervals are half-open integer milliseconds, just like readCues().
const subtitleDrafts=(()=>{
  const WIDTH=42, MAX_MS=6500, BREAK_MS=700, MAX_CUES=250000;
  const joiner=/^(?:a|an|the|of|to|at|on|for|with|by|in|or|and|but|not|no|в|во|не|на|с|со|и|а|к|из|за|от|про|для|по|у|о|об|без|или|что|но|это)$/iu;
  const stop=/[.!?…][»"”')\]]*$/u;
  const soft=/[,;:—][»"”')\]]*$/u;
  const size=s=>Array.from(s).length;
  function boundary(word,next){
    if(!next)return 0;
    if(stop.test(word.text)&&!/(?:\b(?:Dr|Mr|Mrs|Ms|St)|(?:^|\s)\p{Lu})\.$/u.test(word.text))return -20;
    if(soft.test(word.text))return -6;
    if(joiner.test(word.text))return 14;
    if(/\d$/u.test(word.text)&&/^\d/.test(next.text))return 9;
    return 0;
  }
  function clean(list,duration){
    if(!Array.isArray(list)||list.length>600000)throw Error('capacity');
    const result=[];
    let floor=0,total=0;
    for(const item of list){
      const text=String(item.word??'').replace(/\s+/gu,' ').trim();
      if(!text)continue;
      total+=text.length;
      if(text.includes('-->')||text.includes('\0')||text.length>65536||total>16*1024*1024)throw Error('capacity');
      const a=Math.round(item.start*1000),b=Math.round(item.end*1000);
      if(!Number.isSafeInteger(a)||!Number.isSafeInteger(b)||a<0||b<a||a>=duration||b>duration+1)throw Error('timing');
      const start=Math.max(a,floor),end=Math.min(duration,Math.max(start+1,b));
      if(end<=start)throw Error('timing');
      const previous=result.at(-1);
      if(previous&&previous.end>start){
        // Small clock overlaps occur near ASR window joins. Do not reorder words.
        previous.end=start;
        previous.adjusted=true;
      }
      const unsure=!Number.isFinite(item.conf)||item.conf<.62;
      result.push({start,end,text,unsure:unsure||!!item.numberCheck,unitCheck:item.numberCheck,
        low:Number.isFinite(item.conf)&&item.conf>=0&&unsure,
        adjusted:start!==a||end!==b});
      floor=start+1;
    }
    return result;
  }
  // Use punctuation and normalized numbers from the formatted decoding only
  // when it covers the raw speech. Never concatenate both model readings.
  function choose(raw,formatted,first,last){
    if(first===last)return raw;
    const fmt=formatted.slice(first,last);
    let j=0;
    for(const w of raw){
      const middle=(w.start+w.end)/2;
      while(j<fmt.length-1&&fmt[j].end+200<middle)j++;
      if(middle<fmt[j].start-200||middle>fmt[j].end+200){
        for(const r of raw)r.incomplete=true;
        return raw;
      }
      if(w.unsure)fmt[j].unsure=true;
      if(w.adjusted)fmt[j].adjusted=true;
    }
    return keepSpokenUnit(raw,fmt);
  }
  // Formatting may drop a spoken percentage or leave a fragment attached
  // to the digits. Keep the literal reading only when all ordered amounts
  // and the surrounding words agree. Never change an imported subtitle.
  function keepSpokenUnit(raw,fmt){
    if(raw.length>256||fmt.length>256||
       !raw.some(w=>/^(?:percent|cent|процент(?:а|ов)?|%)$/iu.test(w.text)))return fmt;
    const heard=raw.flatMap(w=>tokens(w.text));
    const written=fmt.flatMap(w=>tokens(w.text)).map(k=>k.replace(/^(\d+)\p{L}+$/u,'$1'));
    if(!missingPercent(written,heard)||missingPercent(heard,written))return fmt;
    const context=keys=>rankTokens(keys).keys.filter((k,i,a)=>
      !((k==='%'||k==='cent')&&/^\d+$/.test(a[i-1]))).join(' ');
    if(context(heard)!==context(written))return fmt;
    const same=(a,b)=>tokens(a.text).join(' ')===tokens(b.text).join(' ')&&
      Math.abs(a.start-b.start)<200&&Math.abs(a.end-b.end)<200;
    let start=0,end=0;
    const count=Math.min(raw.length,fmt.length);
    while(start<count&&same(raw[start],fmt[start]))start++;
    while(start+end<count&&same(raw.at(-1-end),fmt.at(-1-end)))end++;
    const part=raw.slice(start,raw.length-end);
    if(!part.length||start&&fmt[start-1].end>part[0].start||
        end&&part.at(-1).end>fmt.at(-end).start)return fmt;
    const before=fmt.slice(0,start),after=fmt.slice(fmt.length-end);
    return [...before,...part.map(w=>({...w,unitCheck:true,unsure:true})),...after];
  }
  function pieces(words){
    const items=[];
    for(const original of words){
      // The fallback engine can return a whole phrase under one timestamp.
      // Divide only those phrases using estimated word boundaries. Never
      // stretch a single short word into multiple subtitles across silence.
      const tokens=original.text.split(' ');
      const span=original.end-original.start,length=size(original.text);
      if(tokens.length>span)throw Error('timing');
      let used=0,from=original.start;
      for(let k=0;k<tokens.length;k++){
        const text=tokens[k],len=size(text);
        used+=len+(k+1<tokens.length?1:0);
        const to=Math.min(original.end-(tokens.length-1-k),
          Math.max(from+1,original.start+Math.round(span*used/length)));
        const w={...original,text,start:from,end:Math.min(from+MAX_MS,to),
          adjusted:original.adjusted||tokens.length>1||to-from>MAX_MS};
        from=to;
        const n=Math.ceil(len/WIDTH);
        if(n===1){items.push({...w,len});continue}
        const chars=Array.from(text);
        if(w.end-w.start<n)throw Error('timing');
        for(let i=0;i<n;i++){
          const part=chars.slice(Math.floor(i*len/n),Math.floor((i+1)*len/n)).join('');
          const at=k=>w.start+Math.floor((w.end-w.start)*k/n);
          items.push({...w,text:part,start:at(i),end:at(i+1),len:size(part),adjusted:true});
        }
      }
    }
    return items;
  }
  function wrap(items,a,b,total){
    const line=(from,to)=>items.slice(from,to).map(w=>w.text).join(' ');
    if(total<=WIDTH)return line(a,b);
    let split=-1,score=Infinity,n=0;
    for(let k=a;k<b-1;k++){
      n+=items[k].len+(k>a?1:0);
      const rest=total-n-1;
      if(n>WIDTH)break;
      if(rest>WIDTH)continue;
      const value=Math.abs(n-rest)+boundary(items[k],items[k+1])*.8+(n>rest?2:0);
      if(value<score){score=value;split=k+1}
    }
    if(split<0)throw Error('capacity');
    return line(a,split)+'\n'+line(split,b);
  }
  function split(items,append){
    // Bounded dynamic programming avoids the short orphan at the end of
    // a sentence produced by greedily filling two lines. Each candidate is
    // at most two 42-character lines, regardless of recording length.
    const n=items.length,next=new Uint32Array(n),cost=new Float64Array(n+1);
    const edges=items.map((w,i)=>boundary(w,items[i+1]));
    for(let i=n-1;i>=0;i--){
      let width=0,first=0,best=Infinity;
      for(let j=i;j<n;j++){
        const w=items[j],last=j===n-1;
        width+=w.len+(j>i?1:0);
        if(width<=WIDTH)first=width;
        const span=w.end-items[i].start;
        if(width-first-1>WIDTH||(span>MAX_MS&&j>i))break;
        const gap=last?0:Math.max(0,items[j+1].start-w.end);
        const base=25+Math.abs(span-3200)/280+Math.max(0,900-span)/50;
        const ends=last?0:edges[j]-Math.min(14,gap/32);
        const score=base+ends+cost[j+1]+(j===i&&n>1?11:0);
        if(score<best){best=score;next[i]=j+1}
        if(!last&&edges[j]===-20&&span>=650)break;
      }
      cost[i]=best;
    }
    for(let i=0;i<n;i=next[i]){
      const end=next[i],part=items.slice(i,end);
      const width=part.reduce((a,w)=>a+1+w.len,-1);
      append(part[0].start,part.at(-1).end,wrap(items,i,end,width),part);
    }
  }
  // Both decodings come from the same acoustic model. Use disagreement only
  // to order already uncertain lines, never as proof or for a replacement.
  function prioritize(cues,raw,formatted){
    const key=word=>(word.toLowerCase().replace(/ё/g,'е').match(/[\p{L}\p{N}]+/gu)||[]).join(' ');
    const risk=/^(?:not|no|cannot|never|don t|do not|не|нет|ни|без|нельзя|minus|минус|\d+)$/u;
    function reader(words){
      let at=0;
      const middle=i=>(words[i].start+words[i].end)*500;
      return cue=>{
        while(at<words.length&&middle(at)<cue.start)at++;
        const start=at;
        while(at<words.length&&middle(at)<cue.end)at++;
        return words.slice(start,at).map(w=>({token:key(w.word),conf:w.conf}));
      };
    }
    const direct=reader(raw),display=reader(formatted);
    for(const cue of cues){
      if(!cue.flags.includes('confidence')&&!cue.flags.includes('approximate'))continue;
      const a=direct(cue),b=display(cue);
      const held=new Set(a.map(w=>w.token)),shown=new Set(b.map(w=>w.token));
      const uncertain=items=>items.filter(w=>w.conf<.45);
      const changed=(items,other)=>items.some(w=>w.token.length>=4&&w.conf<.45&&!other.has(w.token));
      const sensitive=items=>items.some(w=>w.conf<.62&&risk.test(w.token));
      if(sensitive(a)||sensitive(b)||uncertain(b.length?b:a).length>=2||
        b.length&&(changed(a,shown)||changed(b,held)))cue.priority=true;
    }
  }
  function generate(speech,cps=20){
    const duration=Math.round(Math.min(speech.duration,speech.audioEnd??speech.duration)*1000);
    if(!Number.isSafeInteger(duration)||duration<=0||duration>=360000000000)throw Error('timing');
    const raw=clean(speech.words,duration),bridges=new Set();
    const fmt=clean(numberReadings(speech.words,speech.formatted||[],bridges),duration);
    if(!raw.length)throw Error('silent');
    const cues=[];
    function append(start,end,text,part){
      if(cues.length>=MAX_CUES)throw Error('capacity');
      const flags=[];
      if(part.some(w=>w.unsure))flags.push('confidence');
      if(part.some(w=>w.adjusted||w.incomplete))flags.push('approximate');
      const cue={index:cues.length+1,start,end,text,flags};
      if(part.some(w=>w.unitCheck))cue.priority=true;
      // A line can inherit uncertainty from the other decoding. Mark only
      // tokens with their own measured confidence and unadjusted word clock.
      if(!speech.fallback&&flags.includes('confidence')){
        for(let i=0;i<part.length;i++){
          const w=part[i];
          if(w.low&&!w.adjusted)(cue.clips??=[]).push({i,start:w.start,end:w.end});
        }
      }
      cues.push(cue);
    }
    let f=0;
    for(let start=0;start<raw.length;){
      let end=start+1;
      while(end<raw.length&&(raw[end].start-raw[end-1].end<BREAK_MS||bridges.has(raw[end].start)))end++;
      const left=raw[start].start-220,right=raw[end-1].end+220;
      while(f<fmt.length&&(fmt[f].start+fmt[f].end)/2<left)f++;
      const first=f;
      while(f<fmt.length&&(fmt[f].start+fmt[f].end)/2<=right)f++;
      const selected=choose(raw.slice(start,end),fmt,first,f);
      split(pieces(selected),append);
      start=end;
    }
    let previousEnd=0;
    for(let i=0;i<cues.length;i++){
      const cue=cues[i],next=cues[i+1];
      const bound=next?Math.min(next.start,duration):duration;
      cue.start=Math.max(previousEnd,0,cue.start-50);
      const letters=size(cue.text.replace(/\n/g,' '));
      const reading=Math.ceil(letters*1000/cps);
      const desired=Math.max(cue.end+140,Math.min(cue.end+520,cue.start+Math.max(1000,reading)));
      cue.end=Math.min(bound,cue.start+MAX_MS,desired);
      if(cue.end<=cue.start)throw Error('timing');
      if(cue.end-cue.start<reading)cue.flags.push('fast');
      previousEnd=cue.end;
    }
    prioritize(cues,speech.words,speech.formatted||[]);
    return cues;
  }
  return {generate};
})();
