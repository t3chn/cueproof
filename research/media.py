"""Exercise common local browser codecs with the same public speech."""
from pathlib import Path
import subprocess

ff = next(Path('target/qa-tools/imageio_ffmpeg/binaries').glob('ffmpeg-*'))
folder = Path('target/desktop/formats')
folder.mkdir(parents=True, exist_ok=True)
source = Path('target/asr/ru-90.wav')


def encode(*args):
    subprocess.run([ff, '-nostdin', '-loglevel', 'error', '-y', *args], check=True)


for name, codec, rate in [
        ('mono-8.wav', 'pcm_s16le', 8000), ('mono-96.wav', 'pcm_s24le', 96000),
        ('lossless.flac', 'flac', 16000), ('speech.mp3', 'libmp3lame', 44100),
        ('speech.ogg', 'libopus', 48000), ('speech.aac', 'aac', 44100),
        ('speech.m4a', 'aac', 48000), ('telephony.wav', 'pcm_mulaw', 8000),
]:
    encode('-i', source, '-c:a', codec, '-ar', str(rate), folder / name)
video = folder / 'base.mp4'
encode('-f', 'lavfi', '-i', 'color=c=navy:s=320x180:d=90', '-i', source, '-map', '0:v', '-map', '1:a',
       '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k', '-ar', '48000', video)
for name, codec in [('film.mov', 'copy'), ('film.mkv', 'copy'), ('film-ac3.mkv', 'ac3'), ('film-eac3.mkv', 'eac3')]:
    encode('-i', video, '-c:v', 'copy', '-c:a', codec, folder / name)
encode('-i', video, '-c:v', 'copy', '-c:a', 'dca', '-strict', '-2', '-b:a', '768k', folder / 'film-dts.mkv')
encode('-i', video, '-c', 'copy', '-movflags', '+frag_keyframe+empty_moov', folder / 'fragmented.mp4')
encode('-i', source, '-af', 'volume=0.005', folder / 'quiet.wav')
encode('-i', source, '-f', 'lavfi', '-i', 'anoisesrc=color=pink:sample_rate=16000:seed=20261227:amplitude=.045:d=90',
       '-filter_complex', '[0:a][1:a]amix=inputs=2:duration=first:normalize=0', folder / 'noise.wav')
