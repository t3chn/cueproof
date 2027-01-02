// Loaded in a dedicated worker after the local Mediabunny bundle.
const {Input, ALL_FORMATS, BlobSource, AudioSampleSink} = Mediabunny;
const fail = code => { throw new Error(code); };

// Expensive codecs stay outside the common MP4/WebM path. Only the selected
// track loads its decoder. All bundles live beside the application.
const extraCodecs=new Set(['ac3','eac3','dts']);
const loaded=new Set();
async function prepare(track){
  const codec=await track.getCodec();
  if(!extraCodecs.has(codec))return track.canDecode();
  const bundle=codec==='dts'?'dts':'ac3';
  if(!loaded.has(bundle)){
    try{
      if(bundle==='dts'){
        if(typeof MediabunnyDts==='undefined')importScripts('/dts.js');
        MediabunnyDts.registerDtsDecoder();
      }else{
        if(typeof MediabunnyAc3==='undefined')importScripts('/ac3.js');
        MediabunnyAc3.registerAc3Decoder();
      }
      loaded.add(bundle);
    }catch{fail('pack')}
  }
  return track.canDecode();
}

async function decode(track, job, start, end, report) {
  const {action, language, key} = job;
  const rate = await track.getSampleRate();
  if (!Number.isInteger(rate) || rate < 8000 || rate > 192000) fail('rate');
  if (!await prepare(track)) fail('codec');
  const first = Math.round(rate * start);
  const until = end == null ? Infinity : Math.round(rate * end);
  const windowFrames = rate * (action === 'scan' ? SCAN_SECONDS[language] : 28);
  // Keep at most one lookahead window of undecoded input. Browser workers
  // may evaluate prepared windows concurrently, but commit them in order.
  const block = new Float32Array(windowFrames * (action === 'scan' ? 2 : 1));
  const words = [], formatted = [];
  // A bounded preview independent of file size. Sample only frames that
  // belong to the current window, excluding overlap and unused lookahead.
  const peaks=action==='scan'?new Uint8Array(Math.ceil(Math.min(160000,job.duration*40))):null;
  let base = first, skip = 0, used = 0, elapsed = 0, windows = 0;
  let scratch = new Float32Array(0);
  const ready=[];
  const commit=async()=>{
    const {base,answer}=ready.shift();
    const result=answer.complete?await answer.complete():answer;
    if(result.advance!==answer.advance||result.skip!==answer.skip)fail('decode');
    for (const [arr, source] of [[words, result.words], [formatted, result.formatted || []]]) {
      for (const word of source) {
        word.start += base / rate;
        word.end += base / rate;
        arr.push(word);
      }
    }
    fallback ||= !!result.fallback;
    elapsed += result.elapsed_ms;
    windows++;
    report((base+result.advance+result.skip)/rate,windows,words.length,fallback);
  };
  const submit = async last => {
    if (used <= skip) return;
    const result = await infer(block.subarray(0, last ? used : windowFrames), {
      rate, skip, last, language, pass: action
    }, key,job.duration);
    if(peaks){
      const scale=peaks.length/(job.duration*rate);
      for(let i=skip;i<result.advance+result.skip;i+=16){
        const j=Math.floor((base+i)*scale);
        if(j>=peaks.length)break;
        const v=Math.min(255,Math.round(Math.abs(block[i])*255));
        if(v>peaks[j])peaks[j]=v;
      }
    }
    ready.push({base,answer:result});
    if(ready.length>=(result.capacity||1))await commit();
    base += result.advance;
    skip = result.skip;
    used -= result.advance;
    if (!last) block.copyWithin(0, result.advance, result.advance + used);
  };

  let pending = null, failure, fallback=false;
  function schedule() {
    if (failure) throw failure;
    if (!pending && used >= windowFrames && action !== 'excerpt') {
      pending = submit(false).catch(error => { failure = error; })
        .finally(() => { pending = null; });
    }
  }
  const source = new AudioSampleSink(track);
  for await (const sample of source.samples(start, end)) {
    try {
      if (sample.sampleRate !== rate) fail('rate');
      const position = Math.round(sample.timestamp * rate);
      const count = sample.numberOfFrames;
      const channels = sample.numberOfChannels;
      if (!channels || channels > 64 || !Number.isSafeInteger(position) || count > rate * 30) fail('media');
      if (job.channel>=channels) fail('codec');
      const stop = Math.min(position + count, until);
      if (stop <= base + used) continue;
      if (position > base + used + rate * 3600) fail('gap');
      if (scratch.length < count) scratch = new Float32Array(count);
      while (base + used < stop) {
        if (used === block.length) {
          await pending;
          schedule();
        }
        const offset = base + used - position;
        const n = Math.min(block.length - used, offset < 0 ? -offset : stop - base - used);
        if (offset < 0) {
          block.fill(0, used, used + n);
        } else if (job.channel>=0) {
          sample.copyTo(block.subarray(used,used+n), {planeIndex:job.channel, format:'f32-planar', frameOffset:offset, frameCount:n});
        } else {
          for (let c = 0; c < channels; c++) {
            const dest = c === 0 ? block.subarray(used, used+n) : scratch;
            sample.copyTo(dest, {planeIndex:c, format:'f32-planar', frameOffset:offset, frameCount:n});
            if (c > 0) for (let i=0;i<n;i++) block[used+i] += scratch[i];
          }
          if (channels > 1) {
            let mixed = 0, side = 0;
            for (let i=0;i<n;i++) {
              const v = block[used+i] /= channels;
              mixed += v*v;
              side += scratch[i]*scratch[i];
            }
            // Some interview recorders put a balanced mono signal on L/R
            // with opposite polarity. Avoid cancelling out the entire voice.
            if (channels===2 && mixed < side*.005) block.set(scratch.subarray(0,n),used);
          }
        }
        used += n;
        if (action === 'excerpt' && used === block.length) break;
        schedule();
      }
      if (base + used >= until || (action === 'excerpt' && used === block.length)) break;
    } finally {
      sample.close();
    }
  }
  const audioEnd = (base+used) / rate;
  if (action === 'excerpt') {
    if (!used) fail('silent');
    const pcm = block.slice(0,used);
    return {pcm, rate};
  }
  while (pending || used >= windowFrames) {
    schedule();
    await pending;
  }
  if (failure) throw failure;
  await submit(true);
  while(ready.length)await commit();
  return {words, formatted, audioEnd, windows, elapsed, peaks, fallback};
}

