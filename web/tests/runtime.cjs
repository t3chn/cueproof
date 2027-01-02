// Exercise the linked runtime in a fresh Node process. A broken optional
// path may only yield the untouched and verified stock module.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const root=process.argv[2];
const bytes=Uint8Array.from(fs.readFileSync(path.join(root,'runtime.wasm'))).buffer;
const overlays=JSON.parse(fs.readFileSync(path.join(root,'candidates.json')));
const checksum=buffer=>createHash('sha256').update(new Uint8Array(buffer)).digest('hex');
const source=fs.readFileSync('web/runtime.js','utf8');
const load=new Function('__CUEPROOF_KERNELS__',source+'\nreturn {runtimeFor,bestKernel,exactDots,trial};');
async function main(){
  const {runtimeFor,bestKernel,exactDots,trial}=load(overlays);
  const base=Buffer.from(overlays.mlas.probe,'base64');
  assert.equal(checksum(base),'27fe9b65da8fc9f9109bb4b21fe2d321f974fef5fc4dbd31ed82a3bbabcfb838');
  assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(base)),[]);
  let reference;
  for(const name of ['mlas','gemm','narrow','wide']){
    const instance=exactDots(overlays[name].probe);
    assert.ok(instance,name);
    const run=trial(instance);
    const output=new Int32Array(instance.memory.buffer,540672,180*512);
    for(let i=0;i<2;i++){
      output.fill(0x12345678);
      run();
      if(!reference){
        assert.ok(output.every(v=>v!==0x12345678));
        assert.notEqual(output[0],output[1]);
        reference=output.slice();
      }
      assert.deepEqual(output,reference,name);
    }
  }
  const stock=checksum(bytes);
  assert.equal(overlays.gemm.stock,stock);
  assert.equal((await load(null).runtimeFor(bytes)).bytes,bytes);
  assert.equal((await runtimeFor(bytes,false)).bytes,bytes);
  assert.equal((await runtimeFor(bytes,true,'stock')).bytes,bytes);
  assert.equal((await runtimeFor(bytes,true,'unknown')).bytes,bytes);
  const corrupt=bytes.slice(0);
  new Uint8Array(corrupt)[1024]^=1;
  await assert.rejects(runtimeFor(corrupt),/pack/);
  for(const [name,overlay] of Object.entries(overlays)){
    assert.equal(overlay.stock,stock);
    const result=await runtimeFor(bytes,true,name);
    assert.equal(result.kernel,name);
    assert.ok(WebAssembly.validate(result.bytes));
    assert.equal(checksum(result.bytes),overlay.fast);
    console.log('Validated',name,overlay.fast);
    for(const failure of [
      {fast:'0'.repeat(64)}, {probe:'AA=='},
      {edits:[[0,4,'AA==']]}, {edits:[[0,1,'invalid bytes']]}
    ]){
      const damaged=load({...overlays,[name]:{...overlay,...failure}});
      const recovered=await damaged.runtimeFor(bytes,true,name);
      assert.equal(recovered.bytes,bytes);
      assert.equal(recovered.kernel,'stock');
    }
  }
  const none=Object.fromEntries(Object.entries(overlays).map(([k,v])=>[k,{...v,probe:'AA=='}]));
  assert.equal((await load(none).runtimeFor(bytes)).bytes,bytes);
  const start=performance.now();
  const choice=bestKernel();
  assert.ok(Object.hasOwn(overlays,choice));
  console.log('Chose',choice,'in',Math.round(performance.now()-start),'ms');
  assert.equal(checksum(bytes),stock);
}
main().catch(e=>{console.error(e);process.exitCode=1});
