"""Generate real, fully muxed, high-bitrate MP4 inputs locally. No sparse files."""
from pathlib import Path
import subprocess, sys, shutil, json, hashlib, time

base=Path('target/stress')
base.mkdir(parents=True,exist_ok=True)
ff=next(Path('target/qa-tools/imageio_ffmpeg/binaries').glob('ffmpeg-*'))
def encode(*args):
    subprocess.run([str(ff),'-loglevel','error','-nostdin','-y',*map(str,args)],check=True)

def stamp(n):
    return f'{n//3600000:02}:{n//60000%60:02}:{n//1000%60:02},{n%1000:03}'

def assemble(hours):
    out=base/f'talk-{hours}h.mp4'
    if shutil.disk_usage(base).free < (6*hours+9)*1024**3:raise RuntimeError('low disk space')
    if out.exists():raise FileExistsError(out)
    pattern=base/'motion.mp4'
    if not pattern.exists():
        encode('-f','lavfi','-i','testsrc2=size=1280x720:rate=25','-t','8','-vf','noise=alls=8:allf=t+u',
               '-c:v','libx264','-threads','3','-preset','veryfast','-pix_fmt','yuv420p','-g','50',
               '-b:v','12300k','-minrate','12300k','-maxrate','12300k','-bufsize','12300k',
               '-x264-params','nal-hrd=cbr:force-cfr=1:bframes=0',pattern)
    # Use exactly 90 s, including the fractional last frame, to prevent drift in loops.
    pcm=Path('target/desktop/ru-90.pcm').read_bytes()[:90*32000].ljust(90*32000,b'\0')
    raw=base/'test.pcm'
    raw.write_bytes(pcm)
    lines=Path('research/asr-ru.txt').read_text().splitlines()
    one=[(round(float(a)*1000),round(float(b)*1000),text) for a,b,text in (x.split(' ',2) for x in lines)]
    with out.with_suffix('.srt').open('w') as f:
        cue=0
        for cycle in range(40*hours):
            for i,(a,b,text) in enumerate(one):
                # One edited line near the end, one skipped line, and a one-second delay.
                if cycle==40*hours-1:
                    if i==1:continue
                    if i==5:a+=1000;b+=1000
                    if i==24:text='Совсем другой текст для проверки'
                cue+=1
                f.write(f'{cue}\n{stamp(cycle*90000+a)} --> {stamp(cycle*90000+b)}\n{text}\n\n')
    start=time.monotonic()
    encode('-stream_loop','-1','-i',pattern,'-stream_loop','-1','-f','s16le','-ar','16000','-ac','1',
           '-i',raw,'-t',hours*3600,'-map','0:v','-map','1:a','-c:v','copy','-c:a','aac','-b:a','112k',
           '-ac','2','-ar','48000',out)
    size=out.stat().st_size
    print(out,size,out.stat().st_blocks*512,'in',round(time.monotonic()-start,2),'s',flush=True)
    assert size>=5*hours*1024**3 and out.stat().st_blocks*512>=size*.99

if __name__=='__main__':
    assemble(int(sys.argv[1]))

