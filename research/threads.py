"""Measure wall/CPU time and determinism with the same audio and different thread counts."""
from pathlib import Path
import os,subprocess,sys,json,time,statistics,resource,hashlib
source=Path('target/corpus/ru-dev.pcm').read_bytes()[:32000*330]
times={}
for cycle in ([4,2,6,8,3],[3,8,6,2,4],[6,4,3,8,2]):
    for n in cycle:
        env={**os.environ,'CUEPROOF_THREADS':str(n)}
        cpu0=resource.getrusage(resource.RUSAGE_CHILDREN)
        start=time.monotonic()
        out=subprocess.check_output([sys.argv[1],'--transcribe','ru'],input=source,env=env)
        elapsed=time.monotonic()-start
        cpu=resource.getrusage(resource.RUSAGE_CHILDREN)
        times.setdefault(n,[]).append(elapsed)
        print(n,round(elapsed,3),round(cpu.ru_utime-cpu0.ru_utime,3),hashlib.sha256(out).hexdigest()[:12],flush=True)
print({k:round(statistics.median(v),3) for k,v in times.items()})
