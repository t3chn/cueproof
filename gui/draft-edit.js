// Structural edits are explicit. Keep the original window and return new
// cue objects so a rejected operation cannot mutate the current draft.
const draftEdit=(()=>{
  const size=s=>Array.from(s).length;
  function lines(value){
    const clean=value.trim().replace(/\s+/gu,' ');
    if(!clean||size(clean)>85)throw Error('fit');
    if(size(clean)<=42)return clean;
    const words=clean.split(' ');
    let best=null,score=Infinity;
    for(let i=1;i<words.length;i++){
      const a=words.slice(0,i).join(' '),b=words.slice(i).join(' ');
      const left=size(a),right=size(b);
      if(left>42)break;
      if(right>42)continue;
      const weight=Math.abs(left-right)+(left>right?2:0);
      if(weight<score){score=weight;best=a+'\n'+b}
    }
    if(!best)throw Error('fit');
    return best;
  }
  function split(cue,at){
    // A textarea cursor is a UTF-16 offset. Only break between words.
    if(!Number.isInteger(at)||at<=0||at>=cue.text.length||
       !/\s/u.test(cue.text[at-1]+cue.text[at]))throw Error('cursor');
    const first=cue.text.slice(0,at).trim(),second=cue.text.slice(at).trim();
    if(!first||!second)throw Error('cursor');
    const duration=cue.end-cue.start;
    if(duration<2)throw Error('timing');
    const cut=cue.start+Math.max(1,Math.min(duration-1,Math.round(duration*size(first)/(size(first)+size(second)))));
    return [
      {start:cue.start,end:cut,text:lines(first),flags:['approximate']},
      {start:cut,end:cue.end,text:lines(second),flags:['approximate']}
    ];
  }
  function merge(a,b){
    if(!b||a.end>b.start||b.end-a.start>6500)throw Error('fit');
    const flags=Array.from(new Set([...(a.flags||[]),...(b.flags||[])]));
    return {start:a.start,end:b.end,text:lines(a.text+' '+b.text),flags,priority:!!(a.priority||b.priority)};
  }
  return {split,merge};
})();
