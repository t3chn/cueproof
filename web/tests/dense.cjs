// The editor sees a real File. Never materialize the large movie in Node.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {readCues}=new Function(fs.readFileSync('gui/alignment.js','utf8')+'\nreturn {readCues}')();
const {session}=process.env.NATIVE?require('../../scripts/desktop-test.cjs'):require('./session.cjs');
const folder=process.env.CUEPROOF_QA_DIR;
const seconds=Number(process.env.DENSE_SECONDS);
session(async p=>{
  const data={seconds,desktop:!!process.env.NATIVE,progress:[]};
  const save=()=>fs.writeFileSync(path.join(folder,'dense-result.json'),JSON.stringify(data,null,2)+'\n');
  p.on('console',m=>{
    if(!m.text().startsWith('DENSE '))return;
    const sample=JSON.parse(m.text().slice(6));
    data.progress.push(sample);
    console.log(data.desktop?'Desktop':'Browser',sample.progress.toFixed(1),'/',seconds,
      'seconds',sample.words,'words',sample.windows,'windows');
    save();
  });
  await p.evaluate(()=>{
    const post=Worker.prototype.postMessage;
    const slice=File.prototype.slice;
    const d=window.monitor={jobs:0,reads:0,max:0,bytes:0,minOffset:Infinity,maxOffset:0,delays:[],events:[],last:0};
    File.prototype.slice=function(a,b,...rest){
      const v=slice.call(this,a,b,...rest);
      if(this.size===10*1024**3){
        d.reads++;d.bytes+=v.size;
        d.minOffset=Math.min(d.minOffset,a);d.maxOffset=Math.max(d.maxOffset,a);
        d.max=Math.max(d.max,v.size);
        if(d.bytes>1024**3)throw Error('Read budget exceeded');
      }
      return v;
    };
    Worker.prototype.postMessage=function(job,...rest){
      if(job?.action==='compose'){
        this.addEventListener('message',({data:r})=>{
          if(!Array.isArray(r?.result))return;
          // Record positions only. Verify that these flags actually appear
          // in the UI queues before relating them to a reference caption.
          d.hints=r.result.flatMap((cue,i)=>{
            const flags=(cue.flags||[]).filter(k=>k!=='fast');
            return flags.length?[{index:i+1,flags,priority:!!cue.priority}]:[];
          });
        },{once:true});
      }
      if(job?.action==='scan'){
        d.jobs++;
        this.addEventListener('message',({data:r})=>{
          if(!r.windows)return;
          d.events.push([Date.now(),r.progress,r.words,r.windows]);
          if(Date.now()-d.last>60000){
            console.log('DENSE '+JSON.stringify({progress:r.progress,words:r.words,windows:r.windows}));
            d.last=Date.now();
          }
        });
      }
      return post.call(this,job,...rest);
    };
  });
  await p.click('#create');
  await p.setInputFiles('#movie',process.env.SPARSE_MEDIA);
  await p.selectOption('#voice','ru');
  await p.waitForFunction(()=>!document.querySelector('#scan').disabled,null,{timeout:60000});
  await p.evaluate(()=>{
    let last=performance.now();
    monitor.timer=setInterval(()=>{
      const t=performance.now();
      monitor.delays.push(Math.round(t-last-100));
      last=t;
    },100);
  });
  data.start=Date.now();
  await p.click('#scan');
  await p.waitForFunction(()=>document.querySelector('.draftTitle')||
    (!document.querySelector('#scan').disabled&&document.querySelector('#status').innerText),null,
    {polling:350,timeout:Math.max(180000,seconds*430)});
  data.ms=Date.now()-data.start;
  data.rtf=data.ms/1000/seconds;
  const info=await p.evaluate(()=>{
    clearInterval(monitor.timer);
    const {jobs,events,delays,reads,bytes,max,minOffset,maxOffset}=monitor;
    const sorted=delays.sort((a,b)=>a-b);
    return {jobs,events,delay:{n:sorted.length,p50:sorted[Math.ceil(sorted.length*.5)-1],
      p95:sorted[Math.ceil(sorted.length*.95)-1],max:sorted.at(-1)},reads,bytes,max,minOffset,maxOffset};
  });
  const {events,...stats}=info;
  Object.assign(data,stats);
  fs.writeFileSync(path.join(folder,'progress.json'),JSON.stringify(events)+'\n');
  data.end=events.at(-1);
  data.status=await p.innerText('#status');
  save();
  assert.equal(await p.locator('.draftTitle').count(),1,data.status);
  assert.equal(data.jobs,1);
  assert.ok(events.length>seconds/16&&data.end[1]>=seconds-1&&data.end[2]>seconds);
  assert.ok(events.every((e,i)=>!i||e[1]>events[i-1][1]&&e[3]===events[i-1][3]+1));
  if(!data.desktop)assert.ok(info.max<=1024**2&&info.maxOffset>8*1024**3&&info.reads>10);
  // Capture the visible workload separately from exact self-matches.
  // A "listen again" hint on a draft is not a verified subtitle error.
  const workloads=()=>p.locator('#summary .filters button, #notes .filters button').evaluateAll(buttons=>buttons.map(b=>({
    key:b.dataset.queue||b.dataset.filter||'',label:b.textContent.trim(),
    selected:b.getAttribute('aria-pressed')==='true'
  })));
  data.draftFilters=await workloads();
  data.hints=await p.evaluate(()=>monitor.hints);
  const exportAt=Date.now();
  const saveSrt=p.waitForEvent('download');
  await p.click('#save');
  const target=path.join(folder,'dense.srt');
  await (await saveSrt).saveAs(target);
  data.exportMs=Date.now()-exportAt;
  const bytes=fs.readFileSync(target);
  data.srt=createHash('sha256').update(bytes).digest('hex');
  const rows=readCues(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  data.cues=rows.length;
  data.last=rows.at(-1).end;
  let end=0;
  for(const [i,c] of rows.entries()){
    assert.equal(c.index,i+1);
    assert.ok(c.end>c.start&&c.start>=end&&c.end<=seconds*1000+500&&c.end-c.start<=6500);
    assert.ok(c.text.trim()&&c.text.split('\n').length<=2);
    assert.ok(c.text.split('\n').every(t=>Array.from(t).length<=42));
    end=c.end;
  }
  assert.ok(data.cues>seconds/8&&data.last>seconds*1000-15000);
  save();
  const auditAt=Date.now();
  await p.click('#audit');
  await p.waitForSelector('#draftBack',{timeout:90000});
  data.auditMs=Date.now()-auditAt;
  data.selfMatch=await p.innerText('#summary .totals strong');
  data.reviewFilters=await workloads();
  data.visibleFindings=await p.locator('#notes .finding').count();
  data.reviewTotals=await p.innerText('#summary .totals');
  assert.equal(await p.evaluate(()=>monitor.jobs),1);
  await p.click('#draftBack');
  await p.waitForSelector('.draftTitle');
  data.pass=true;
  save();
  console.log('Result',seconds,data.ms,'ms',data.cues,'cues',data.selfMatch,'cached recheck',data.auditMs,'ms');
},process.env.NATIVE).catch(e=>{console.error(e.stack.slice(0,680));process.exitCode=1});
