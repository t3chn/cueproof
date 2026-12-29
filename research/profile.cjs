const {session}=require('../scripts/desktop-test.cjs');
session(async p=>{
  p.once('filechooser',c=>c.setFiles(process.argv[3]||'target/stress/segment.mp4'));
  const results=await p.evaluate(async(lang)=>{
    const file=await new Promise(resolve=>{
      const el=document.createElement('input');
      el.type='file';
      el.id='profile';
      document.body.appendChild(el);
      el.onchange=()=>resolve(el.files[0]);
      el.click();
    });
    const t=performance.now();
    const progress=[];
    const result=await desk.decode({file,language:lang,action:'scan',track:0},new AbortController().signal,
      (position,total)=>progress.push([Math.round(position),Math.round(performance.now()-t)]));
    return {wall:Math.round(performance.now()-t),model:result.elapsed,windows:result.windows,
      duration:result.duration,words:result.words.length,first:progress[0],last:progress.at(-1)};
  },process.argv[4]||'ru');
  console.log(results);
}).catch(e=>{console.error(e);process.exitCode=1});
