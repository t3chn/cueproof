"""Local test inputs only. Run after video-fixtures.py and preparing the research clips."""
from pathlib import Path
import subprocess
import wave

ff = next(Path('target/qa-tools/imageio_ffmpeg/binaries').glob('ffmpeg-*'))
root = Path('target/desktop')
root.mkdir(exist_ok=True, parents=True)
Path('target/sync').mkdir(exist_ok=True)


def encode(*args):
    subprocess.run([ff, '-nostdin', '-loglevel', 'error', '-y', *args], check=True)


def stamp(n):
    return f'{n // 3600000:02}:{n // 60000 % 60:02}:{n // 1000 % 60:02},{n % 1000:03}'


def captions(lang, delay, target):
    result = []
    for i, line in enumerate(Path(f'research/asr-{lang}.txt').read_text(encoding='utf8').splitlines()):
        start, end, words = line.split(' ', 2)
        a, b = [stamp(round(float(v)*1000) + delay) for v in [start, end]]
        result.append(f'{i+1}\n{a} --> {b}\n{words}\n')
    Path(target).write_text('\n'.join(result)+'\n', encoding='utf8')


encode('-i', 'target/ru.mp4', '-vn', '-af', 'pan=stereo|c0=c0|c1=-1*c0', root / 'opposite.wav')
encode('-i', 'target/ru.mp4', '-i', 'target/en.mp4', '-map', '0:v', '-map', '0:a', '-map', '1:a',
       '-metadata:s:a:0', 'language=rus', '-metadata:s:a:1', 'language=eng', '-c', 'copy', root / 'tracks.mp4')
encode('-i', 'desktop/examples/satellite-ru.wav', '-i', 'desktop/examples/satellite-en.wav',
       '-filter_complex', '[0:a]apad[ru];[ru][1:a]join=inputs=2:channel_layout=stereo:map=0.0-FL|1.0-FR[out]',
       '-map', '[out]', '-t', '7.16', root / 'separate.wav')
# The selected sound can finish well before the video. Only the first
# few seconds are audible. Captions in the tail need a coverage warning.
encode('-f', 'lavfi', '-i', 'color=black:size=320x180:rate=4:duration=85',
       '-i', 'desktop/examples/satellite-ru.wav', '-map', '0:v', '-map', '1:a',
       '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', root / 'short-audio.mp4')
for lang, length in [('ru', 90), ('en', 42)]:
    captions(lang, 0, f'target/asr/{lang}-real.srt')
    captions(lang, 2000, f'target/sync/{lang}-late.srt')
    with wave.open(f'target/asr/{lang}-{length}.wav') as src:
        assert src.getsampwidth() == 2 and src.getnchannels() == 1 and src.getframerate() == 16000
        pcm = src.readframes(src.getnframes())
        file = root / f'{lang}-{length}.pcm'
        if file.exists():
            assert file.read_bytes() == pcm
        else:
            file.write_bytes(pcm)
encode('-i', 'target/ru.mp4', '-vn', '-ac', '1', '-ar', '16000', '-f', 's16le', root / 'ru-demo.pcm')
