// A disappearing source must not create a long list of unheard subtitles.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {session,check}=require('../../scripts/desktop-test.cjs');
function stereo(pcm){
  // Expand 90 s of 16 kHz speech beyond the reader's 8 MiB cache.
  const size=pcm.length*6, out=Buffer.alloc(44+size);
  out.write('RIFF');out.writeUInt32LE(36+size,4);out.write('WAVEfmt ',8);
  out.writeUInt32LE(16,16);out.writeUInt16LE(1,20);out.writeUInt16LE(2,22);
  out.writeUInt32LE(48000,24);out.writeUInt32LE(192000,28);
  out.writeUInt16LE(4,32);out.writeUInt16LE(16,34);out.write('data',36);out.writeUInt32LE(size,40);
  for(let i=0,k=44;i<pcm.length;i+=2){
    const v=pcm.readInt16LE(i);
    for(let n=0;n<6;n++,k+=2)out.writeInt16LE(v,k);
  }
  return out;
}
session(async p=>{
  const folder=fs.mkdtempSync('target/desktop/interrupt-audio-');
  const mp4=process.env.INTERRUPT_MP4;
  const movie=path.join(folder,mp4?'speech.mp4':'speech.wav');
  const srt='target/asr/ru-real.srt';
  const sound=mp4?fs.readFileSync(mp4):stereo(fs.readFileSync('target/desktop/ru-90.pcm'));
  assert.ok(sound.length>8*1024*1024);
  try{
    fs.writeFileSync(movie,sound,{flag:'wx'});
    await p.setInputFiles('#movie',movie);
    await p.setInputFiles('#subtitle',srt);
    const requested=p.waitForRequest(r=>r.url().endsWith('/listen'));
    await p.click('#scan');
    await requested;
    fs.truncateSync(movie,0);
    await p.waitForFunction(()=>!document.querySelector('#scan').disabled);
    const status=await p.locator('#status').innerText();
    const report=await p.locator('#notes').innerText();
    console.log('Interrupted scan',status,report.slice(0,180));
    assert.equal(report,'');
    assert.match(status,/открыть заново|дочитать|прочитать|декодир/i);
    fs.writeFileSync(movie,sound);
    await check(p,movie,srt,'ru');
    const summary=await p.locator('#summary').innerText();
    assert.match(summary,/(?:25|26|27) \/ 27/);
    console.log('Recovery',summary.split('\n')[0]);
  }finally{
    fs.rmSync(movie,{force:true});
    fs.rmdirSync(folder);
  }
}).catch(e=>{console.error(e);process.exitCode=1});
