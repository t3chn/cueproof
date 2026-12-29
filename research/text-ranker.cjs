// Fit two small classifiers on differences, not on names or word sequences.
// FLEURS dev/test are development inputs here. The second measurement uses
// separate recordings and transcripts. These labels are proxy tasks, not an
// estimate of subtitle correctness in the wild.
const fs=require('node:fs'), assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {inputs}=require('./priority-score.cjs');
const {mutate}=require('./priority-trials.cjs');
const json=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const read=p=>fs.readFileSync(p,'utf8');
const sha=data=>createHash('sha256').update(data).digest('hex');
const src=['alignment','verification','text-review'].map(n=>read('gui/'+n+'.js'));
const api=new Function(src.join('\n')+'\nreturn {inspectSpeech,isDispute,prioritySpeech,textSignals,textScore,tokens,classifyText}')();
const root='target/connectors';
const trainPath='gui/text-weights.js';
const modes=['replace','drop','extra','contrast','value','negative','amount','omit','prefix'];
function corpus(lang,name){
  if(['dev','test','eval'].includes(name))return inputs(lang+'-'+name);
  if(name==='film')return inputs('film');
  const path='target/triage/'+name+'/'+lang;
  const records=read(path+'.jsonl').trim().split('\n').map(line=>JSON.parse(line));
  const words=records.flatMap(r=>r.result.words);
  const formatted=records.flatMap(r=>r.result.formatted||[]);
  return {cues:json(path+'.json'),speech:{words,formatted,duration:records.at(-1).through}};
}
function rows(cues,speech){
  return api.inspectSpeech(cues,speech,500,20).findings.filter(api.isDispute);
}
// Move a controlled edit across the whole line. Include sentences where
// other recognition differences occur. Fixed positions make replay exact.
function varied(cues,i,kind){
  const c=cues[i];
  const words=text=>Array.from(text.matchAll(/\p{L}+(?:[’'-]\p{L}+)*/gu)).filter(t=>t[0].length>=3);
  const terms=words(c.text);
  if(!terms.length)return c;
  const w=terms[(i*17+kind)%terms.length];
  const choices=words(cues[(i+11)%cues.length].text).filter(v=>v[0].toLowerCase()!==w[0].toLowerCase());
  if(!choices.length)return c;
  const v=choices[(i+kind)%choices.length][0];
  const text=c.text.slice(0,w.index)+[v,'',v+' '+w[0]][kind]+c.text.slice(w.index+w[0].length);
  return text.trim()?{...c,text}:c;
}
function examples(name,lang,kinds,includeNoisy=false){
  const {cues,speech}=corpus(lang,name);
  const original=rows(cues,speech);
  const changed=new Set(original.map(f=>f.cue?.index));
  const groups={original:original.filter(f=>f.cue&&f.speech)};
  for(const mode of kinds){
    const next=cues.map((c,i)=>Number.isInteger(mode)?varied(cues,i,mode):mutate(cues,i,lang,mode));
    const wanted=new Set(cues.flatMap((c,i)=>(includeNoisy||!changed.has(c.index))&&next[i].text!==c.text?[c.index]:[]));
    groups[mode]=rows(next,speech).filter(f=>f.cue&&f.speech&&wanted.has(f.cue.index));
  }
  return {cues,groups};
}
function label(groups){
  const all=[];
  for(const [mode,items]of Object.entries(groups)){
    for(const item of items){
      const s=api.textSignals(item);
      if(!s.features)continue;
      assert.ok(s.features.every(Number.isFinite));
      // Use only the ordinary text edits to train. High-risk numbers and
      // other special cases have independent, auditable checks.
      if(s.guard&&s.guard!=='name')continue;
      all.push({x:s.features,y:Number(mode!=='original')});
    }
  }
  return all;
}
function fit(rows){
  const dim=rows[0].x.length;
  const w=new Float64Array(dim);
  const pos=rows.filter(r=>r.y).length;
  const neg=rows.length-pos;
  assert.ok(neg>50&&pos>300);
  // Balanced logistic loss plus L2, fixed iterations, no random seed.
  for(let k=0;k<900;k++){
    const g=new Float64Array(dim);
    for(const {x,y}of rows){
      const p=1/(1+Math.exp(-api.textScore(x,w)));
      const factor=(p-y)/(2*(y?pos:neg));
      for(let i=0;i<dim;i++)g[i]+=factor*x[i];
    }
    for(let i=0;i<dim;i++)w[i]-=.5*(g[i]+(i ? .003*w[i] : 0));
  }
  return {positive:pos,negative:neg,weights:Array.from(w,x=>+x.toFixed(6))};
}
function dataset(lang,set,recipe){
  // On Russian ASR, adding already disputed cues created more false alerts.
  // English benefits from varied positions, even in noisy input.
  const varied=recipe==='varied';
  const {cues,groups}=examples(set,lang,varied?[0,1,2]:modes.slice(0,5),varied);
  const {original,...edits}=groups;
  return {cues,rows:[...label({original}),...label(edits)]};
}
function train(){
  const result={},training={};
  for(const lang of ['ru','en']){
    const all=[],texts=new Set();
    const recipe=lang==='en'?'varied':'clean';
    let n=0;
    for(const set of ['dev','eval','test']){
      const {cues,rows}=dataset(lang,set,recipe);
      n+=cues.length;
      cues.forEach(c=>texts.add(api.tokens(c.text).join(' ')));
      all.push(...rows);
    }
    const {weights,...counts}=fit(all);
    console.log(lang,n,counts,weights.length);
    training[lang]={recipe,cues:n,unique:texts.size,...counts,inputHash:sha(JSON.stringify(all))};
    result[lang]=weights;
  }
  const data='// Rebuild with node research/text-ranker.cjs --train. See desktop/TEXT-MODELS.md.\n'+
      'const textWeights={\n  ru:'+JSON.stringify(result.ru)+',\n  en:'+JSON.stringify(result.en)+'\n};\n';
  if(process.argv.includes('--train'))fs.writeFileSync(trainPath,data);
  assert.equal(data,read(trainPath));
  return {training,weights:result,hash:sha(data)};
}
function preview(group,lang,weights){
  const counters={},flags={};
  let check=0;
  for(const f of group){
    const {action,verdict}=api.classifyText(f,lang,weights);
    flags[action]=(flags[action]||0)+1;
    if(verdict!=='check')continue;
    ++check;
    if(!api.prioritySpeech(f))counters[action]=(counters[action]||0)+1;
  }
  return {n:group.length,check,flags,extra:counters};
}
const entry=()=>new Function(read(trainPath)+';return textWeights')();
if(require.main===module){
  if(process.argv.includes('--train')||process.argv.includes('--retrain')){
    const {training,hash}=train();
    fs.writeFileSync(root+'/trained.json',JSON.stringify({training,hash})+'\n');
  }
  if(process.argv.includes('--stats')){
    const weights=entry();
    for(const name of ['film','validation','holdout']){
      for(const lang of name==='film'?['en']:['ru','en']){
        const {cues,speech}=corpus(lang,name);
        const all=rows(cues,speech),result=preview(all,lang,weights[lang]);
        console.log(name,lang,result.n,result.check,JSON.stringify(result.extra));
        if(name==='holdout'){
          const selected=json('target/triage/holdout/'+lang+'-score.json').keys;
          const ids=lang==='en'?[10,36,70,71,73,98,100]:[11,52];
          for(const i of ids){
            const f=all.find(row=>row.cue?.index===selected[i-1][0]);
            const s=api.textSignals(f);
            console.log(lang,i,s.guard||api.textScore(s.features,weights[lang]).toFixed(2),s.hint?.a.slice(0,3).join(' '),s.hint?.b.slice(0,3).join(' '));
          }
        }
      }
    }
  }
}
module.exports={api,corpus,examples,rows,train,entry,sha,preview,modes,fit,dataset};
