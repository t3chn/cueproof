// A second model sees only the sound around discrepancies. Never feed it the
// subtitle as a prompt. A model vote may change priority, never the user's file.
function isDispute(f) {
  return f.codes.some(c=>['text','missing','unheard'].includes(c));
}
// The optional short list leaves all findings available in the full report.
function prioritySpeech(f){
  if(!isDispute(f))return false;
  // Even two recognizers can agree on a misspelled name or a missing
  // article. Their agreement stays visible in its own filter.
  if(f.sensitive)return true;
  if(f.check?.verdict==='subtitle')return false;
  if(f.codes.includes('unheard'))return true;
  if(f.codes.includes('missing'))return !f.uncertain||tokens(f.speech).length>=3;
  return !!f.substantial;
}
// Open a long, noisy speech report on the short list even if just one
// change stands out. Never start on an empty list or hide a timing report.
function initialFilter(findings){
  const issues=findings.filter(isDispute);
  if(issues.length<=60||issues.length<=findings.length*.6)return 'all';
  const count=issues.filter(prioritySpeech).length;
  return count>0&&count<=issues.length*.6?'first':'all';
}
// Two recognizers can make the same minor spelling mistake. A shortcut
// to their substantial disagreements with the captions must also pass
// the first-pass priority test.
function keyAgreement(f){
  return f.check?.verdict==='speech'&&prioritySpeech(f);
}
// All playback windows use seconds. The recognizer and subtitle timeline
// store milliseconds. Share the actual bounds with the listening estimate.
function playbackWindow(f,duration){
  const at=f.from??Math.min(f.at,Math.max(0,duration*1000-1000));
  const start=Math.max(0,at/1000-.4);
  const end=Math.min(duration,Math.max(f.cue?.end||0,f.to||0)/1000+.6,start+27);
  return {start,end};
}
function focusClips(f,duration){
  if(!f.spans?.length)return [];
  const full=playbackWindow(f,duration),clips=[];
  for(const {from,to} of f.spans){
    if(!Number.isFinite(from)||!Number.isFinite(to)||from>to||from<0||to>duration*1000+100)return [];
    const start=Math.max(0,from/1000-.95),end=Math.min(duration,to/1000+.95);
    const previous=clips.at(-1);
    if(previous&&start<=previous.end+.25&&end-previous.start<=27){
      previous.end=Math.max(previous.end,end);
    }else{
      // A long run of substitutions can exceed the excerpt decoder limit.
      // Cover it in overlapping pieces. Never silently cut off the last word.
      for(let i=start;i<end;i+=26){
        clips.push({start:i,end:Math.min(i+27,end)});
        if(end-i<=27)break;
      }
    }
  }
  const seconds=clips.reduce((s,c)=>s+c.end-c.start,0);
  // Avoid a redundant control on a short line. Still make a late edit
  // reachable if the normal player stops after its 27-second preview.
  if(f.to<=full.end*1000+1&&seconds>=full.end-full.start-1.2)return [];
  return clips;
}
function verifyWindow(f,duration) {
  if(!isDispute(f))return null;
  const from=(f.from??f.cue.start)/1000;
  const to=(f.to??f.cue.end)/1000;
  if(from<0||to>duration+.01||to<=from)return null;
  const start=Math.max(0,from-1.2),end=Math.min(duration,to+1.2);
  return end-start>26 ? null : {start,end};
}
function verifyRanges(findings,duration) {
  const ranges=[];
  const ordered=[];
  for(const [index,f] of findings.entries()){
    const span=verifyWindow(f,duration);
    if(span)ordered.push({...span,index});
  }
  ordered.sort((a,b)=>a.start-b.start);
  for(const {start,end,index} of ordered){
    const prev=ranges.at(-1);
    if(prev && start<=prev.end+1 && end-prev.start<=17){
      prev.end=Math.max(end,prev.end);
      prev.members.push(index);
    }else ranges.push({start,end,members:[index]});
  }
  return ranges;
}

