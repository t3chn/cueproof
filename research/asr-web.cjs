// Run from the repository root with the pinned assets under target/asr.
const {chromium}=require('../target/gui-tools/node_modules/playwright-core');
const fs=require('node:fs');
const dir='target/asr/';
(async()=>{
 const browser=await chromium.launch({channel:'chrome'});
 try {
  const page=await browser.newPage({offline:true});
  page.on('console',m=>{if(m.type()==='error')console.log(m.text().slice(0,200))});
  await page.goto(require('node:url').pathToFileURL(require('node:path').resolve(dir,'bench.html')).href);
  const v=process.argv[2];
  const files=['ort-wasm-simd-threaded.mjs','ort-wasm-simd-threaded.wasm','prep.onnx','ru-90.wav','en-42.wav'];
  if(v)files.push(v+'/'+v+'_ctc.int8.onnx',v+'/'+v+(v==='v3'?'_vocab.txt':'_ctc_vocab.txt'));
  await page.setInputFiles('input',files.map(f=>dir+f));
  const results=await page.evaluate(async v=>{
    const files=document.querySelector('input').files;
    const t0=performance.now();
    const wasm=ort.env.wasm;
    wasm.numThreads=1;
    wasm.wasmPaths={wasm:URL.createObjectURL(files[1]),mjs:URL.createObjectURL(new Blob([(await files[0].text()).replaceAll("import.meta.url",JSON.stringify(location.href))],{type:'text/javascript'}))};
    wasm.wasmBinary=await files[1].arrayBuffer();
    const session=async f=>ort.InferenceSession.create(new Uint8Array(await f.arrayBuffer()),{executionProviders:['wasm']});
    const prep=await session(files[2]);
    const net=v?await session(files[5]):null;
    const vocab=v?(await files[6].text()).trim().split('\n').map(x=>x.split(' ')[0]):[];
    const load=(performance.now()-t0)/1000;
    const out={};
    for(const [lang,i] of [['ru',3],['en',4]]){
      if(v==='v3'&&lang==='en')continue;
      const start=performance.now();
      const samples=(await new OfflineAudioContext(1,1,16000).decodeAudioData(await files[i].arrayBuffer())).getChannelData(0);
      const {features,features_lens}=await prep.run({
        waveforms:new ort.Tensor('float32',samples,[1,samples.length]),
        waveforms_lens:new ort.Tensor('int64',BigInt64Array.of(BigInt(samples.length)),[1])
      });
      if(!net){out[lang]={load,shape:features.dims};continue}
      const name=v==='v4'?'raw_log_probs':'log_probs';
      const result=await net.run({features,feature_lengths:features_lens},[name]);
      const {data,dims}=result[name];
      const k=vocab.length;
      if(k!==dims[2])throw Error('vocabulary mismatch');
      let prev=-1,space=true;
      const words=[];
      for(let i=0;i<dims[1];i++){
        let best=0;
        for(let j=1;j<k;j++)if(data[i*k+j]>data[i*k+best])best=j;
        if(best!==prev&&best!==k-1){
          if(vocab[best]==='▁')space=true;
          else{
            if(space)words.push({word:'',start:i*.04,conf:1});
            space=false;
            words.at(-1).word+=vocab[best];
            words.at(-1).end=(i+1)*.04;
          }
        }
        prev=best;
      }
      out[lang]={words,elapsed:(performance.now()-start)/1000,load};
    }
    return out;
  },v);
  for(const [l,r] of Object.entries(results)){
    console.log(l,r.shape,r.load,r.elapsed,r.words?.length);
    if(v)fs.writeFileSync(dir+l+'-'+v+'web.json',JSON.stringify(r));
  }
 }finally{await browser.close()}
})();
