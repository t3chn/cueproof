// Exercise the real 32-bit build. A valid 48 kHz window used to overflow at 5.59 s.
const {readFileSync}=require('node:fs');
const assert=require('node:assert/strict');
const b=new WebAssembly.Instance(new WebAssembly.Module(readFileSync(process.env.WASM||'target/wasm32-unknown-unknown/release/cueproof_web.wasm'))).exports;
for(const rate of [8000,16000,44100,48000,96000,192000]){
  for(const en of [0,1]){
    const seconds=en?22:16,n=rate*seconds;
    const addr=b.reserve(0,n);
    const x=new Float32Array(b.memory.buffer,addr,n);
    for(let j=0;j<n;j++)x[j]=0.44*Math.sin(j*440*2*Math.PI/rate);
    const count=b.prepare(rate,0,1,en),expect=seconds*16000+(en?6400:7680);
    assert.equal(count,expect);
    const samples=new Float32Array(b.memory.buffer,b.signal(),count);
    const offset=(en?3200:3840);
    for(const i of [2000,91000,seconds*16000-3000]){
      for(let j=i;j<i+24;j++)assert.ok(Math.abs(samples[offset+j]-0.44*Math.sin(j*440*2*Math.PI/16000))<0.01);
    }
    assert.equal(b.finish(),0,'Missing scores must not look like silence');
  }
  console.log(rate,'Hz OK');
}
assert.equal(b.reserve(0,192000*28+1),0);
assert.equal(b.reserve(1,1<<23),0);
const addr=b.reserve(0,48000);
const x=new Float32Array(b.memory.buffer,addr,48000);
x.fill(0);
assert.equal(b.prepare(7900,0,1,0),-1);
assert.equal(b.prepare(48000,0,0,0),-1);
assert.equal(b.prepare(48000,0,1,0),0);
const n=b.finish();
const silent=JSON.parse(new TextDecoder().decode(new Uint8Array(b.memory.buffer,b.output(),n)));
assert.equal(silent.advance,48000);
assert.deepEqual(silent.words,[]);
assert.equal(b.finish(),0);
new Float32Array(b.memory.buffer,addr,1)[0]=NaN;
assert.equal(b.prepare(48000,0,1,0),-1);
console.log('Silence, malformed input, stale output and bounds OK');
