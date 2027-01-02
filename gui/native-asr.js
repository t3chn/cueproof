// Only an audio window crosses loopback. File names, video and SRT never do.
async function infer(pcm, config, key) {
  let response;
  try {
    response = await fetch('/listen', {
      method: 'POST', credentials: 'omit', redirect: 'error',
      headers: {'X-Cueproof': key, 'X-Window': JSON.stringify(config)},
      body: pcm
    });
  } catch { fail('offline'); }
  if (!response.ok) fail(response.status === 422 ? 'pack' : 'offline');
  return response.json();
}

function sourceFor(job,options){
  return new BlobSource(job.file,options);
}
