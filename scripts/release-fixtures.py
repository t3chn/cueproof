"""Create the small, credited speech videos used by the native release checks."""
import os
from pathlib import Path
import shutil
import subprocess

out = Path('desktop/tests/fixtures')
out.mkdir(parents=True, exist_ok=True)
bundled = next(Path('target/qa-tools/imageio_ffmpeg/binaries').glob('ffmpeg-*'), None)
ffmpeg = os.environ.get('FFMPEG') or bundled or shutil.which('ffmpeg')
if not ffmpeg:
    raise SystemExit('Set FFMPEG to a working FFmpeg binary.')


def encode(*args):
    subprocess.run([ffmpeg, '-nostdin', '-loglevel', 'error', '-n', *args], check=True)


for language in ('ru', 'en'):
    encode('-f', 'lavfi', '-i', 'color=c=0x242222:s=320x180:r=10',
           '-i', f'desktop/examples/satellite-{language}.wav',
           '-filter:v', "drawbox=x=0:y=161:w=320:h=3:c=0xf76538:t=fill",
           '-map', '0:v', '-map', '1:a', '-map_metadata', '-1', '-shortest',
           '-c:v', 'libvpx', '-deadline', 'realtime', '-threads', '1',
           '-c:a', 'libopus', '-b:a', '64k', out/f'{language}.webm')

# This independent text track has no sound and must never invoke an ASR engine.
encode('-f', 'lavfi', '-i', 'color=c=0x242222:s=320x180:r=5:d=4', '-i', out/'inside.srt',
       '-map', '0:v', '-map', '1:s', '-metadata:s:s:0', 'language=eng',
       '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:s', 'mov_text', out/'silent.mp4')
