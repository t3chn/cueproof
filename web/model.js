// One CPU runtime per worker. No file access, URLs, or message history.
let state;
async function create({ortBinary,prep,giga,graph,accelerate,kernel}){
  ort.env.logLevel='error';
  const wasm=ort.env.wasm;
  wasm.numThreads=1;
  wasm.proxy=false;
  const runtime=await runtimeFor(ortBinary,accelerate,kernel);
  wasm.wasmBinary=runtime.bytes;
  const open=(buffer,externalData)=>ort.InferenceSession.create(new Uint8Array(buffer),{
    executionProviders:['wasm'],executionMode:'sequential',enableCpuMemArena:true,externalData
  });
  const front=await open(prep);
  wasm.wasmBinary=undefined;
  const net=await open(graph,[{path:'weights.bin',data:new Uint8Array(giga)}]);
  // The runtime owns its compiled model now. Pass the original inputs to
  // the next worker without copying or decompressing them again.
  const ready={ready:true,fast:runtime.bytes!==ortBinary,kernel:runtime.kernel};
  const transfer=[];
  for(const [name,bytes] of Object.entries({giga,ortBinary,graph,prep})){
    if(!bytes.byteLength)continue;
    ready[name]=bytes;
    transfer.push(bytes);
  }
  postMessage(ready,transfer);
  return {front,net};
}

self.onmessage=async({data:{init,samples}})=>{
  let features,scores;
  try{
    if(!state)state=await create(init);
    const n=samples.length;
    features=await state.front.run({
      waveforms:new ort.Tensor('float32',samples,[1,n]),
      waveforms_lens:new ort.Tensor('int64',BigInt64Array.of(BigInt(n)),[1])
    });
    scores=await state.net.run({features:features.features,feature_lengths:features.features_lens},
      ['raw_log_probs','e2e_log_probs']);
    const raw=scores.raw_log_probs.data.slice();
    const formatted=scores.e2e_log_probs.data.slice();
    postMessage({raw,formatted},[raw.buffer,formatted.buffer]);
  }catch{postMessage({error:'pack'})}
  finally{
    for(const output of [features,scores])if(output)for(const t of Object.values(output))t.dispose();
  }
};
