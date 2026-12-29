self.onmessage=({data})=>{
  try {
    const {cues,speech,limit,cps}=data;
    const result=inspectSpeech(cues,speech,limit,cps);
    // Use stable 1-based cue indexes across the structured clone boundary.
    for(const f of result.findings)if(f.cue)f.cue=f.cue.index;
    postMessage({result});
  } catch (err) {
    postMessage({error:err.message==='capacity'?'capacity':'review'});
  }
};
