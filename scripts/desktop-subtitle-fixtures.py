"""Build small local fixtures from the two included recordings. Never replace QA inputs."""
from pathlib import Path
import argparse
import json
import subprocess

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('destination', type=Path)
args = parser.parse_args()
root = args.destination
ff = next(Path('target/qa-tools/imageio_ffmpeg/binaries').glob('ffmpeg-*'))
root.mkdir(parents=True, exist_ok=False)


def encode(*args):
    subprocess.run([ff, '-hide_banner', '-nostdin', '-loglevel', 'error', '-n', *args], check=True)


(root/'two.srt').write_text(
    '1\n00:00:00,520 --> 00:00:02,020\nКогда вы звоните кому-то\n\n'
    '2\n00:00:03,060 --> 00:00:05,570\nвы используете\nкомпас.\n', encoding='utf8')
(root/'second.srt').write_text(
    '1\n00:00:01,000 --> 00:00:04,650\nA subtitle in English.\n', encoding='utf8')
encode('-f', 'lavfi', '-i', 'color=size=320x200:rate=10:duration=6',
       '-i', 'desktop/examples/satellite-ru.wav', '-i', root/'two.srt', '-i', root/'second.srt',
       '-map', '0:v', '-map', '1:a', '-map', '2:s', '-map', '3:s',
       '-metadata:s:s:0', 'language=rus', '-metadata:s:s:1', 'language=eng',
       '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-c:s', 'mov_text', root/'multi.mp4')
encode('-i', root/'multi.mp4', '-map', '0', '-c:v', 'copy', '-c:a', 'copy', '-c:s', 'srt', root/'multi.mkv')
encode('-i', root/'multi.mp4', '-map', '0:v', '-map', '0:s:0', '-c', 'copy', root/'muted.mp4')
encode('-i', root/'multi.mp4', '-map', '0:v', '-map', '0:a', '-map', '0:s:0',
       '-c:v', 'copy', '-c:a', 'copy', '-c:s', 'ass', root/'styled.mkv')
encode('-f', 'lavfi', '-i', 'anullsrc=channel_layout=mono:sample_rate=16000', '-t', '8', root/'quiet.wav')
encode('-i', 'desktop/examples/satellite-en.wav', '-af', 'adelay=4500:all=1', '-ar', '16000', root/'delayed-en.wav')
encode('-i', 'desktop/examples/satellite-ru.wav', '-filter_complex',
       '[0:a]asplit=2[a][b];[b]adelay=15000:all=1[c];[a][c]amix=inputs=2:duration=longest:normalize=0',
       '-ar', '16000', root/'gap.wav')
# The muxer may shift MKV timestamps to reflect AAC priming. Read back the
# actual container clock with an independent decoder for each selected track.
reference = {}
for file, count in [('multi.mp4', 2), ('multi.mkv', 2), ('muted.mp4', 1)]:
    reference[file] = [subprocess.check_output(
        [ff, '-nostdin', '-v', 'error', '-i', root/file, '-map', f'0:s:{i}', '-f', 'srt', '-'],
        text=True, encoding='utf8') for i in range(count)]
(root/'expected.json').write_text(json.dumps(reference, ensure_ascii=False, indent=2)+'\n', encoding='utf8')
