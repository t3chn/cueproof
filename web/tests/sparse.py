"""Exercise large file offsets and long clocks without a full 10 GiB write.
Only run on a filesystem supporting sparse files, with a local Chromium.
The soundtrack contains three real readings and long silence, not dense speech.
"""
import json
import os
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
from mp4case import boxes, box, relocate

out=Path(os.environ['CUEPROOF_QA_DIR'])
out.mkdir(exist_ok=True,parents=True)
size=10*1024**3
step=32*1024**2

with tempfile.TemporaryDirectory(dir=out) as tmp:
    source=Path(tmp)/"five-hours.mp4"
    audio=("[0:a]asplit=3[first][second][third];"
           "[first]apad=whole_dur=9000[a];[second]apad=whole_dur=8989[b];"
           "[third]apad=whole_dur=11[c];[a][b][c]concat=n=3:v=0:a=1[all]")
    subprocess.run([os.environ["FFMPEG"],"-n","-nostdin","-loglevel","error",
        "-i","desktop/examples/satellite-ru.wav","-f","lavfi","-i","color=c=0x242422:s=320x180:r=1:d=18000",
        "-filter_complex",audio,"-map","1:v:0","-map","[all]","-t","18000","-c:v","libx264",
        "-threads","2","-preset","veryfast","-g","30","-pix_fmt","yuv420p","-c:a","aac",
        "-ar","16000","-b:a","40k",str(source)],check=True)
    actual=source.stat().st_size
    assert actual<96*1024**2
    parts=list(boxes(source.read_bytes()))
    assert [kind for kind,_ in parts][-2:]==[b'mdat',b'moov']
    head=b''.join(box(*part) for part in parts[:-2])
    body=box(*parts[-2])
    index=box(*parts[-1])
    gap=size-len(head)-len(body)-len(relocate(index,lambda x:x))
    tail=relocate(index,lambda x:x+gap)
    assert tail.count(b'co64')>=2 and gap>8*1024**3
    with source.open('wb') as f:
        f.write(head+struct.pack('>I4sQ',1,b'free',gap))
        f.flush()
        end=len(head)+gap
        for i in range(f.tell(),end,step):
            f.truncate(min(i+step,end))
            if source.stat().st_blocks*512>8*1024**2:
                raise RuntimeError('Sparse allocation unavailable, stopped at one step')
        f.seek(end)
        f.write(body)
        f.write(tail)
    stat=source.stat()
    info=dict(bytes=stat.st_size,allocated=stat.st_blocks*512,mp4=actual,mdat_offset=end,moov_offset=end+len(body),positions=[0,9000,17989])
    print(info,flush=True)
    # APFS may preallocate a 16 MiB extent when appending after a hole.
    # The per-step sparse check above is separate from this final tail.
    assert stat.st_size==size and stat.st_blocks*512<=actual+step
    (out/"sparse.json").write_text(json.dumps(info)+"\n")
    env={**os.environ,"SPARSE_MEDIA":str(source.resolve())}
    r=subprocess.run([sys.executable,"-B","web/tests/measure.py","node","web/tests/long.cjs"],env=env)
assert not Path(tmp).exists()
print("Removed generated file after closing the test browser",flush=True)
raise SystemExit(r.returncode)