// Whisper may attach leading silence to the first word. Use a wide time
// gate and compare words with context instead of cutting by their midpoint.
function compareCheck(f,words) {
  const a=f.from??f.cue.start,b=f.to??f.cue.end;
  const near=words.filter(w=>w.end*1000>=a-1200 && w.start*1000<=b+1200);
  const text=near.map(w=>w.word).join(' ');
  const heard=expandNegative(tokens(text));
  const cue=expandNegative(tokens(f.cue?.text||''));
  const primary=expandNegative(tokens(f.speech||''));
  function supports(expected,whole) {
    if(!expected.length||expected.length>heard.length)return false;
    if(expected.length===heard.length)return samePhrase(expected,heard);
    if(expected.length<3||whole&&expected.length+8<heard.length)return false;
    let hits=0;
    for(let j=0;j<=heard.length-expected.length;j++){
      if(!samePhrase(expected,heard.slice(j,j+expected.length)))continue;
      // Do not discard an adjacent "not", minus sign or other critical term.
      const edges=[heard[j-1],heard[j+expected.length]].filter(Boolean);
      if(flaggedTerms(edges))continue;
      hits++;
    }
    return hits===1;
  }
  const decision=(orig,asr)=>orig===asr?null:orig?'subtitle':'speech';
  let verdict=decision(supports(cue,true),supports(primary,true));
  let focused=false;
  if(!verdict && cue.length && primary.length){
    // A long subtitle may have unrelated recognition mistakes. Compare the
    // disputed sequence with shared left/right anchors. No fuzzy matches.
    let left=0,right=0;
    const n=Math.min(cue.length,primary.length);
    while(left<n&&cue[left]===primary[left])left++;
    while(right+left<n&&cue[cue.length-1-right]===primary[primary.length-1-right])right++;
    if(left>=2 && right>=2 && Math.max(cue.length,primary.length)-left-right<=6){
      const local=x=>x.slice(left-2,x.length-right+2);
      verdict=decision(supports(local(cue),false),supports(local(primary),false));
      focused=!!verdict;
    }
  }
  // Only literal equality enables the optional "Use Whisper text" shortcut.
  const exact=!!text && tokens(text).join(' ')===tokens(f.speech||'').join(' ');
  return {text,verdict:verdict||(text?'unclear':'none'),focused,exact};
}

function applyChecks(findings,checks){
  // A cue can start inside a previous check yet extend beyond it.
  // Find the latest suitable clip even if findings are in subtitle order.
  for(const f of findings){
    if(!isDispute(f))continue;
    const start=f.from??f.cue.start;
    const end=f.to??f.cue.end;
    let lo=0,hi=checks.length;
    while(lo<hi){
      const mid=(lo+hi)>>>1;
      if(checks[mid].start*1000<=start+10)lo=mid+1;else hi=mid;
    }
    for(let j=lo-1;j>=0&&checks[j].start*1000>=start-27000;j--){
      if(end<=checks[j].end*1000+10){
        f.check=compareCheck(f,checks[j].words);
        break;
      }
    }
  }
}

// A compact word diff for the two visible lines. Keep punctuation and never
// insert untrusted subtitle text into HTML.
function highlight(parent,label,value,other,clocks,listen,compact=false) {
  const p=add(parent,'p',label);
  const re=/(?<![\p{L}\p{N}])[+−-](?=[€$£₽]?\d)|[\p{L}\p{N}]+(?:['’][\p{L}]+)*|[%€$£₽]/gu;
  const original=Array.from(value.matchAll(re));
  const a=original.map(m=>tokens(m[0])[0]),b=tokens(other);
  if(!a.length||!b.length||a.length*b.length>16384){
    p.append(document.createTextNode(value));return;
  }
  const dp=Array.from({length:a.length+1},()=>new Uint16Array(b.length+1));
  for(let i=1;i<=a.length;i++)for(let j=1;j<=b.length;j++)
    dp[i][j]=a[i-1]===b[j-1]?dp[i-1][j-1]+1:Math.max(dp[i-1][j],dp[i][j-1]);
  const equal=new Set();
  const context=new Uint8Array(a.length);
  let i=a.length,j=b.length,at=0;
  while(i||j){
    if(i&&j&&a[i-1]===b[j-1]){equal.add(--i);j--;continue}
    const deletion=i&&(!j||dp[i-1][j]>=dp[i][j-1]);
    if(deletion)i--;
    else j--;
    // Preserve the words on both sides of the blank as well. A missing
    // word has no token to highlight on one side of the comparison.
    if(compact)context.fill(1,Math.max(0,i-4),i+(deletion?5:4));
  }
  let folded=false;
  for(let i=0;i<original.length;i++){
    const m=original[i];
    if(equal.has(i)){
      if(compact&&!context[i]){
        let j=i+1;
        while(j<original.length&&!context[j])j++;
        if(j-i>=5&&j-i<original.length){
          p.append(document.createTextNode(value.slice(at,m.index)));
          const end=j===original.length?value.length:original[j-1].index+original[j-1][0].length;
          add(p,'span',value.slice(m.index,end),'fullText');
          add(p,'span','…','ellipsis');
          folded=true;
          at=end;
        }
        i=j-1;
      }
      continue;
    }
    p.append(document.createTextNode(value.slice(at,m.index)));
    const stamp=clocks?.length===a.length?clocks[i]:null;
    if(stamp&&listen){
      const el=add(add(p,'mark',''),'button',m[0],'wordAudio');
      el.title=t('Hear this word in context','Прослушать слово в контексте');
      el.setAttribute('aria-label',t('Listen to ','Прослушать ')+m[0]);
      el.onclick=()=>listen(stamp);
    }else add(p,'mark',m[0]);
    at=m.index+m[0].length;
  }
  p.append(document.createTextNode(value.slice(at)));
  return folded;
}