async function run(job) {
  if(job.action==='extract'){
    try {
      return await embeddedText(job.file,job.selection,(progress,total)=>postMessage({progress,total}),job.readSlice);
    } catch (err) {
      if(['capacity','emptyTrack','interrupted'].includes(err.message)||err.name==='NotReadableError')throw err;
      fail('embedded');
    }
  }
  let embedded={tracks:[]};
  if(job.action==='probe'){
    try { embedded=await embeddedText(job.file,null,undefined,job.readSlice); }
    catch { embedded.unsupported=true; }
  }
  // A read-ahead failure can happen while the model is busy. Report it
  // immediately instead of treating the last successful packet as EOF.
  const source=sourceFor(job,{maxCacheSize:8*1024*1024,
    handleUnhandledError:()=>postMessage({error:'interrupted'})});
  const input = new Input({formats:ALL_FORMATS,source});
  try {
    const tracks = await input.getAudioTracks();
    if (!tracks.length) {
      if(job.action==='probe')return {tracks:[],primary:0,embedded};
      fail('noaudio');
    }
    const primary = await input.getPrimaryAudioTrack();
    if (job.action === 'probe') {
      const tracksInfo = await Promise.all(tracks.map(async (t,index) => ({
        index, lang: await t.getLanguageCode(), name: await t.getName(), codec:await t.getCodec(),
        bundled:extraCodecs.has(await t.getCodec()),
        supported:extraCodecs.has(await t.getCodec())||await t.canDecode(), channels:await t.getNumberOfChannels()
      })));
      return {tracks:tracksInfo,embedded,primary:Math.max(0,tracks.indexOf(primary))};
    }
    const track = tracks[job.track] || primary;
    if (!track) fail('noaudio');
    if (job.action === 'excerpt') return await decode(track,job,job.start,job.end,()=>{});
    if (job.action === 'verify') {
      for(const [i,{start,end}] of job.ranges.entries()) {
        const chunk=await decode(track,job,start,end,()=>{});
        // Completed checks survive cancellation. Do not send the entire history twice.
        postMessage({progress:i+1,total:job.ranges.length,check:{start,end,words:chunk.words}});
      }
      return {};
    }
    // Avoid a complete packet walk just to display duration on large files.
    let duration = await input.getDurationFromMetadata();
    if (!(duration>0 && Number.isFinite(duration))) duration = await input.computeDuration();
    if (!(duration>0 && Number.isFinite(duration))) fail('media');
    const data = await decode(track,{...job,duration},0,undefined,(n,windows,words,fallback)=>{
      postMessage({progress:n,total:duration,windows,words,fallback});
    });
    if (duration-data.audioEnd>1) {
      // A shorter audio track is valid. Check the File snapshot before
      // publishing any result if decoding ended unexpectedly early.
      try {
        const tail=job.readSlice?await job.readSlice(job.file.size-1,job.file.size):await job.file.slice(-1).arrayBuffer();
        if (tail.byteLength!==1) fail('interrupted');
      } catch { fail('interrupted'); }
    }
    if (!data.words.length) fail('silent');
    return {...data,duration:Math.max(duration,data.audioEnd)};
  } catch (err) {
    // A text-only track can be readable even if the audio demuxer fails.
    if(job.action==='probe'&&embedded.tracks.length)return {tracks:[],primary:0,embedded,audioError:'codec'};
    throw err;
  } finally { input.dispose(); }
}

self.onmessage=async ({data})=>{
  try {
    if(data.port)attachReader(data);
    const result=await run(data);
    postMessage({result},result.pcm ? [result.pcm.buffer] : result.peaks ? [result.peaks.buffer] : []);
  } catch (err) {
    const known=['noaudio','codec','rate','gap','silent','offline','pack','media','interrupted','capacity','embedded','emptyTrack'];
    const stale=['NotReadableError','NotFoundError'].includes(err?.name);
    postMessage({error:stale?'interrupted':known.includes(err?.message)?err.message:'decode'});
  } finally { data.port?.close(); }
};
