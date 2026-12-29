self.onmessage=({data})=>{
  try {
    const {cues,speech,limit,cps}=data;
    if(data.action==='compose'){
      postMessage({result:subtitleDrafts.generate(speech,cps)});
      return;
    }
    const result=inspectSpeech(cues,speech,limit,cps);
    // Use stable 1-based cue indexes across the structured clone boundary.
    for(const f of result.findings)if(f.cue)f.cue=f.cue.index;
    postMessage({result});
  } catch (err) {
    postMessage({error:['capacity','silent','timing'].includes(err.message)?err.message:'review'});
  }
};
