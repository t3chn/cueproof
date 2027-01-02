// A check independent of the model's own draft. A FLEURS recording is one
// timed cue here, including any pauses. These are not editorial timing labels.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {session}=process.env.NATIVE?require('../../scripts/desktop-test.cjs'):require('./session.cjs');
const out=process.env.CUEPROOF_QA_DIR;
const stamp=s=>new Date(Math.round(s*1000)).toISOString().slice(11,23).replace('.',',');
const sha=b=>createHash('sha256').update(b).digest('hex');
function transcript(rows,lang,kind){
  return rows.filter(r=>kind!=='omit'||r.i%6!==3).map(({text,start,end,i},n)=>{
    if(kind==='late'){start+=1.5;end+=1.5}
    if(kind==='replace'&&i%6===1){
      const s=text.split(/\s+/);
      s.splice(Math.max(0,Math.floor(s.length/2)-1),2,...(lang==='ru'?['бирюзовый','вертолёт']:['turquoise','helicopter']));
      text=s.join(' ');
    }
    return (n+1)+'\n'+stamp(start)+' --> '+stamp(end)+'\n'+text+'\n';
  }).join('\n');
}
function summary(result,rows,kind,baseline){
  const {findings,matched,globalShift,consistent}=result;
  const first=findings.filter(f=>f.priority).length;
  const words=findings.filter(f=>f.dispute).length;
  const shift=findings.filter(f=>f.codes.includes('shift')).length;
  const targets=rows.filter(r=>kind==='replace'?r.i%6===1:kind==='omit'?r.i%6===3:false);
  const detected=targets.map(t=>{
    const relevant=f=>kind==='omit'
      ?f.codes.includes('missing')&&f.at>=1000*t.start-250&&f.at<1000*t.end+250
      :f.cue===t.i+1&&f.dispute;
    const after=findings.filter(relevant),before=baseline.filter(relevant);
    return {id:t.id,hit:!!after.length,first:after.some(f=>f.priority),
      hadAlert:!!before.length,hadPriority:before.some(f=>f.priority)};
  });
  return {matched,globalShift,consistent,words,first,shift,detected,
    newAlerts:detected.filter(r=>r.hit&&!r.hadAlert).length,
    newPriority:detected.filter(r=>r.first&&!r.hadPriority).length,
    caught:detected.filter(r=>r.hit).length,priority:detected.filter(r=>r.first).length};
}
session(async p=>{
  fs.mkdirSync(out,{recursive:true});
  await p.evaluate(()=>{
    window.reports=[];window.scanCount=0;
    const post=Worker.prototype.postMessage;
    Worker.prototype.postMessage=function(job,...other){
      if(job?.action==='scan')window.scanCount++;
      if(job?.cues&&job?.speech){
        this.addEventListener('message',({data:{result}})=>{
          if(!result?.findings)return;
          const findings=result.findings.map(f=>({...f,cue:f.cue?.index||f.cue}));
          for(const f of findings){
            f.priority=prioritySpeech(f);
            f.dispute=isDispute(f);
          }
          window.reports.push({...result,findings});
        },{once:true});
      }
      return post.call(this,job,...other);
    };
  });
  const evidence={};
  for(const lang of ['ru','en']){
    const movie=path.join(process.env.MEDIA,lang+'-long.mp4');
    const source=JSON.parse(fs.readFileSync(path.join(process.env.MEDIA,lang+'-long.json')));
    const rows=source.rows.map((r,i)=>({...r,i}));
    assert.equal(rows.length,48);
    const info=evidence[lang]={sha256:sha(fs.readFileSync(movie))};
    const scans=await p.evaluate(()=>window.scanCount);
    await p.click('#listen');
    await p.setInputFiles('#movie',movie);
    await p.selectOption('#voice',lang);
    let baseline;
    for(const kind of ['clean','replace','omit','late']){
      const buffer=Buffer.from(transcript(rows,lang,kind));
      const before=await p.evaluate(()=>window.reports.length);
      const name=lang+'-'+kind;
      await p.setInputFiles('#subtitle',{name:name+'.srt',mimeType:'application/x-subrip',buffer});
      const start=Date.now();
      await p.click('#scan');
      await p.waitForFunction(n=>window.reports.length>n&& !document.getElementById('scan').disabled,before,{timeout:240000});
      await p.waitForSelector('#summary .totals strong');
      const result=await p.evaluate(()=>window.reports.at(-1));
      if(kind==='clean')baseline=result.findings;
      const stats=summary(result,rows,kind,baseline);
      info[kind]={...stats,srt:sha(buffer),elapsed:Date.now()-start};
      fs.writeFileSync(path.join(out,name+'.json'),JSON.stringify(result)+'\n');
      fs.writeFileSync(path.join(out,'imports-summary.json'),JSON.stringify(evidence,null,2)+'\n');
      assert.equal(await p.evaluate(()=>window.scanCount),scans+1);
      console.log(name,stats.matched,'match',stats.globalShift,'offset',stats.shift,'shift',stats.words,'words',stats.first,'priority',stats.caught,'detected',stats.priority,'of those in priority');
    }
    assert.equal(info.sha256,sha(fs.readFileSync(movie)));
    await p.click('#wipe');
  }
},process.env.NATIVE).catch(e=>{console.error(e.stack.slice(0,650));process.exitCode=1});
