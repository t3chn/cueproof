"""Build a public 5 h 08 min AAC test input and two matching SRTs under target/triage.

The default uses a small synthetic picture. With --large, remux the exact same
AAC packets with the 4.4 Mbit/s video pattern from research/long-voices.py.
No synthetic speech, no sparse files and no overwrite of existing inputs.
"""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess

from stress import base as stress, encode, ff, stamp

root = Path('target/triage')
root.mkdir(exist_ok=True)
small = root / 'small.mp4'
large = root / 'voices.mp4'
pcm = Path('target/corpus/en-vox.pcm')
seconds = pcm.stat().st_size / 32000
assert 18484 < seconds < 18485
rows = json.loads(pcm.with_suffix('.json').read_text())
assert len(rows) == 1842


def audio_hash(path):
    return subprocess.check_output([
        ff, '-nostdin', '-loglevel', 'error', '-i', path, '-map', '0:a:0',
        '-c:a', 'copy', '-f', 'hash', '-hash', 'sha256', '-'
    ], text=True).strip().split('=')[-1]


def captions():
    for name in ('voices', 'clean-voices'):
        lines = []
        for row in rows:
            i = row['index']
            text = row['text']
            if name == 'voices' and i in (1, 921, 1842):
                text = str({1: 73001, 921: 73002, 1842: 73003}[i]) + ' ' + text
            begin, end = (stamp(round(row[key]*1000)) for key in ('begin', 'finish'))
            lines.append(f'{i}\n{begin} --> {end}\n{text}\n\n')
        p = root / (name+'.srt')
        expected = ''.join(lines).encode()
        if p.exists():
            assert p.read_bytes() == expected, p
        else:
            with p.open('xb') as out:
                out.write(expected)


def make_small():
    pattern = root / 'low-bitrate.mp4'
    if small.exists():
        raise FileExistsError(small)
    if shutil.disk_usage(root).free < 2_600_000_000:
        raise RuntimeError('Insufficient space for benchmark')
    if not pattern.exists():
        encode('-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=25', '-t', 12,
               '-c:v', 'libx264', '-threads', 2, '-pix_fmt', 'yuv420p', '-g', 50,
               '-preset', 'veryfast', '-b:v', '45k', '-x264-params', 'bframes=0', pattern)
    encode('-stream_loop', -1, '-i', pattern, '-f', 's16le', '-ar', 16000, '-ac', 1,
           '-i', pcm, '-t', seconds, '-map', '0:v', '-map', '1:a', '-c:v', 'copy',
           '-c:a', 'aac', '-b:a', '112k', '-ar', 48000, '-ac', 2, '-threads', 2, small)


def remux():
    if large.exists():
        raise FileExistsError(large)
    if not small.is_file():
        raise FileNotFoundError(small)
    if shutil.disk_usage(root).free < 17_000_000_000:
        raise RuntimeError('Insufficient space for the 10.68 GB test')
    pattern = stress / 'pattern.mp4'
    if not pattern.exists():
        encode('-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=25', '-t', 12,
               '-vf', 'noise=alls=4:allf=t+u', '-c:v', 'libx264', '-threads', 3,
               '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-g', 50, '-b:v', '4400k',
               '-minrate', '4400k', '-maxrate', '4400k', '-bufsize', '4400k',
               '-x264-params', 'nal-hrd=cbr:force-cfr=1:bframes=0', pattern)
    encode('-stream_loop', -1, '-i', pattern, '-i', small, '-t', seconds,
           '-map', '0:v', '-map', '1:a', '-c', 'copy', large)
    assert large.stat().st_size > 10_000_000_000
    assert large.stat().st_blocks*512 >= large.stat().st_size*.99
    assert audio_hash(large) == audio_hash(small)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--large', action='store_true')
    parser.add_argument('--check', action='store_true', help='inspect the existing fixture')
    args = parser.parse_args()
    captions()
    if not args.check:
        (remux if args.large else make_small)()
    path = large if args.large else small
    with path.open('rb') as stream:
        print(path.name, path.stat().st_size, hashlib.file_digest(stream, 'sha256').hexdigest())
    print('AAC SHA-256', audio_hash(path))
