"""Construct a large MP4 with real speech from VoxPopuli and a synthetic picture.
The file is private benchmark material, excluded from the distribution.
"""
from pathlib import Path
import json
import shutil
import time
from stress import base, encode, stamp

pcm=Path('target/corpus/en-vox.pcm')
rows=json.loads(pcm.with_suffix('.json').read_text())
seconds=pcm.stat().st_size/32000
assert 18484<seconds<18485 and len(rows)==1842
output=base/'voices.mp4'
pattern=base/'pattern.mp4'
if output.exists():
    raise FileExistsError(output)
# Reserve extra headroom beyond the 10.68 GB benchmark video.
if shutil.disk_usage(base).free<10_800_000_000+5*1024**3:
    raise RuntimeError('not enough space')
if not pattern.exists():
    encode('-f','lavfi','-i','testsrc2=size=1280x720:rate=25','-t','12','-vf','noise=alls=4:allf=t+u',
           '-c:v','libx264','-threads','3','-preset','veryfast','-pix_fmt','yuv420p','-g','50',
           '-b:v','4400k','-minrate','4400k','-maxrate','4400k','-bufsize','4400k',
           '-x264-params','nal-hrd=cbr:force-cfr=1:bframes=0',pattern)
for name in ('voices','clean-voices'):
    with (base/(name+'.srt')).open('w',encoding='utf-8') as f:
        for row in rows:
            text=row['text']
            i=row['index']
            if name=='voices' and i in [1,921,1842]:
                text='7300'+str({1:1,921:2,1842:3}[i])+' '+text
            f.write(str(i)+'\n'+stamp(round(row['begin']*1000))+' --> '+
                    stamp(round(row['finish']*1000))+'\n'+text+'\n\n')
t=time.monotonic()
encode('-stream_loop','-1','-i',pattern,'-f','s16le','-ar','16000','-ac','1','-i',pcm,
       '-t',seconds,'-map','0:v','-map','1:a','-c:v','copy','-c:a','aac','-b:a','112k','-ar','48000',
       '-ac','2','-threads','2',output)
size=output.stat().st_size
print(output,seconds,size,output.stat().st_blocks*512,round(time.monotonic()-t,2),flush=True)
assert size>10_000_000_000 and output.stat().st_blocks*512>=size*.99
